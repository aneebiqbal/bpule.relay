/**
 * Opportunity dossier — pure assembly.
 *
 * No database, no I/O. Every dossier field is derived here from stored
 * evidence, so two callers assembling the same input always get the same
 * dossier. Urgency, freshness, contradictions, recommended action and
 * confidence are deterministic projections of the evidence — never a second
 * scoring engine.
 */
import { cleanCompanyName, companyFuzzyKey } from '@/lib/leads/normalize'
import { extractSignals } from '@/lib/scoring/signal-extractor'
import { classifySignalIntent, type IntentLabel } from './intent'

export type DossierSource = 'upwork' | 'discovery' | 'manual' | 'import'
export type DossierUrgency = 'URGENT' | 'CURRENT' | 'WEAK' | 'NONE' | 'UNKNOWN'
export type DossierStatus = 'OPEN' | 'QUALIFIED' | 'CONVERTED' | 'ARCHIVED'
export type ValueBasis = 'UNKNOWN' | 'ESTIMATE' | 'VERIFIED'
export type Confidence = 'HIGH' | 'MEDIUM' | 'LOW'
export type FreshnessOverall = 'FRESH' | 'RECENT' | 'AGING' | 'STALE'
export type Polarity = 'positive' | 'negative' | 'neutral'
export type SignalStrength = 'strong' | 'moderate' | 'weak'

export interface DossierEvidence {
  text: string
  source: string
  observedAt: string
  /** Optional grouping key for contradiction detection. */
  topic?: string
  polarity?: Polarity
}

export interface DossierContradiction {
  topic: string
  detail: string
}

export interface DossierSignal {
  topic: string
  polarity: Polarity
  strength: SignalStrength
  evidence?: string
}

export interface DossierFreshness {
  evidenceMaxAgeDays: number
  overall: FreshnessOverall
  checkedAt: string
}

export interface DossierServiceFit {
  score: number | null
  level: string | null
  reasons: string[]
  capabilities: string[]
}

export interface DossierDecisionMaker {
  name: string | null
  title: string | null
  role: string | null
  evidence: string | null
}

export interface DossierRisk {
  topic: string
  detail: string
  severity: 'HIGH' | 'MEDIUM' | 'LOW'
}

export interface DossierValue {
  amount: number | null
  currency: string | null
  basis: ValueBasis
  note: string | null
}

export interface AssembleDossierInput {
  company: string
  title?: string | null
  domain?: string | null
  /** Real company website host. Dedupe identity; `domain` may be the board host. */
  companyDomain?: string | null
  context?: Record<string, unknown>
  signals?: DossierSignal[]
  evidence?: DossierEvidence[]
  decisionMakers?: DossierDecisionMaker[]
  risks?: DossierRisk[]
  serviceFit?: Partial<DossierServiceFit>
  value?: Partial<DossierValue>
  source?: DossierSource
  sourceRef?: string | null
  /** Discriminator so two distinct opportunities at one company stay separate. */
  signalKey?: string | null
  /** Full source body for deterministic intent classification. Defaults to title + evidence text. */
  text?: string | null
  /** Precomputed label; when omitted it is derived from `text`. */
  intent?: IntentLabel | null
  intentReasons?: string[]
  employmentSignal?: boolean
  sourceKind?: string | null
  now?: Date
}

export interface AssembledDossier {
  companyName: string
  domain: string | null
  title: string | null
  dedupeKey: string
  source: DossierSource
  sourceRef: string | null
  context: Record<string, unknown>
  signals: DossierSignal[]
  evidence: DossierEvidence[]
  decisionMakers: DossierDecisionMaker[]
  risks: DossierRisk[]
  serviceFit: DossierServiceFit
  value: DossierValue
  urgency: DossierUrgency
  contradictions: DossierContradiction[]
  freshness: DossierFreshness
  recommendedAction: string
  confidence: Confidence
  uncertainty: string[]
  intent: IntentLabel | null
  intentReasons: string[]
  employmentSignal: boolean
  companyDomain: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The ONE company normalizer. Reuses the lead cleaner + fuzzy key so a dossier
 * and a lead for "Acme Inc" / "acme" / "ACME LLC" collide on the same key.
 */
export function normalizeCompanyKey(name: string | null | undefined): string {
  const raw = (name ?? '').trim()
  if (!raw) return ''
  const cleaned = cleanCompanyName(raw) ?? raw
  return companyFuzzyKey(cleaned)
}

/** Normalized website host used for cross-source identity; board hosts excluded upstream. */
export function normalizeCompanyDomain(value: string | null | undefined): string | null {
  const raw = (value ?? '').trim().toLowerCase()
  if (!raw) return null
  try {
    const parsed = new URL(raw.includes('://') ? raw : `https://${raw}`)
    const host = parsed.hostname.replace(/^www\./, '').replace(/\.+$/, '')
    return host || null
  } catch {
    const host = raw.replace(/^www\./, '').replace(/[/:?#].*$/, '').replace(/\.+$/, '')
    return host || null
  }
}

/**
 * Stable, case-insensitive dedupe key.
 *
 * When a real company domain is known it is the identity, so the same account
 * observed from two sources collapses into one dossier. Without it the source
 * ref is the fallback discriminator, which keeps two distinct postings at one
 * company apart.
 */
export function buildDedupeKey(
  company: string | null | undefined,
  signalKey?: string | null,
  companyDomain?: string | null,
): string {
  const base = normalizeCompanyKey(company) || 'unknown'
  const domain = normalizeCompanyDomain(companyDomain)
  if (domain) return `${domain}::${base}`
  const key = (signalKey ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return key ? `${base}::${key}` : base
}

/**
 * Two evidence items on the SAME topic with opposing polarity are a
 * contradiction. Evidence without an explicit topic/polarity is not guessed at.
 */
export function detectContradictions(evidence: readonly DossierEvidence[]): DossierContradiction[] {
  const byTopic = new Map<string, { positive: DossierEvidence[]; negative: DossierEvidence[] }>()
  for (const item of evidence) {
    const topic = (item.topic ?? '').trim().toLowerCase()
    if (!topic) continue
    if (item.polarity !== 'positive' && item.polarity !== 'negative') continue
    const bucket = byTopic.get(topic) ?? { positive: [], negative: [] }
    bucket[item.polarity].push(item)
    byTopic.set(topic, bucket)
  }

  const out: DossierContradiction[] = []
  for (const [topic, bucket] of byTopic) {
    if (bucket.positive.length === 0 || bucket.negative.length === 0) continue
    const pos = bucket.positive[0]
    const neg = bucket.negative[0]
    out.push({ topic, detail: `${pos.text} ↔ ${neg.text}` })
  }
  return out
}

/**
 * Freshness buckets. No parseable evidence date is STALE — an undated dossier
 * must never read as fresh.
 */
export function classifyFreshness(
  evidence: readonly { observedAt?: string | null }[],
  now: Date = new Date(),
): DossierFreshness {
  const checkedAt = now.toISOString()
  let maxAge = 0
  let dated = 0
  for (const item of evidence) {
    const parsed = typeof item.observedAt === 'string' ? Date.parse(item.observedAt) : Number.NaN
    if (Number.isNaN(parsed)) continue
    dated += 1
    const age = Math.max(0, Math.floor((now.getTime() - parsed) / DAY_MS))
    if (age > maxAge) maxAge = age
  }

  let overall: FreshnessOverall
  if (dated === 0 || maxAge > 90) overall = 'STALE'
  else if (maxAge <= 7) overall = 'FRESH'
  else if (maxAge <= 30) overall = 'RECENT'
  else overall = 'AGING'

  return { evidenceMaxAgeDays: maxAge, overall, checkedAt }
}

/** Default review window for a dossier before the stale sweep archives it. */
export const STALE_AFTER_DAYS = 30

/**
 * Derived freshness flag: true when every piece of evidence is older than the
 * org's review window. Pure — the caller supplies `now`.
 */
export function isStaleDossier(
  dossier: { evidence?: readonly DossierEvidence[] } | null | undefined,
  now: Date = new Date(),
  staleAfterDays: number = STALE_AFTER_DAYS,
): boolean {
  const evidence = dossier?.evidence ?? []
  if (evidence.length === 0) return false
  return classifyFreshness(evidence, now).evidenceMaxAgeDays > staleAfterDays
}

/**
 * Urgency is a projection of signal strength + evidence recency. A strong
 * disqualifier (recruiter, no budget, no authority) is NONE regardless of how
 * fresh the source is.
 */
export function deriveUrgency(
  signals: readonly DossierSignal[],
  evidence: readonly DossierEvidence[],
  now: Date = new Date(),
): DossierUrgency {
  const positive = signals.filter((s) => s.polarity === 'positive')
  const negative = signals.filter((s) => s.polarity === 'negative')
  const disqualifier = negative.some(
    (s) => s.strength === 'strong' && ['authority', 'budget', 'timeline', 'fit'].includes(s.topic),
  )
  if (disqualifier) return 'NONE'

  const freshness = classifyFreshness(evidence, now)
  const hasStrong = positive.some((s) => s.strength === 'strong')
  if (hasStrong && freshness.overall === 'FRESH') return 'URGENT'
  if (positive.length > 0 && (freshness.overall === 'FRESH' || freshness.overall === 'RECENT')) return 'CURRENT'
  if (positive.length > 0) return 'WEAK'
  if (negative.length > 0) return 'NONE'
  return 'UNKNOWN'
}

/** Deterministic next step. Never a coin flip, never a second score. */
export function recommendedActionFor(input: {
  urgency: DossierUrgency
  fitScore?: number | null
  valueBasis?: ValueBasis | null
}): string {
  const fit = input.fitScore ?? 0
  switch (input.urgency) {
    case 'URGENT':
      return fit >= 55
        ? 'Contact this week with a tailored proposal'
        : 'Qualify quickly — confirm budget, timeline and authority'
    case 'CURRENT':
      return 'Add to the outreach queue and research the account'
    case 'WEAK':
      return 'Monitor for a stronger signal before spending effort'
    case 'NONE':
      return 'Do not pursue — record the disqualifier'
    default:
      return 'Research the account before deciding'
  }
}

export function deriveConfidence(
  signals: readonly DossierSignal[],
  evidence: readonly DossierEvidence[],
  contradictions: readonly DossierContradiction[],
): Confidence {
  const positive = signals.filter((s) => s.polarity === 'positive').length
  if (evidence.length >= 3 && positive >= 2 && contradictions.length === 0) return 'HIGH'
  if (evidence.length >= 1 && positive >= 1) return 'MEDIUM'
  return 'LOW'
}

function uncertaintyFlags(input: {
  evidence: readonly DossierEvidence[]
  freshness: DossierFreshness
  contradictions: readonly DossierContradiction[]
  value: DossierValue
  decisionMakers: readonly DossierDecisionMaker[]
  serviceFit: DossierServiceFit
}): string[] {
  const flags: string[] = []
  if (input.evidence.length === 0) flags.push('no stored evidence')
  if (input.freshness.overall === 'STALE') flags.push('evidence is stale')
  if (input.contradictions.length > 0) flags.push('contradictory evidence')
  if (input.value.basis === 'ESTIMATE') flags.push('value is an estimate, not verified')
  if (input.value.basis === 'UNKNOWN') flags.push('value unknown')
  if (input.decisionMakers.length === 0) flags.push('no named decision maker')
  if (input.serviceFit.score == null) flags.push('service fit unscored')
  return flags
}

/** Signals from raw source text, reusing the canonical deterministic extractor. */
export function signalsFromText(rawText: string | null | undefined): DossierSignal[] {
  const text = (rawText ?? '').trim()
  if (!text) return []
  const extracted = extractSignals(text)
  const out: DossierSignal[] = []
  const push = (topic: string, polarity: Polarity, strength: SignalStrength, evidence?: string) => {
    out.push({ topic, polarity, strength, evidence })
  }

  if (extracted.intent.explicitAsk) push('buyer_request', 'positive', 'strong', 'explicit ask')
  if (extracted.intent.seekingVendor) push('vendor_search', 'positive', 'strong', 'vendor search')
  if (extracted.intent.hiring) push('hiring', 'positive', 'moderate', 'hiring signal')
  if (extracted.intent.hiringUrgency === 'immediate') push('timeline', 'positive', 'strong', 'immediate start')
  else if (extracted.intent.hiringUrgency === 'planned') push('timeline', 'positive', 'weak', 'planned start')
  if (extracted.intent.budgetMentioned) push('budget', 'positive', 'moderate', 'budget mentioned')
  if (extracted.company.isHiring) push('hiring', 'positive', 'moderate', 'company is hiring')
  if (extracted.company.fundingMentioned) push('growth', 'positive', 'weak', 'funding mentioned')
  if (extracted.timing.recency === 'fresh') push('recency', 'positive', 'moderate', 'fresh activity')
  if (extracted.timing.hasUrgencyWords) push('timeline', 'positive', 'strong', 'urgency wording')
  if (extracted.person.isRecruiter) push('authority', 'negative', 'strong', 'recruiter, not a buyer')
  if (extracted.person.isDecisionMaker) push('authority', 'positive', 'moderate', 'decision-maker title')

  return dedupeSignals(out)
}

export function dedupeSignals(signals: readonly DossierSignal[]): DossierSignal[] {
  const seen = new Set<string>()
  const out: DossierSignal[] = []
  for (const signal of signals) {
    const key = `${signal.topic}|${signal.polarity}|${signal.strength}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(signal)
  }
  return out
}

function normalizeEvidence(item: DossierEvidence, now: Date): DossierEvidence {
  return {
    text: (item.text ?? '').trim(),
    source: (item.source ?? 'unknown').trim() || 'unknown',
    observedAt: item.observedAt && !Number.isNaN(Date.parse(item.observedAt))
      ? item.observedAt
      : now.toISOString(),
    ...(item.topic ? { topic: item.topic } : {}),
    ...(item.polarity ? { polarity: item.polarity } : {}),
  }
}

function sourceKindFor(input: AssembleDossierInput): string | null {
  if (input.sourceKind) return input.sourceKind
  const discovery = (input.context?.discovery ?? null) as Record<string, unknown> | null
  if (discovery && typeof discovery.sourceKind === 'string') return discovery.sourceKind
  return input.source === 'upwork' ? 'upwork' : null
}

function intentBodyFor(input: AssembleDossierInput): string {
  if (input.text != null && input.text.trim()) return input.text
  const parts = [input.title ?? '', ...(input.evidence ?? []).map((item) => item.text)]
  const context = input.context ?? {}
  for (const key of ['rawText', 'description']) {
    const value = context[key]
    if (typeof value === 'string' && value.trim()) parts.push(value)
  }
  return parts.filter(Boolean).join('\n').trim()
}

export function assembleDossier(input: AssembleDossierInput): AssembledDossier {
  const now = input.now ?? new Date()
  const evidence = (input.evidence ?? [])
    .map((item) => normalizeEvidence(item, now))
    .filter((item) => item.text.length > 0)
  const signals = dedupeSignals(input.signals ?? [])
  const decisionMakers = (input.decisionMakers ?? []).filter((m) => m.name || m.title)
  const risks = (input.risks ?? []).filter((r) => r.detail || r.topic)
  const serviceFit: DossierServiceFit = {
    score: input.serviceFit?.score ?? null,
    level: input.serviceFit?.level ?? null,
    reasons: input.serviceFit?.reasons ?? [],
    capabilities: input.serviceFit?.capabilities ?? [],
  }
  const value: DossierValue = {
    amount: input.value?.amount ?? null,
    currency: input.value?.currency ?? null,
    basis: input.value?.basis ?? 'UNKNOWN',
    note: input.value?.note ?? null,
  }

  const contradictions = detectContradictions(evidence)
  const freshness = classifyFreshness(evidence, now)
  const urgency = deriveUrgency(signals, evidence, now)
  const confidence = deriveConfidence(signals, evidence, contradictions)
  const recommendedAction = recommendedActionFor({
    urgency,
    fitScore: serviceFit.score,
    valueBasis: value.basis,
  })
  const uncertainty = uncertaintyFlags({ evidence, freshness, contradictions, value, decisionMakers, serviceFit })

  const companyName = (cleanCompanyName(input.company) ?? input.company ?? '').trim()
  const body = intentBodyFor(input)
  // A caller-supplied label is authoritative; otherwise the shared classifier
  // derives it from real source text. No text means no invented label.
  const derivedIntent =
    input.intent === undefined && body.length > 0
      ? classifySignalIntent({
          title: input.title ?? null,
          body,
          company: input.company,
          sourceKind: sourceKindFor(input),
        })
      : null

  return {
    companyName,
    domain: input.domain?.trim() || null,
    companyDomain: normalizeCompanyDomain(input.companyDomain),
    title: input.title?.trim() || null,
    dedupeKey: buildDedupeKey(input.company, input.signalKey ?? input.sourceRef ?? '', input.companyDomain),
    source: input.source ?? 'manual',
    sourceRef: input.sourceRef ?? null,
    context: input.context ?? {},
    signals,
    evidence,
    decisionMakers,
    risks,
    serviceFit,
    value,
    urgency,
    contradictions,
    freshness,
    recommendedAction,
    confidence,
    uncertainty,
    intent: input.intent !== undefined ? input.intent : derivedIntent?.classification ?? null,
    intentReasons: input.intent !== undefined ? (input.intentReasons ?? []) : derivedIntent?.reasons ?? [],
    employmentSignal: input.employmentSignal ?? derivedIntent?.employmentSignal ?? false,
  }
}
