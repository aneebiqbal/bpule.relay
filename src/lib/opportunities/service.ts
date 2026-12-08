/**
 * Opportunity dossier service — the only writer of `opportunity_dossiers`.
 *
 * Dossiers are staging: they consolidate leads, Upwork jobs and permitted
 * discovery into one actionable record, and a human converts one into a lead
 * through the canonical `store.createLead` path. This module never inserts into
 * `leads` directly.
 */
import type { DbClient } from '@/lib/db/types'
import type { Lead, UpworkJob } from '@/lib/domain/types'
import type { AuthContext } from '@/lib/auth/organization'
import type { LeadDetail, NewLeadInput, CreateLeadResult } from '@/lib/store/types'
import { verdictForQualification } from '@/lib/scoring/qualification'
import { matchUpworkJob } from '@/lib/upwork/match'
import {
  assembleDossier,
  signalsFromText,
  dedupeSignals,
  isStaleDossier,
  STALE_AFTER_DAYS,
  type AssembledDossier,
  type AssembleDossierInput,
  type Confidence,
  type DossierContradiction,
  type DossierDecisionMaker,
  type DossierEvidence,
  type DossierFreshness,
  type DossierRisk,
  type DossierServiceFit,
  type DossierSignal,
  type DossierSource,
  type DossierStatus,
  type DossierUrgency,
  type DossierValue,
  type ValueBasis,
} from './dossier'
import type { IntentLabel } from './intent'

export interface OpportunityDossierRow {
  id: string
  organization_id: string
  dedupe_key: string
  source: DossierSource
  source_ref: string | null
  company_name: string | null
  domain: string | null
  title: string | null
  context: Record<string, unknown>
  signals: DossierSignal[]
  evidence: DossierEvidence[]
  service_fit: DossierServiceFit
  decision_makers: DossierDecisionMaker[]
  risks: DossierRisk[]
  contradictions: DossierContradiction[]
  urgency: DossierUrgency
  potential_value: string | null
  potential_value_basis: ValueBasis
  recommended_action: string | null
  confidence: Confidence
  status: DossierStatus
  converted_lead_id: string | null
  freshness: DossierFreshness
  intent: IntentLabel | null
  intent_reasons: string[]
  employment_signal: boolean
  company_domain: string | null
  rejected_reason: string | null
  rejected_at: string | null
  archive_reason: string | null
  created_at: string
  updated_at: string
}

/** Manager-controlled rejection reasons. */
export const REJECTION_REASONS = [
  'not_a_fit',
  'full_time_employment',
  'no_budget',
  'no_authority',
  'duplicate',
  'out_of_scope',
  'other',
] as const
export type RejectionReason = (typeof REJECTION_REASONS)[number]

export class DossierRejectionError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 = 400) {
    super(message)
  }
}

export interface ListDossiersFilter {
  status?: DossierStatus
  urgency?: DossierUrgency
  limit?: number
}

export interface ManualDossierInput {
  company: string
  title?: string | null
  domain?: string | null
  context?: Record<string, unknown>
  signals?: DossierSignal[]
  evidence?: DossierEvidence[]
  decisionMakers?: DossierDecisionMaker[]
  risks?: DossierRisk[]
  serviceFit?: Partial<DossierServiceFit>
  value?: Partial<DossierValue>
  signalKey?: string | null
}

export interface ConvertDossierArgs {
  orgId: string
  dossierId: string
  actorRepId: string
  assigneeRepId?: string | null
  /** Test/route seam: defaults to the request-scoped store. */
  store?: DossierStore
  /** Full auth context; when present an assigned task is created. */
  auth?: AuthContext | null
}

export interface DossierStore {
  organizationId?: string
  createLead(input: NewLeadInput): Promise<CreateLeadResult>
  getLead(id: string): Promise<LeadDetail | null>
}

export interface ConvertDossierResult {
  dossier: OpportunityDossierRow
  lead: Lead | null
  converted: boolean
  alreadyConverted: boolean
  blocked?: boolean
  reason?: string
  task?: unknown | null
  taskError?: string | null
}

export async function listDossiers(
  client: DbClient,
  orgId: string,
  filter: ListDossiersFilter = {},
): Promise<OpportunityDossierRow[]> {
  let query = client
    .from('opportunity_dossiers')
    .select('*')
    .eq('organization_id', orgId)
  if (filter.status) query = query.eq('status', filter.status)
  if (filter.urgency) query = query.eq('urgency', filter.urgency)
  query = query.order('created_at', { ascending: false })
  if (filter.limit) query = query.limit(filter.limit)
  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as OpportunityDossierRow[]
}

export async function getDossier(
  client: DbClient,
  orgId: string,
  id: string,
): Promise<OpportunityDossierRow | null> {
  const { data, error } = await client
    .from('opportunity_dossiers')
    .select('*')
    .eq('id', id)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (error) throw error
  return (data as OpportunityDossierRow | null) ?? null
}

async function findDossierByKey(
  client: DbClient,
  orgId: string,
  dedupeKey: string,
): Promise<OpportunityDossierRow | null> {
  const { data, error } = await client
    .from('opportunity_dossiers')
    .select('*')
    .eq('organization_id', orgId)
    .eq('dedupe_key', dedupeKey)
    .maybeSingle()
  if (error) throw error
  return (data as OpportunityDossierRow | null) ?? null
}

/**
 * Consolidate a new assembly into an existing dossier: union the evidence,
 * signals, decision makers and risks, then recompute every derived field from
 * the merged source. Nothing is overwritten away.
 */
function mergeAssembled(next: AssembledDossier, existing: OpportunityDossierRow | null): AssembledDossier {
  if (!existing) return next

  const evidence = mergeEvidence((existing.evidence ?? []) as DossierEvidence[], next.evidence)
  const signals = dedupeSignals([...(existing.signals ?? []), ...next.signals])
  const decisionMakers = mergeByKey(
    (existing.decision_makers ?? []) as DossierDecisionMaker[],
    next.decisionMakers,
    (m) => `${m.name ?? ''}|${m.title ?? ''}`,
  )
  const risks = mergeByKey(
    (existing.risks ?? []) as DossierRisk[],
    next.risks,
    (r) => `${r.topic}|${r.detail}`,
  )

  const existingFit = (existing.service_fit ?? null) as DossierServiceFit | null
  const serviceFit: Partial<DossierServiceFit> =
    next.serviceFit.score != null
      ? next.serviceFit
      : existingFit?.score != null
        ? existingFit
        : next.serviceFit

  let value: Partial<DossierValue> = next.value
  if (next.value.amount == null && existing.potential_value) {
    const parsed = Number(existing.potential_value)
    if (Number.isFinite(parsed)) {
      value = { ...next.value, amount: parsed, basis: existing.potential_value_basis ?? next.value.basis }
    }
  }

  const reassembled = assembleDossier({
    company: next.companyName,
    title: next.title,
    domain: next.domain,
    companyDomain: next.companyDomain ?? existing.company_domain ?? null,
    context: { ...((existing.context ?? {}) as Record<string, unknown>), ...next.context },
    signals,
    evidence,
    decisionMakers,
    risks,
    serviceFit,
    value,
    source: next.source,
    sourceRef: next.sourceRef,
    // The newest observation owns the label; a source that cannot classify one
    // never erases an existing, evidence-backed label.
    intent: next.intent !== null ? next.intent : existing.intent ?? null,
    intentReasons: next.intent !== null ? next.intentReasons : existing.intent_reasons ?? [],
    employmentSignal: next.employmentSignal || existing.employment_signal === true,
  })

  // The lookup key was built with the caller's signalKey; reassembling from
  // sourceRef alone would compute a different key and insert a second row.
  return { ...reassembled, dedupeKey: next.dedupeKey }
}

function mergeEvidence(a: DossierEvidence[], b: DossierEvidence[]): DossierEvidence[] {
  const seen = new Set<string>()
  const out: DossierEvidence[] = []
  for (const item of [...a, ...b]) {
    const key = `${item.text}|${item.source}|${item.observedAt}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

function mergeByKey<T>(a: T[], b: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const item of [...a, ...b]) {
    const k = key(item)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(item)
  }
  return out
}

export async function upsertDossier(
  client: DbClient,
  orgId: string,
  input: AssembleDossierInput & { source: DossierSource },
): Promise<OpportunityDossierRow> {
  const assembled = assembleDossier(input)
  const existing = await findDossierByKey(client, orgId, assembled.dedupeKey)
  const merged = mergeAssembled(assembled, existing)

  // jsonb values are stringified here so the same payload works on the
  // Supabase and Neon/Postgres adapters (the latter's jsonb allowlist is a
  // shared module this service does not own).
  const row = {
    organization_id: orgId,
    dedupe_key: merged.dedupeKey,
    source: merged.source,
    source_ref: merged.sourceRef,
    company_name: merged.companyName,
    domain: merged.domain,
    title: merged.title,
    context: JSON.stringify(merged.context),
    signals: JSON.stringify(merged.signals),
    evidence: JSON.stringify(merged.evidence),
    service_fit: JSON.stringify(merged.serviceFit),
    decision_makers: JSON.stringify(merged.decisionMakers),
    risks: JSON.stringify(merged.risks),
    contradictions: JSON.stringify(merged.contradictions),
    urgency: merged.urgency,
    potential_value: merged.value.amount != null ? String(merged.value.amount) : null,
    potential_value_basis: merged.value.basis,
    recommended_action: merged.recommendedAction,
    confidence: merged.confidence,
    status: existing?.status ?? 'OPEN',
    converted_lead_id: existing?.converted_lead_id ?? null,
    freshness: JSON.stringify(merged.freshness),
    intent: merged.intent,
    intent_reasons: JSON.stringify(merged.intentReasons),
    employment_signal: merged.employmentSignal,
    company_domain: merged.companyDomain,
  }

  const { data, error } = await client
    .from('opportunity_dossiers')
    .upsert(row, { onConflict: 'organization_id,dedupe_key' })
    .select('*')
    .single()
  if (error) throw error
  return data as OpportunityDossierRow
}

export async function createManualDossier(
  client: DbClient,
  orgId: string,
  input: ManualDossierInput,
): Promise<OpportunityDossierRow> {
  return upsertDossier(client, orgId, {
    ...input,
    source: 'manual',
    sourceRef: input.signalKey ?? null,
    companyDomain: input.domain ?? null,
  })
}

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => (typeof item === 'string' ? item : String(item))).filter(Boolean)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function asNumber(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

/**
 * Build a dossier from a stored lead. The lead's canonical intelligence is the
 * authority; the dossier only re-projects it (fit, value, risks, evidence).
 */
export async function upsertDossierFromLead(
  client: DbClient,
  orgId: string,
  lead: Lead,
): Promise<OpportunityDossierRow> {
  const ci = asRecord(lead.canonicalIntelligence)
  const buyer = asRecord(lead.buyerIntent ?? ci.buyerIntent)
  const buyerEvidence = Array.isArray(buyer.evidence)
    ? buyer.evidence.map((item) => asRecord(item).text).filter((text): text is string => Boolean(text))
    : []
  const observedAt = lead.scoredAt ?? lead.createdAt ?? new Date().toISOString()
  const rawText = [
    lead.titleRaw,
    lead.signalEvidence,
    lead.verbatimQuote,
    lead.rawInput,
    ...asStringArray(ci.reasons),
    ...buyerEvidence,
  ]
    .filter(Boolean)
    .join('\n')

  const signals = signalsFromText(rawText)
  if (buyer.verifiedBudget === true) signals.push({ topic: 'budget', polarity: 'positive', strength: 'strong', evidence: 'verified budget' })
  if (buyer.verifiedBuyerRequest === true) signals.push({ topic: 'buyer_request', polarity: 'positive', strength: 'strong', evidence: 'verified request' })
  if (buyer.verifiedHiringNeed === true) signals.push({ topic: 'hiring', polarity: 'positive', strength: 'moderate', evidence: 'verified hiring need' })

  const evidence: DossierEvidence[] = []
  if (lead.signalEvidence) {
    evidence.push({ text: lead.signalEvidence, source: lead.source ?? 'lead', observedAt, topic: 'signal', polarity: 'positive' })
  }
  if (lead.verbatimQuote) {
    evidence.push({ text: lead.verbatimQuote, source: 'verbatim', observedAt, topic: 'verbatim', polarity: 'positive' })
  }
  for (const reason of asStringArray(ci.reasons)) {
    evidence.push({ text: reason, source: 'canonical_intelligence', observedAt, topic: 'reason', polarity: 'positive' })
  }
  for (const item of asStringArray(ci.evidence).slice(0, 10)) {
    evidence.push({ text: item, source: 'canonical_intelligence', observedAt, topic: 'reason', polarity: 'neutral' })
  }
  const ledger = asRecord(lead.evidenceLedger)
  for (const item of asStringArray(ledger.items).slice(0, 10)) {
    evidence.push({ text: item, source: 'evidence_ledger', observedAt, topic: 'ledger', polarity: 'neutral' })
  }

  const decisionMakers: DossierDecisionMaker[] = []
  if (lead.contactName) {
    decisionMakers.push({
      name: lead.contactName,
      title: lead.contactTitle ?? null,
      role: null,
      evidence: lead.verbatimQuote ?? lead.signalEvidence ?? null,
    })
  }
  for (const raw of asStringArray(ci.decisionMakers ?? ci.decision_makers).slice(0, 5)) {
    decisionMakers.push({ name: raw, title: null, role: null, evidence: null })
  }

  const risks: DossierRisk[] = []
  for (const raw of asStringArray(ci.risks)) {
    risks.push({ topic: 'opportunity', detail: raw, severity: 'MEDIUM' })
  }
  for (const signal of signals.filter((s) => s.polarity === 'negative')) {
    risks.push({ topic: signal.topic, detail: signal.evidence ?? signal.topic, severity: signal.strength === 'strong' ? 'HIGH' : 'MEDIUM' })
  }

  const fitLevel = (ci.fitLevel ?? ci.qualification ?? lead.qualification ?? null) as string | null
  const fitScore = asNumber(ci.fitScore ?? lead.canonicalScore ?? lead.score)
  const serviceFit: Partial<DossierServiceFit> = {
    score: fitScore,
    level: fitLevel,
    reasons: asStringArray(ci.reasons).slice(0, 6),
    capabilities: asStringArray(ci.capabilities),
  }

  const value: Partial<DossierValue> = {
    amount: asNumber(ci.potentialValue ?? ci.estimatedValue ?? ci.budget ?? ci.value),
    currency: (ci.currency as string) ?? 'USD',
    basis: ci.verifiedValue === true ? 'VERIFIED' : asNumber(ci.potentialValue ?? ci.estimatedValue) != null ? 'ESTIMATE' : 'UNKNOWN',
    note: (ci.valueNote as string) ?? (asNumber(ci.potentialValue) != null ? 'From canonical intelligence' : null),
  }

  return upsertDossier(client, orgId, {
    company: lead.company,
    title: lead.titleRaw ?? lead.signalEvidence ?? null,
    domain: hostOf(lead.url) ?? (ci.companyDomain as string | null) ?? null,
    companyDomain: hostOf(lead.url) ?? (ci.companyDomain as string | null) ?? null,
    text: rawText,
    context: {
      leadId: lead.id,
      signalType: lead.signalType,
      verdict: lead.verdict ?? null,
      qualification: lead.qualification ?? (ci.qualification as string | null) ?? null,
      score: lead.canonicalScore ?? lead.score ?? null,
      source: lead.source ?? null,
      location: lead.locationRaw ?? null,
      url: lead.url ?? null,
    },
    signals,
    evidence,
    decisionMakers,
    risks,
    serviceFit,
    value,
    source: lead.source === 'upwork' ? 'upwork' : 'import',
    sourceRef: lead.id,
    signalKey: `lead:${lead.id}`,
  })
}

/**
 * Build a dossier from an Upwork job. Reuses the canonical `matchUpworkJob`
 * score — no second scoring path.
 */
export async function upsertDossierFromUpworkJob(
  client: DbClient,
  orgId: string,
  job: UpworkJob,
): Promise<OpportunityDossierRow> {
  const match = matchUpworkJob(job, [])
  const score = match.score
  const observedAt = job.postedAt ?? job.createdAt

  const signals: DossierSignal[] = []
  for (const reason of score.reasons) {
    signals.push({ topic: 'fit', polarity: 'positive', strength: 'moderate', evidence: reason })
  }
  for (const watch of score.watchOut) {
    signals.push({ topic: 'risk', polarity: 'negative', strength: 'moderate', evidence: watch })
  }
  if (score.facts.start.urgency === 'asap') {
    signals.push({ topic: 'timeline', polarity: 'positive', strength: 'strong', evidence: score.facts.start.evidence ?? 'starts ASAP' })
  } else if (score.facts.start.urgency === 'soon') {
    signals.push({ topic: 'timeline', polarity: 'positive', strength: 'moderate', evidence: score.facts.start.evidence ?? 'starts soon' })
  }
  if (score.facts.posted.hoursAgo != null && score.facts.posted.hoursAgo <= 24) {
    signals.push({ topic: 'recency', polarity: 'positive', strength: 'moderate', evidence: 'posted today' })
  }
  if (score.facts.client.paymentVerified === false) {
    signals.push({ topic: 'client', polarity: 'negative', strength: 'strong', evidence: 'payment not verified' })
  }
  if (score.facts.rate.type === 'unknown') {
    signals.push({ topic: 'budget', polarity: 'negative', strength: 'moderate', evidence: 'no rate or budget stated' })
  }

  const evidence: DossierEvidence[] = [
    { text: job.title, source: 'upwork', observedAt, topic: 'job_post', polarity: 'positive' },
  ]
  if (job.description) {
    evidence.push({
      text: job.description.slice(0, 400),
      source: 'upwork',
      observedAt,
      topic: 'job_post',
      polarity: 'neutral',
    })
  }
  for (const reason of score.reasons) {
    evidence.push({ text: reason, source: 'upwork_score', observedAt, topic: 'reason', polarity: 'positive' })
  }
  for (const watch of score.watchOut) {
    evidence.push({ text: watch, source: 'upwork_score', observedAt, topic: 'risk', polarity: 'negative' })
  }

  const decisionMakers: DossierDecisionMaker[] = job.clientName
    ? [{ name: job.clientName, title: 'Upwork client', role: null, evidence: job.title }]
    : []

  const risks: DossierRisk[] = score.watchOut.map((watch) => ({
    topic: 'job',
    detail: watch,
    severity: 'MEDIUM' as const,
  }))

  const serviceFit: Partial<DossierServiceFit> = {
    score: score.score,
    level: score.qualification,
    reasons: score.reasons,
    capabilities: job.requiredSkills,
  }

  let value: Partial<DossierValue> = { amount: null, currency: 'USD', basis: 'UNKNOWN', note: null }
  if (job.budgetMax != null) {
    value = { amount: job.budgetMax, currency: 'USD', basis: 'VERIFIED', note: 'Client-stated budget' }
  } else if (job.budgetMin != null) {
    value = { amount: job.budgetMin, currency: 'USD', basis: 'VERIFIED', note: 'Client-stated budget (minimum)' }
  } else if (job.hourlyRateMax != null) {
    value = {
      amount: Math.round(job.hourlyRateMax * 40 * 4 * 3),
      currency: 'USD',
      basis: 'ESTIMATE',
      note: 'Estimated from the hourly rate; not a verified figure',
    }
  }

  return upsertDossier(client, orgId, {
    company: job.clientName ?? 'Unknown Upwork client',
    title: job.title,
    domain: null,
    companyDomain: (asRecord(job.extractedFields).companyDomain as string | null) ?? null,
    text: `${job.title}\n${job.description}`,
    context: {
      jobId: job.id,
      verdict: job.verdict ?? score.verdict,
      qualification: score.qualification,
      score: score.score,
      skills: job.requiredSkills,
      postedAt: job.postedAt ?? null,
      engagementType: job.engagementType ?? null,
      rawInput: job.rawInput ? job.rawInput.slice(0, 1000) : null,
    },
    signals,
    evidence,
    decisionMakers,
    risks,
    serviceFit,
    value,
    source: 'upwork',
    sourceRef: job.id,
    signalKey: `job:${job.id}`,
  })
}

/**
 * Convert a dossier into a lead. Idempotent: a dossier that already carries a
 * `converted_lead_id` returns that lead without creating a second one.
 *
 * The lead is created through `store.createLead` so canonical dedupe,
 * attribution and intelligence persistence are never bypassed.
 */
export async function convertDossierToLead(
  client: DbClient,
  args: ConvertDossierArgs,
): Promise<ConvertDossierResult> {
  const { orgId, dossierId, actorRepId } = args
  const dossier = await getDossier(client, orgId, dossierId)
  if (!dossier) throw new Error('Dossier not found')

  if (dossier.converted_lead_id) {
    const store = await resolveStore(args.store)
    const lead = await store.getLead(dossier.converted_lead_id).catch(() => null)
    return { dossier, lead, converted: false, alreadyConverted: true, task: null }
  }

  const store = await resolveStore(args.store)
  if (store.organizationId && store.organizationId !== orgId) {
    throw new Error('Dossier store is scoped to another organization')
  }

  const context = asRecord(dossier.context)
  const decisionMaker = (dossier.decision_makers ?? [])[0] ?? null
  const firstEvidence = (dossier.evidence ?? [])[0] ?? null
  const source: NewLeadInput['source'] = dossier.source === 'upwork' ? 'upwork' : 'other'

  const input: NewLeadInput = {
    company: dossier.company_name ?? 'Unknown company',
    contactName: decisionMaker?.name ?? (context.contactName as string | null) ?? null,
    contactTitle: decisionMaker?.title ?? (context.contactTitle as string | null) ?? null,
    titleRaw: dossier.title ?? null,
    locationRaw: (context.location as string | null) ?? null,
    url: dossier.domain ? `https://${dossier.domain}` : (context.url as string | null) ?? null,
    rawInput: JSON.stringify({
      dossierId: dossier.id,
      context,
      evidence: (dossier.evidence ?? []).slice(0, 10),
    }).slice(0, 4000),
    source,
    signalType: asNumber(context.signalType) ?? null,
    signalEvidence: firstEvidence?.text ?? null,
    verbatimQuote: (dossier.evidence ?? []).find((e) => e.topic === 'verbatim')?.text ?? null,
    tags: ['opportunity-dossier'],
    score: dossier.service_fit?.score ?? null,
    verdict: verdictForQualification(dossier.service_fit?.level ?? null),
    qualification: dossier.service_fit?.level ?? null,
    canonicalIntelligence: {
      dossierId: dossier.id,
      urgency: dossier.urgency,
      recommendedAction: dossier.recommended_action,
      serviceFit: dossier.service_fit,
      decisionMakers: dossier.decision_makers,
      risks: dossier.risks,
      contradictions: dossier.contradictions,
      potentialValue: dossier.potential_value,
      potentialValueBasis: dossier.potential_value_basis,
    },
    // A dossier conversion may not have a channel identity yet; the lead can
    // start unassigned and be attributed later.
    allowUnassigned: true,
  }

  const result = await store.createLead(input)
  const lead: Lead | null = result.lead ?? null

  if (result.blocked) {
    const existingUsable = lead && lead.status !== 'no' && lead.status !== 'dead'
    if (!existingUsable) {
      return {
        dossier,
        lead: null,
        converted: false,
        alreadyConverted: false,
        blocked: true,
        reason: result.reason ?? 'Conversion blocked',
        task: null,
      }
    }
  }
  if (!lead) {
    return { dossier, lead: null, converted: false, alreadyConverted: false, blocked: true, reason: 'Lead was not created', task: null }
  }

  const { data, error } = await client
    .from('opportunity_dossiers')
    .update({
      converted_lead_id: lead.id,
      status: 'CONVERTED',
      updated_at: new Date().toISOString(),
    })
    .eq('id', dossierId)
    .eq('organization_id', orgId)
    .select('*')
    .single()
  if (error) throw error
  const updated = data as OpportunityDossierRow

  let task: unknown | null = null
  let taskError: string | null = null
  if (args.auth) {
    try {
      const { createAssignedTask } = await import('@/lib/tasks/assigned-tasks')
      task = await createAssignedTask(client, args.auth, {
        assigneeRepId: args.assigneeRepId ?? actorRepId,
        kind: 'RESEARCH',
        title: `Work the ${updated.company_name ?? 'opportunity'} opportunity`,
        description: updated.recommended_action ?? updated.title ?? null,
        leadId: lead.id,
        priority: updated.urgency === 'URGENT' ? 'HIGH' : 'NORMAL',
      })
    } catch (taskErr) {
      // The lead conversion is the primary action; a task failure is surfaced,
      // never allowed to roll it back.
      taskError = taskErr instanceof Error ? taskErr.message : String(taskErr)
    }
  }

  return { dossier: updated, lead, converted: true, alreadyConverted: false, task, taskError }
}

async function resolveStore(store: DossierStore | undefined): Promise<DossierStore> {
  if (store) return store
  const { createScoutStore } = await import('@/lib/store')
  return createScoutStore()
}

// ── Rejection + stale sweep ──────────────────────────────────────────────────

/**
 * Record a human rejection. The reason is allowlisted so the column stays
 * machine-readable; the write is idempotent per reason and never touches a
 * converted dossier (the lead owns it).
 */
export async function rejectDossier(
  client: DbClient,
  orgId: string,
  id: string,
  reason: string,
  options: { now?: Date } = {},
): Promise<OpportunityDossierRow> {
  if (!REJECTION_REASONS.includes(reason as RejectionReason)) {
    throw new DossierRejectionError(
      `Reason must be one of: ${REJECTION_REASONS.join(', ')}.`,
      400,
    )
  }

  const { data, error } = await client
    .from('opportunity_dossiers')
    .select('*')
    .eq('id', id)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new DossierRejectionError('Opportunity not found.', 404)

  const current = data as OpportunityDossierRow
  if (current.status === 'CONVERTED') {
    throw new DossierRejectionError('A converted opportunity is managed by its lead.', 409)
  }
  if (current.rejected_reason === reason) return current

  const now = (options.now ?? new Date()).toISOString()
  const { data: updated, error: updateError } = await client
    .from('opportunity_dossiers')
    .update({ rejected_reason: reason, rejected_at: now, updated_at: now })
    .eq('id', id)
    .eq('organization_id', orgId)
    .select('*')
    .single()
  if (updateError) throw updateError
  return updated as OpportunityDossierRow
}

export interface StaleSweepOptions {
  /** Review window in days. */
  staleAfterDays?: number
  now?: Date
  /** Review flag: purchasing-intent rows are reported, never auto-archived. */
  allowPurchasing?: boolean
  limit?: number
}

export interface StaleSweepReport {
  archived: number
  skippedPurchasing: number
  purchasingIds: string[]
}

interface StaleCandidate {
  id: string
  status: string | null
  intent: string | null
  evidence: DossierEvidence[]
}

/**
 * Pure partition used by the sweep (and its tests): which rows the archive
 * write would touch and which purchasing rows must be reviewed first.
 */
export function partitionStaleDossiers(
  rows: readonly StaleCandidate[],
  now: Date = new Date(),
  staleAfterDays: number = STALE_AFTER_DAYS,
  allowPurchasing = false,
): { archiveIds: string[]; skippedPurchasing: string[] } {
  const archiveIds: string[] = []
  const skippedPurchasing: string[] = []
  for (const row of rows) {
    if (row.status === 'ARCHIVED') continue
    if (!isStaleDossier(row, now, staleAfterDays)) continue
    if (row.intent === 'purchasing_intent' && !allowPurchasing) {
      skippedPurchasing.push(row.id)
      continue
    }
    archiveIds.push(row.id)
  }
  return { archiveIds, skippedPurchasing }
}

/**
 * Archive every stale, non-purchasing dossier. Idempotent: an already-archived
 * row is not rewritten. Purchasing-intent rows are reported, never archived
 * without the explicit review flag.
 */
export async function markStaleDossiers(
  client: DbClient,
  orgId: string,
  options: StaleSweepOptions = {},
): Promise<StaleSweepReport> {
  const now = options.now ?? new Date()
  const staleAfterDays = options.staleAfterDays ?? STALE_AFTER_DAYS
  const limit = Math.max(1, Math.min(options.limit ?? 1000, 5000))

  const { data, error } = await client
    .from('opportunity_dossiers')
    .select('id, status, intent, evidence')
    .eq('organization_id', orgId)
    .neq('status', 'ARCHIVED')
    .limit(limit)
  if (error) throw error

  const partition = partitionStaleDossiers((data ?? []) as StaleCandidate[], now, staleAfterDays, options.allowPurchasing === true)

  if (partition.archiveIds.length > 0) {
    const { error: updateError } = await client
      .from('opportunity_dossiers')
      .update({ status: 'ARCHIVED', archive_reason: 'stale', updated_at: now.toISOString() })
      .in('id', partition.archiveIds)
      .eq('organization_id', orgId)
    if (updateError) throw updateError
  }

  return {
    archived: partition.archiveIds.length,
    skippedPurchasing: partition.skippedPurchasing.length,
    purchasingIds: partition.skippedPurchasing.slice(0, 50),
  }
}
