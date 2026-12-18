import type { DbClient } from '@/lib/db/types'
/**
 * One way to build the inputs for rankSendersForLead() from a stored lead /
 * decision packet, and one way to load the org's sender profiles. The
 * analyze route, the lead decision-context route and the admin routing panel
 * all go through here, so the best sender is the same on every screen.
 */

import { loadSenderCandidates } from './sender-suggestion'
import { computeHistoricalOutcomes, toRoutingFormat } from './historical-outcomes'
import { rankSendersForLead, type RoutingLeadContext, type RoutingResult, type SenderProfile } from './sender-routing-engine'
import type { V3LeadDecisionPacket } from '@/lib/intelligence-v3/types'
import {
  buildCommercialProfile,
  type CommercialProfile,
  type EvidenceUncertainty,
  type SourceFactsSummary,
} from '@/lib/intelligence-v3/source-facts-model'
import { COMMERCIAL_OBJECTIVE_LABEL, type CommercialObjective } from '@/lib/sales/relationship-intelligence'
import { freshnessStatus, isActionableEvidence } from '@/lib/research/freshness'
import type { OutreachStrategy, RevenueIdentityChannel } from '@/lib/domain/types'

export interface RoutingLeadLike {
  company?: string | null
  contactName?: string | null
  contactTitle?: string | null
  rawInput?: string | null
  canonicalIntelligence?: unknown
  senderProfileId?: string | null
}

export function parsePacket(ci: unknown): V3LeadDecisionPacket | null {
  let obj = ci
  if (typeof obj === 'string') {
    try { obj = JSON.parse(obj) } catch { return null }
  }
  if (!obj || typeof obj !== 'object') return null
  const rec = obj as Record<string, unknown>
  // Stored canonical intelligence wraps the packet; tests, the QA center and
  // the shadow runner may hand over a bare packet.
  const packet = rec.v3DecisionPacket ?? (rec.decision || rec.version === 'relay_decision_v3' ? obj : null)
  return (packet as V3LeadDecisionPacket | null) ?? null
}

/**
 * Lead-side routing context: capabilities the prospect asked for, their
 * stack, their industry and the terms a sender's proof can match. Reads the
 * packet's SourceFacts only — never the raw source.
 */
export function buildRoutingLeadContext(lead: RoutingLeadLike, packet: V3LeadDecisionPacket | null, channel: RevenueIdentityChannel | null = null): RoutingLeadContext {
  const facts = packet?.sourceFacts ?? null
  const capabilities = new Set<string>()
  for (const c of facts?.capabilityNeeds ?? []) capabilities.add(c)
  for (const ep of packet?.episodes ?? []) for (const c of ep.requestedCapabilities ?? []) capabilities.add(c)

  const industries = new Set<string>()
  const industry = packet?.orgContext?.currentIndustry ?? facts?.currentIndustry ?? null
  if (industry) industries.add(industry)

  const rawTerms = new Set<string>()
  if (lead.company) rawTerms.add(lead.company)
  if (lead.contactTitle) rawTerms.add(lead.contactTitle)
  for (const c of capabilities) rawTerms.add(c)
  for (const i of industries) rawTerms.add(i)
  for (const t of facts?.proofCandidates ?? []) rawTerms.add(t)

  return {
    capabilities: [...capabilities],
    industries: [...industries],
    buyerRequestProbability: packet?.decision?.buyerRequestProbability ?? 0,
    fitLevel: packet?.resolved?.fit ?? packet?.decision?.fit ?? 'UNKNOWN',
    rawTerms: [...rawTerms],
    channel,
  }
}

/**
 * Source facts from a stored canonical blob, when it carries a V3 packet.
 * Downstream layers (messaging, revenue strategy) read these instead of raw text.
 */
export function factsFromCanonical(ci: unknown): SourceFactsSummary | null {
  const packet = parsePacket(ci)
  return packet?.sourceFacts ?? null
}

/** Every active sender profile in the org, with proof, industries and bounded historical outcomes. */
/**
 * Sender profiles for routing. Callers pass the request-scoped RLS client;
 * service access must be explicit (used only by trusted dataset capture).
 *
 * `eligibleProfileIds` carries the caller's canonical Analyzer eligibility so
 * the ranking's `accessibleToRep` is exactly the set the analysis endpoint will
 * accept — the ranking list and the sender selector can never disagree again.
 */
export async function loadSenderProfiles(
  client: DbClient,
  orgId: string,
  repId: string,
  eligibleProfileIds?: Set<string> | null,
): Promise<SenderProfile[]> {
  const [candidates, historicalMap] = await Promise.all([
    loadSenderCandidates(client, orgId, repId, eligibleProfileIds),
    computeHistoricalOutcomes(client, orgId).catch(() => new Map()),
  ])
  // Approved Upwork dossiers are the canonical professional positioning for
  // the channel. A draft is never allowed to override them. The read is
  // best-effort: a caller with a narrow mock/scope still gets the base sender.
  let dossierRows: Array<Record<string, unknown>> = []
  try {
    const { data } = await client
      .from('upwork_os_profile_dossiers')
      .select('profile_id, title, skills, positioning')
      .eq('organization_id', orgId)
      .eq('review_status', 'approved')
      .is('superseded_at', null)
      .limit(500)
    dossierRows = (data ?? []) as Array<Record<string, unknown>>
  } catch {
    dossierRows = []
  }
  const dossierByProfile = new Map<string, { title: string | null; skills: string[]; positioning: Record<string, unknown> | null }>()
  for (const row of dossierRows) {
    const profileId = row.profile_id as string | null
    if (!profileId) continue
    const skills = Array.isArray(row.skills) ? row.skills.filter((skill): skill is string => typeof skill === 'string') : []
    const positioning = row.positioning && typeof row.positioning === 'object'
      ? row.positioning as Record<string, unknown>
      : null
    // First approved dossier wins deterministically; a later row for the same
    // profile is a data error, not a silent overwrite.
    if (!dossierByProfile.has(profileId)) {
      dossierByProfile.set(profileId, { title: (row.title as string | null) ?? null, skills, positioning })
    }
  }
  const { data: industryRows } = await client
    .from('profiles')
    .select('id, person_id, industries')
    .eq('organization_id', orgId)
    .is('archived_at', null)
  // Industries describe the person, so every channel row of that person
  // offers the same industry match (BUG-33).
  const industriesByPerson = new Map<string, Set<string>>()
  for (const row of (industryRows ?? []) as Array<{ id: string; person_id?: string | null; industries?: string[] | null }>) {
    const personId = row.person_id ?? row.id
    const set = industriesByPerson.get(personId) ?? new Set<string>()
    for (const industry of (row.industries ?? []).filter((x): x is string => typeof x === 'string')) set.add(industry)
    industriesByPerson.set(personId, set)
  }
  return candidates.map((c) => {
    const dossier = dossierByProfile.get(c.id)
    const skills = dossier && dossier.skills.length > 0
      ? [...new Set([...dossier.skills, ...c.skills])]
      : c.skills
    return {
      ...c,
      role: dossier?.title ?? c.role,
      skills,
      positioning: dossier?.positioning ?? null,
      industries: [...(industriesByPerson.get(c.personId) ?? new Set<string>())],
      historicalOutcomes: toRoutingFormat(historicalMap.get(c.id)),
    }
  })}

/** Rank the org's senders for a stored lead. The one call every surface makes. */
export function routeLead(lead: RoutingLeadLike, packet: V3LeadDecisionPacket | null, senders: SenderProfile[], channel: RevenueIdentityChannel | null = null): RoutingResult {
  return rankSendersForLead(buildRoutingLeadContext(lead, packet, channel), senders, lead.senderProfileId ?? null)
}

// ── Objective-scoped evidence selection ─────────────────────────────────────
//
// The writer must retrieve a few relevant, fresh, sourced facts for ONE
// objective — never the whole history. This is the pure selector; the caller
// passes the stored canonical blob (profile included) and the live thread
// context, and gets back ranked evidence with a reason for each item.

export interface EvidenceThreadContext {
  /** Terms from the current thread/objective the evidence should speak to. */
  terms?: string[]
  stage?: string | null
  /** Research findings for the subject, already loaded (no re-analysis here). */
  researchFindings?: Array<{
    title?: string | null
    summary?: string | null
    sourceUrl?: string | null
    score?: number | null
    publishedAt?: string | null
    ageDays?: number | null
  }>
}

export type EvidenceAuthority = 'first_party' | 'third_party_research' | 'inferred'
export type EvidenceVerification = 'verified' | 'inferred' | 'unverified'
export type EvidenceFreshness = 'fresh' | 'recent' | 'unknown'

/**
 * Two selected items that cannot both be true. Deterministic: they share a
 * subject and carry opposite polarity cues (a problem vs a resolution).
 */
export interface EvidenceContradiction {
  a: string
  b: string
  subject: string
}

export interface SelectedEvidence {
  /** Stable content-derived reference: the same item yields the same ref. */
  ref: string
  kind: string
  text: string
  /** Verbatim source line when one exists, else the extracted value. */
  excerpt: string
  reason: string
  score: number
  ageDays: number | null
  freshness: EvidenceFreshness
  uncertainty: EvidenceUncertainty
  /** Who asserts it: the prospect's profile, third-party research, or an inference. */
  authority: EvidenceAuthority
  /** Whether a verbatim source backs it. */
  verification: EvidenceVerification
  sourceLine: string | null
  /** Objective relevance, 0–5 (the objective's kind weight). */
  relevance: number
}

const OBJECTIVE_KIND_WEIGHTS: Partial<Record<CommercialObjective, Record<string, number>>> = {
  service_opportunity: { problem: 5, provider: 4, capability: 3, initiative: 3, recent_post: 2, technical: 3, positioning: 1, service: 1 },
  sales_distribution_partnership: { positioning: 4, product: 4, provider: 3, inHouse: 3, service: 2, achievement: 2, businessModel: 3, relationship: 2 },
  referral_relationship: { positioning: 3, achievement: 3, interest: 3, recent_post: 2, relationship: 2 },
  referral: { positioning: 3, achievement: 3, interest: 3, recent_post: 2, relationship: 2 },
  product_collaboration: { product: 5, initiative: 4, positioning: 3, technical: 2, recent_post: 2 },
  technical_exchange: { technical: 5, capability: 4, initiative: 3, problem: 2, product: 2 },
  technical_collaboration: { technical: 5, capability: 4, initiative: 3, problem: 2, product: 2 },
  peer_partnership: { positioning: 3, interest: 3, product: 2, provider: 2, recent_post: 2 },
  product_feedback: { product: 4, recent_post: 4, problem: 2, interest: 2, initiative: 2 },
  future_opportunity: { initiative: 4, recent_post: 3, interest: 3, positioning: 2, achievement: 2 },
  future_relationship: { initiative: 3, recent_post: 2, interest: 3, positioning: 2 },
  respectful_closure: {},
  no_action: {},
}

const OBJECTIVE_LABEL: Partial<Record<CommercialObjective, string>> = {
  service_opportunity: 'service opportunity',
  sales_distribution_partnership: 'sales / distribution partnership',
  referral_relationship: 'referral relationship',
  referral: 'referral',
  product_collaboration: 'product collaboration',
  technical_exchange: 'technical exchange',
  technical_collaboration: 'technical collaboration',
  peer_partnership: 'peer partnership',
  product_feedback: 'product feedback',
  future_opportunity: 'future opportunity',
  future_relationship: 'future relationship',
  respectful_closure: 'respectful closure',
  no_action: 'no action',
}

// ENH-04: current outreach evidence is bounded by the canonical 30-day
// actionable window. Older items remain in the stored profile as history but
// are never selected for a message as if they were current prospect activity.

function evidenceTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9+#\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length >= 3),
  )
}

function freshnessFor(ageDays: number | null): EvidenceFreshness {
  const status = freshnessStatus(ageDays)
  if (status === 'current') return 'fresh'
  if (status === 'historical') return 'recent'
  return 'unknown'
}

function verificationFor(
  uncertainty: EvidenceUncertainty,
  sourceLine: string | null,
  authority: EvidenceAuthority,
): EvidenceVerification {
  if (authority === 'inferred' || uncertainty === 'HIGH') return 'inferred'
  return sourceLine ? 'verified' : 'unverified'
}

/** FNV-1a over kind + value + verbatim line: stable, unique, no crypto dependency. */
function stableEvidenceRef(kind: string, text: string, excerpt: string): string {
  let hash = 0x811c9dc5
  const source = `${kind}\u0001${text}\u0001${excerpt}`
  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `EV-${kind}-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

const CONTRADICTION_GENERIC = new Set([
  'about', 'their', 'there', 'these', 'those', 'which', 'while', 'where', 'would',
  'could', 'should', 'being', 'built', 'build', 'using', 'based', 'platform', 'project',
  'client', 'company', 'product', 'service', 'team', 'work', 'working', 'system',
  'systems', 'software', 'business', 'internal', 'external', 'experience', 'through',
])
const NEGATIVE_CUES = [
  'struggling', 'struggle', 'problem', 'bottleneck', 'manual', 'slow',
  'expensive', 'no longer', 'not using', 'never', 'without', 'stopped', 'avoid',
  'lacking', 'pain point',
]
const POSITIVE_CUES = [
  'migrated', 'rebuilt', 'rebuild', 'modernized', 'modernised', 'modernization',
  'modernisation', 'automated', 'launched', 'shipped', 'resolved', 'fixed',
  'improved', 'now using', 'adopted', 'completed', 'delivered', 'rolling out',
]

function significantTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length >= 5 && !CONTRADICTION_GENERIC.has(word)),
  )
}

function hasCue(text: string, cues: string[]): boolean {
  const lower = text.toLowerCase()
  return cues.some((cue) => lower.includes(cue))
}

/** An item that carries both cues is mixed, not evidence of a contradiction. */
function polarity(text: string): 'negative' | 'positive' | 'mixed' {
  const negative = hasCue(text, NEGATIVE_CUES)
  const positive = hasCue(text, POSITIVE_CUES)
  if (negative && !positive) return 'negative'
  if (positive && !negative) return 'positive'
  return 'mixed'
}

/**
 * Surface pairs of approved items that cannot both be true: they share a
 * subject (>=5-char token) and one reads as a problem while the other reads
 * as resolved. Pure and deterministic; no model.
 */
export function findEvidenceContradictions(items: readonly SelectedEvidence[]): EvidenceContradiction[] {
  const out: EvidenceContradiction[] = []
  const tokenSets = items.map((item) => significantTokens(item.excerpt))
  const polarities = items.map((item) => polarity(item.excerpt))
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const shared = [...tokenSets[i]].filter((token) => tokenSets[j].has(token))
      if (shared.length === 0) continue
      const opposite =
        (polarities[i] === 'negative' && polarities[j] === 'positive')
        || (polarities[i] === 'positive' && polarities[j] === 'negative')
      if (opposite) out.push({ a: items[i].ref, b: items[j].ref, subject: shared.sort()[0] })
    }
  }
  return out
}

function profileFromCanonical(canonical: unknown): CommercialProfile | null {
  if (!canonical || typeof canonical !== 'object') return null
  const record = canonical as Record<string, unknown>
  const profile = record.profile
  if (profile && typeof profile === 'object' && Array.isArray((profile as CommercialProfile).recentPosts)) {
    return profile as CommercialProfile
  }
  // Stored leads written before the profile existed: rebuild deterministically
  // from the packet's verified facts. No model call, no raw-text re-analysis.
  const facts = factsFromCanonical(canonical)
  const rawSource = record.rawSource as { rawInput?: unknown } | undefined
  const rawInput = typeof rawSource?.rawInput === 'string' ? rawSource.rawInput : ''
  return facts ? buildCommercialProfile(facts, rawInput) : null
}

/**
 * Top-N evidence for one objective. Objective-scoped, freshness-filtered,
 * unrelated items dropped. Pure: the same canonical + context always returns
 * the same list. Defaults to the two items a writer may actually use — a rich
 * profile is retrieved, not dumped.
 */
export function selectEvidenceForObjective(
  canonical: unknown,
  objective: CommercialObjective,
  threadContext: EvidenceThreadContext = {},
  limit = 2,
): SelectedEvidence[] {
  const profile = profileFromCanonical(canonical)
  if (!profile) return []

  const weights = OBJECTIVE_KIND_WEIGHTS[objective] ?? {}
  const terms = new Set((threadContext.terms ?? []).flatMap((term) => [...evidenceTokens(term)]))
  const candidates: Array<{
    kind: string
    text: string
    excerpt: string
    ageDays: number | null
    uncertainty: EvidenceUncertainty
    sourceLine: string | null
    authority: EvidenceAuthority
    kindWeight: number
  }> = []

  const add = (
    kind: string,
    items: Array<{ value: string; line?: string | null; uncertainty: EvidenceUncertainty; ageDays?: number | null }>,
    authority: EvidenceAuthority = 'first_party',
  ) => {
    for (const item of items) {
      candidates.push({
        kind,
        text: item.value,
        excerpt: item.line ?? item.value,
        ageDays: item.ageDays ?? null,
        uncertainty: item.uncertainty,
        sourceLine: item.line ?? null,
        authority,
        kindWeight: weights[kind] ?? 0,
      })
    }
  }

  add('positioning', profile.positioning)
  add('product', profile.products)
  add('service', profile.services)
  add('capability', profile.technicalCapabilities)
  add('initiative', profile.initiatives)
  add('recent_post', profile.recentPosts)
  add('achievement', profile.achievements)
  add('problem', profile.problems)
  add('provider', profile.providers)
  add('inHouse', profile.inHouseCapabilities)
  add('interest', profile.interests)
  if (profile.businessModel) {
    candidates.push({
      kind: 'businessModel',
      text: `Business model: ${profile.businessModel.value}`,
      excerpt: profile.businessModel.evidence[0]?.line ?? profile.businessModel.value,
      ageDays: null,
      uncertainty: profile.businessModel.uncertainty,
      sourceLine: profile.businessModel.evidence[0]?.line ?? null,
      authority: 'inferred',
      kindWeight: weights.businessModel ?? 0,
    })
  }
  if (profile.relationship) {
    candidates.push({
      kind: 'relationship',
      text: `Relationship: ${profile.relationship.value}`,
      excerpt: profile.relationship.evidence[0]?.line ?? profile.relationship.value,
      ageDays: null,
      uncertainty: profile.relationship.uncertainty,
      sourceLine: profile.relationship.evidence[0]?.line ?? null,
      authority: 'inferred',
      kindWeight: weights.relationship ?? 0,
    })
  }
  for (const finding of threadContext.researchFindings ?? []) {
    const text = [finding.title, finding.summary].filter(Boolean).join(' — ')
    if (!text) continue
    const parsedAge = finding.publishedAt ? Math.round((Date.now() - Date.parse(finding.publishedAt)) / 86_400_000) : null
    const ageDays = finding.ageDays ?? ((parsedAge !== null && Number.isFinite(parsedAge) ? parsedAge : null))
    candidates.push({
      kind: 'research',
      text,
      excerpt: finding.summary ?? finding.title ?? text,
      ageDays,
      uncertainty: 'LOW',
      sourceLine: finding.sourceUrl ?? null,
      authority: 'third_party_research',
      kindWeight: weights.research ?? 0,
    })
  }

  // The same source line often reads as a problem, an initiative and a product
  // at once. Keep one artifact per text — the kind most relevant to this
  // objective — so the writer never sees the same sentence twice.
  const byText = new Map<string, (typeof candidates)[number]>()
  for (const candidate of candidates) {
    const key = candidate.text.toLowerCase().replace(/\s+/g, ' ').trim()
    const prev = byText.get(key)
    if (!prev || candidate.kindWeight > prev.kindWeight || (candidate.kindWeight === prev.kindWeight && candidate.kind < prev.kind)) {
      byText.set(key, candidate)
    }
  }

  const selected: SelectedEvidence[] = []
  for (const candidate of byText.values()) {
    if (!isActionableEvidence(candidate.ageDays)) continue
    const kindWeight = candidate.kindWeight
    const hay = evidenceTokens(candidate.text)
    const overlap = [...terms].filter((term) => hay.has(term)).length
    // Unrelated: neither the objective nor the thread terms speak to it.
    if (kindWeight === 0 && overlap === 0) continue

    let score = kindWeight + Math.min(6, overlap * 2)
    if (candidate.ageDays !== null) {
      if (candidate.ageDays <= 30) score += 3
      else if (candidate.ageDays <= 90) score += 1
    }
    if (candidate.uncertainty === 'LOW') score += 2
    else if (candidate.uncertainty === 'HIGH') score -= 2

    const objectiveLabel = OBJECTIVE_LABEL[objective] ?? objective.replace(/_/g, ' ')
    const parts = [`${candidate.kind.replace(/_/g, ' ')} is ${objectiveLabel} evidence`]
    if (overlap > 0) parts.push(`matches ${overlap} thread term${overlap === 1 ? '' : 's'}`)
    if (candidate.ageDays !== null) parts.push(`${candidate.ageDays}d old`)
    if (candidate.uncertainty === 'HIGH') parts.push('uncertain')
    selected.push({
      ref: stableEvidenceRef(candidate.kind, candidate.text, candidate.excerpt),
      kind: candidate.kind,
      text: candidate.text,
      excerpt: candidate.excerpt,
      reason: parts.join('; '),
      score,
      ageDays: candidate.ageDays,
      freshness: freshnessFor(candidate.ageDays),
      uncertainty: candidate.uncertainty,
      authority: candidate.authority,
      verification: verificationFor(candidate.uncertainty, candidate.sourceLine, candidate.authority),
      sourceLine: candidate.sourceLine,
      relevance: kindWeight,
    })
  }

  return selected
    .sort((a, b) => b.score - a.score || (a.ageDays ?? Number.POSITIVE_INFINITY) - (b.ageDays ?? Number.POSITIVE_INFINITY) || a.text.localeCompare(b.text))
    .slice(0, Math.max(0, limit))
}

/**
 * The objective a message is written for, derived from the strategy the route
 * already computed — no new field, no model call. The revenue objective is
 * authoritative when the strategy carries it (createOutreachStrategy embeds it
 * in leadContext); messageJob is the deterministic fallback. Pure.
 */
export function deriveObjectiveFromStrategy(
  strategy: OutreachStrategy | null | undefined,
): CommercialObjective {
  const match = /Commercial objective:\s*([a-z_]+)\s*\(/i.exec(strategy?.leadContext ?? '')
  if (match && match[1] in COMMERCIAL_OBJECTIVE_LABEL) {
    return match[1] as CommercialObjective
  }
  if (strategy?.messageJob === 'CLOSE_LOOP' || strategy?.messageJob === 'ACKNOWLEDGE_AND_HOLD') {
    return 'future_relationship'
  }
  // When the lead context carries no explicit objective, honor the strategy's
  // own plan instead of defaulting everything to a service pitch — a
  // peer_relationship connection note must not be briefed as a service need.
  const planned = [strategy?.probableNeed, strategy?.messageGoal].find(
    (value): value is CommercialObjective => typeof value === 'string' && value in COMMERCIAL_OBJECTIVE_LABEL,
  )
  if (planned) return planned
  return 'service_opportunity'
}
