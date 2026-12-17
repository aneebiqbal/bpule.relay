/**
 * Upwork Revenue OS service — the only writer of the `upwork_os_*` tables.
 *
 * It reads the canonical Upwork authorities (upwork_jobs, upwork_applications,
 * upwork_messages, upwork_proposal_versions) and adds capture history,
 * freshness, org-wide matching, referrals, profile intelligence, market demand,
 * Connects ledger, conversation state and commercial outcomes.
 *
 * Every write is organization-scoped and idempotent where a human action can be
 * repeated. Nothing here changes a canonical job score, status or application.
 */
import type { ScoutStore } from '@/lib/store/types'
import type { AuthContext } from '@/lib/auth/organization'
import type { UpworkJob, UpworkApplication } from '@/lib/domain/types'
import type {
  CaptureVersion,
  CommercialOutcome,
  ConnectsBudgetPolicy,
  ConnectsException,
  ConversationContext,
  Freshness,
  FreshnessPolicy,
  OrgMatchReport,
  OrgPolicy,
  ProfileBudget,
  RepAction,
  SubmissionProfile,
} from './types'
import { normalizePolicy, freshnessOf, postedAtFromHoursAgo, overrideActive, DEFAULT_FRESHNESS_POLICY } from './freshness'
import { canonicalJobIdentity, captureSourceHash } from './identity'
import { readUpworkJobFacts } from '@/lib/upwork/facts'
import { matchOrgWide } from './matching'
import { buildActionQueue, type ActionQueueInput } from './action-queue'
import { summarizeConnects, type ConnectsApplication, type ConnectsLedgerRow } from './connects'
import type { DemandSummary } from './market'
import { isRelevantJob } from './relevance'
import { analyzeApplications, compareProfileVariants, type LearningApplication } from './learning'
import { isLearningCategory, recordCommunicationPreference } from '@/lib/relay/learning'

// ── Row shapes ───────────────────────────────────────────────────────────────

interface CaptureRow {
  id: string
  job_id: string
  source_url: string | null
  source_key: string
  source_hash: string
  raw_input: string | null
  extracted_fields: Record<string, unknown>
  extraction_version: string | null
  provider: string | null
  degraded: boolean
  captured_by: string | null
  first_seen_at: string
  last_seen_at: string
}

interface ReferralRow {
  id: string
  job_id: string
  from_rep_id: string | null
  to_profile_id: string | null
  to_rep_id: string | null
  reason: string
  evidence: Record<string, unknown>
  priority: string
  status: string
  review_deadline: string | null
  response: string | null
  task_id: string | null
  created_at: string
  decided_at: string | null
  decided_by: string | null
}

interface DossierRow {
  id: string
  profile_id: string
  version: number
  title: string | null
  overview: string | null
  skills: string[]
  employment: unknown[]
  portfolio: unknown[]
  positioning: Record<string, unknown>
  communication: Record<string, unknown>
  sources: unknown[]
  missing: string[]
  review_status: string
  approved_at: string | null
  approved_by: string | null
  created_at: string
  superseded_at: string | null
}

interface VariantRow {
  id: string
  profile_id: string
  dossier_version: number | null
  title: string | null
  overview: string | null
  skills: string[]
  rate: number | null
  positioning: string | null
  proposal_style: string | null
  effective_from: string | null
  approved_by: string | null
  approved_at: string | null
  applied_at: string | null
  created_at: string
}

interface ConversationRow {
  job_id: string
  relationship_state: string
  agreed_requirements: string[]
  unresolved_questions: string[]
  promises: string[]
  updated_at: string
}

interface OutcomeRow {
  id: string
  job_id: string
  application_id: string | null
  stage: 'offer' | 'negotiation' | 'won' | 'lost'
  agreed_rate: number | null
  agreed_currency: string
  agreed_scope: string | null
  milestones: unknown[]
  confirmed_at: string | null
  revenue_agreed: number | null
  revenue_invoiced: number | null
  revenue_collected: number | null
  notes: string | null
  created_at: string
  updated_at: string
}

const rows = <T>(result: { data: T[] | null; error: { message: string } | null }): T[] => {
  if (result.error) throw new Error(result.error.message)
  return result.data ?? []
}

const one = <T>(result: { data: T | null; error: { message: string } | null }): T | null => {
  if (result.error) throw new Error(result.error.message)
  return result.data ?? null
}

// ── Policy ───────────────────────────────────────────────────────────────────

export async function loadOrgPolicy(store: ScoutStore, organizationId: string): Promise<OrgPolicy> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_org_policy')
    .select('freshness_enabled, freshness_fresh_minutes, freshness_priority_minutes, connects_daily_budget, connects_weekly_budget, connects_monthly_budget, connects_warning_percent, connects_approval_threshold')
    .eq('organization_id', organizationId)
    .maybeSingle()
  const row = one<{
    freshness_enabled: boolean
    freshness_fresh_minutes: number
    freshness_priority_minutes: number
    connects_daily_budget: number | null
    connects_weekly_budget: number | null
    connects_monthly_budget: number | null
    connects_warning_percent: number | null
    connects_approval_threshold: number | null
  }>(result as never)
  return {
    ...normalizePolicy(row
      ? { enabled: row.freshness_enabled, freshMinutes: row.freshness_fresh_minutes, priorityMinutes: row.freshness_priority_minutes }
      : DEFAULT_FRESHNESS_POLICY),
    dailyBudget: row?.connects_daily_budget ?? null,
    weeklyBudget: row?.connects_weekly_budget ?? null,
    monthlyBudget: row?.connects_monthly_budget ?? null,
    warningPercent: row?.connects_warning_percent ?? null,
    approvalThreshold: row?.connects_approval_threshold ?? null,
  }
}

export async function saveOrgPolicy(store: ScoutStore, organizationId: string, policy: OrgPolicy): Promise<void> {
  const normalized = normalizePolicy(policy)
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_org_policy')
    .upsert({
      organization_id: organizationId,
      freshness_enabled: normalized.enabled,
      freshness_fresh_minutes: normalized.freshMinutes,
      freshness_priority_minutes: normalized.priorityMinutes,
      connects_daily_budget: policy.dailyBudget ?? null,
      connects_weekly_budget: policy.weeklyBudget ?? null,
      connects_monthly_budget: policy.monthlyBudget ?? null,
      connects_warning_percent: policy.warningPercent ?? null,
      connects_approval_threshold: policy.approvalThreshold ?? null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'organization_id' })
  if (result.error) throw new Error(result.error.message)
}

/** Warn when confirmed spend has crossed a configured internal budget. */
export function connectsBudgetWarnings(spend: number, budget: ConnectsBudgetPolicy): string[] {
  const warnings: string[] = []
  const limits: Array<[string, number | null]> = [
    ['daily', budget.dailyBudget],
    ['weekly', budget.weeklyBudget],
    ['monthly', budget.monthlyBudget],
  ]
  for (const [label, limit] of limits) {
    if (limit == null) continue
    const percent = limit > 0 ? Math.round((spend / limit) * 100) : 0
    if (spend > limit) {
      warnings.push(`Confirmed Connects spend ${spend} is over the internal ${label} budget of ${limit} (${percent}%).`)
    } else if (budget.warningPercent != null && percent >= budget.warningPercent) {
      warnings.push(`Confirmed Connects spend ${spend} is at ${percent}% of the internal ${label} budget of ${limit} (warning threshold ${budget.warningPercent}%).`)
    }
  }
  if (budget.approvalThreshold != null && spend > budget.approvalThreshold) {
    warnings.push(`Confirmed Connects spend ${spend} is over the approval threshold of ${budget.approvalThreshold}; an authorized exception is required.`)
  }
  return warnings
}

// ── Profile Connects budgets and authorized exceptions ──────────────────────

export async function loadProfileBudgets(store: ScoutStore, organizationId: string): Promise<ProfileBudget[]> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_profile_budgets')
    .select('profile_id, daily_budget, weekly_budget, monthly_budget')
    .eq('organization_id', organizationId)
  return rows<{ profile_id: string; daily_budget: number | null; weekly_budget: number | null; monthly_budget: number | null }>(result as never)
    .map((row) => ({ profileId: row.profile_id, dailyBudget: row.daily_budget, weeklyBudget: row.weekly_budget, monthlyBudget: row.monthly_budget }))
}

export async function saveProfileBudget(
  store: ScoutStore,
  organizationId: string,
  input: { profileId: string; dailyBudget?: number | null; weeklyBudget?: number | null; monthlyBudget?: number | null },
): Promise<void> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_profile_budgets')
    .upsert({
      profile_id: input.profileId,
      organization_id: organizationId,
      daily_budget: input.dailyBudget ?? null,
      weekly_budget: input.weeklyBudget ?? null,
      monthly_budget: input.monthlyBudget ?? null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'profile_id' })
  if (result.error) throw new Error(result.error.message)
}

export async function listConnectsExceptions(store: ScoutStore, organizationId: string): Promise<ConnectsException[]> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_connects_exceptions')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(100)
  return rows<Record<string, unknown>>(result as never).map((row) => ({
    id: row.id as string,
    profileId: (row.profile_id as string) ?? null,
    repId: (row.rep_id as string) ?? null,
    reason: (row.reason as string) ?? '',
    amount: (row.amount as number) ?? null,
    approvedBy: (row.approved_by as string) ?? null,
    expiresAt: (row.expires_at as string) ?? null,
    createdAt: (row.created_at as string) ?? new Date().toISOString(),
  }))
}

export async function recordConnectsException(
  store: ScoutStore,
  organizationId: string,
  input: { profileId?: string | null; repId?: string | null; reason: string; amount?: number | null; approvedBy?: string | null; expiresAt?: string | null },
): Promise<void> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_connects_exceptions')
    .insert({
      organization_id: organizationId,
      profile_id: input.profileId ?? null,
      rep_id: input.repId ?? null,
      reason: input.reason,
      amount: input.amount ?? null,
      approved_by: input.approvedBy ?? null,
      expires_at: input.expiresAt ?? null,
    })
  if (result.error) throw new Error(result.error.message)
}

// ── Captures ─────────────────────────────────────────────────────────────────

export interface CaptureInput {
  jobId: string
  url?: string | null
  rawInput: string
  extractedFields: Record<string, unknown>
  extractionVersion?: string | null
  provider?: string | null
  degraded?: boolean
  capturedBy?: string | null
}

/**
 * Record one capture against a canonical job. Deduplication is by the canonical
 * identity: the same Upwork job id always resolves to the same job, and an
 * identical paste is never processed twice.
 */
export async function recordCapture(store: ScoutStore, organizationId: string, input: CaptureInput): Promise<CaptureVersion> {
  const client = store.getSupabaseClient()
  const identity = canonicalJobIdentity({
    url: input.url,
    canonicalId: typeof input.extractedFields.canonicalJobId === 'string' ? input.extractedFields.canonicalJobId : null,
    title: typeof input.extractedFields.title === 'string' ? input.extractedFields.title : undefined,
    description: typeof input.extractedFields.description === 'string' ? input.extractedFields.description : undefined,
  })
  const sourceHash = captureSourceHash(input.rawInput)

  const existing = one<CaptureRow>(await client
    .from('upwork_os_captures')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('source_key', identity.key)
    .order('last_seen_at', { ascending: false })
    .limit(1)
    .maybeSingle() as never)

  if (existing) {
    const updated = one<CaptureRow>(await client
      .from('upwork_os_captures')
      .update({ last_seen_at: new Date().toISOString(), raw_input: input.rawInput })
      .eq('id', existing.id)
      .select('*')
      .single() as never)
    return mapCapture(updated ?? existing, existing.source_hash === sourceHash)
  }

  const inserted = one<CaptureRow>(await client
    .from('upwork_os_captures')
    .insert({
      organization_id: organizationId,
      job_id: input.jobId,
      source_url: input.url ?? null,
      source_key: identity.key,
      source_hash: sourceHash,
      raw_input: input.rawInput,
      extracted_fields: input.extractedFields,
      extraction_version: input.extractionVersion ?? null,
      provider: input.provider ?? null,
      degraded: input.degraded ?? false,
      captured_by: input.capturedBy ?? null,
    })
    .select('*')
    .single() as never)
  if (!inserted) throw new Error('Could not record the capture.')
  return mapCapture(inserted, false)
}

export async function listCaptures(store: ScoutStore, jobId: string): Promise<CaptureVersion[]> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_captures')
    .select('*')
    .eq('job_id', jobId)
    .order('last_seen_at', { ascending: false })
  return rows<CaptureRow>(result as never).map((row) => mapCapture(row, false))
}

function mapCapture(row: CaptureRow, isDuplicate: boolean): CaptureVersion {
  return {
    id: row.id,
    jobId: row.job_id,
    sourceUrl: row.source_url,
    sourceKey: row.source_key,
    sourceHash: row.source_hash,
    extractedFields: row.extracted_fields ?? {},
    extractionVersion: row.extraction_version,
    provider: row.provider,
    degraded: row.degraded,
    capturedAt: row.last_seen_at,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    isDuplicate,
  }
}

/** Find an existing canonical job by identity, so a re-capture is a version, not a twin. */
export async function findJobByIdentity(
  store: ScoutStore,
  organizationId: string,
  identity: { key: string },
): Promise<string | null> {
  const row = one<{ job_id: string }>(await store
    .getSupabaseClient()
    .from('upwork_os_captures')
    .select('job_id')
    .eq('organization_id', organizationId)
    .eq('source_key', identity.key)
    .limit(1)
    .maybeSingle() as never)
  return row?.job_id ?? null
}

// ── Freshness ────────────────────────────────────────────────────────────────

export async function freshnessForJob(
  store: ScoutStore,
  job: UpworkJob,
  policy: FreshnessPolicy,
  now: Date = new Date(),
): Promise<Freshness> {
  const captures = await listCaptures(store, job.id)
  const latest = captures[0] ?? null
  const fields = latest?.extractedFields ?? {}
  const hoursAgo = typeof fields.postedHoursAgo === 'number' ? fields.postedHoursAgo : null
  const capturedAt = latest?.lastSeenAt ?? job.createdAt ?? null
  const postedAt = job.postedAt
    ? job.postedAt
    : postedAtFromHoursAgo(hoursAgo, capturedAt ?? now)
  return freshnessOf(postedAt, capturedAt, now, policy)
}

export async function activeOverride(store: ScoutStore, jobId: string, now: Date = new Date()): Promise<string | null> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_freshness_overrides')
    .select('override_until')
    .eq('job_id', jobId)
    .order('created_at', { ascending: false })
    .limit(1)
  const list = rows<{ override_until: string }>(result as never)
  const latest = list[0]
  if (!latest) return null
  return overrideActive(latest.override_until, now) ? latest.override_until : null
}

export async function requalifyJob(
  store: ScoutStore,
  organizationId: string,
  jobId: string,
  repId: string,
  reason: string,
  hours = 24,
): Promise<void> {
  const until = new Date(Date.now() + hours * 3_600_000).toISOString()
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_freshness_overrides')
    .insert({ organization_id: organizationId, job_id: jobId, rep_id: repId, reason, override_until: until })
  if (result.error) throw new Error(result.error.message)
}

// ── Org-wide match ───────────────────────────────────────────────────────────

export async function matchJobOrgWide(
  store: ScoutStore,
  job: UpworkJob,
  senders: Parameters<typeof matchOrgWide>[0]['profiles'],
  profileRates?: Record<string, number | null>,
  profileLocations?: Record<string, string | null>,
): Promise<OrgMatchReport> {
  const facts = readUpworkJobFacts(job.rawInput ?? [job.title, job.description].filter(Boolean).join('\n'))
  return matchOrgWide({ job, facts, profiles: senders, profileRates, profileLocations })
}

// ── Referrals ────────────────────────────────────────────────────────────────

export async function referJob(
  store: ScoutStore,
  organizationId: string,
  input: {
    jobId: string
    fromRepId: string
    toProfileId?: string | null
    toRepId?: string | null
    reason: string
    evidence?: Record<string, unknown>
    priority?: string
    reviewDeadline?: string | null
  },
): Promise<void> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_referrals')
    .insert({
      organization_id: organizationId,
      job_id: input.jobId,
      from_rep_id: input.fromRepId,
      to_profile_id: input.toProfileId ?? null,
      to_rep_id: input.toRepId ?? null,
      reason: input.reason,
      evidence: input.evidence ?? {},
      priority: input.priority ?? 'normal',
      review_deadline: input.reviewDeadline ?? null,
    })
  if (result.error) throw new Error(result.error.message)
}

export async function decideReferral(
  store: ScoutStore,
  organizationId: string,
  referralId: string,
  decision: 'accepted' | 'declined' | 'clarification' | 'prepared',
  repId: string,
  response?: string,
): Promise<void> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_referrals')
    .update({ status: decision, response: response ?? null, decided_at: new Date().toISOString(), decided_by: repId })
    .eq('id', referralId)
    .eq('organization_id', organizationId)
  if (result.error) throw new Error(result.error.message)
}

export async function listReferrals(store: ScoutStore, organizationId: string, jobId?: string): Promise<ReferralRow[]> {
  let query = store.getSupabaseClient().from('upwork_os_referrals').select('*').eq('organization_id', organizationId)
  if (jobId) query = query.eq('job_id', jobId)
  const result = await query.order('created_at', { ascending: false }).limit(50)
  return rows<ReferralRow>(result as never)
}

// ── Dossiers & variants ──────────────────────────────────────────────────────

export async function listDossiers(store: ScoutStore, organizationId: string, profileId?: string): Promise<DossierRow[]> {
  let query = store
    .getSupabaseClient()
    .from('upwork_os_profile_dossiers')
    .select('*')
    .eq('organization_id', organizationId)
    .is('superseded_at', null)
    .order('version', { ascending: false })
  if (profileId) query = query.eq('profile_id', profileId)
  const result = await query.limit(50)
  return rows<DossierRow>(result as never)
}

export async function getDossier(store: ScoutStore, profileId: string): Promise<DossierRow | null> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_profile_dossiers')
    .select('*')
    .eq('profile_id', profileId)
    .is('superseded_at', null)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle()
  return one<DossierRow>(result as never)
}

export async function saveDossier(
  store: ScoutStore,
  organizationId: string,
  input: {
    profileId: string
    title: string
    overview: string
    skills: string[]
    employment: unknown[]
    portfolio: unknown[]
    positioning: Record<string, unknown>
    communication: Record<string, unknown>
    sources: unknown[]
    missing: string[]
    reviewStatus?: string
  },
): Promise<DossierRow> {
  const client = store.getSupabaseClient()
  const existing = await getDossier(store, input.profileId)
  const version = (existing?.version ?? 0) + 1
  // Supersede the previous current dossier rather than deleting history.
  if (existing) {
    await client
      .from('upwork_os_profile_dossiers')
      .update({ superseded_at: new Date().toISOString(), review_status: 'superseded' })
      .eq('id', existing.id)
  }
  const inserted = one<DossierRow>(await client
    .from('upwork_os_profile_dossiers')
    .insert({
      organization_id: organizationId,
      profile_id: input.profileId,
      version,
      title: input.title,
      overview: input.overview,
      skills: input.skills,
      employment: input.employment,
      portfolio: input.portfolio,
      positioning: input.positioning,
      communication: input.communication,
      sources: input.sources,
      missing: input.missing,
      review_status: input.reviewStatus ?? 'draft',
      approved_at: input.reviewStatus === 'approved' ? new Date().toISOString() : null,
    })
    .select('*')
    .single() as never)
  if (!inserted) throw new Error('Could not save the dossier.')
  return inserted
}

export async function listVariants(store: ScoutStore, profileId: string): Promise<VariantRow[]> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_profile_variants')
    .select('*')
    .eq('profile_id', profileId)
    .order('created_at', { ascending: false })
    .limit(50)
  return rows<VariantRow>(result as never)
}

export async function saveVariant(
  store: ScoutStore,
  organizationId: string,
  input: {
    profileId: string
    dossierVersion?: number | null
    title: string
    overview?: string
    skills?: string[]
    rate?: number | null
    positioning?: string | null
    proposalStyle?: string | null
    effectiveFrom?: string | null
  },
): Promise<VariantRow> {
  const inserted = one<VariantRow>(await store
    .getSupabaseClient()
    .from('upwork_os_profile_variants')
    .insert({
      organization_id: organizationId,
      profile_id: input.profileId,
      dossier_version: input.dossierVersion ?? null,
      title: input.title,
      overview: input.overview ?? null,
      skills: input.skills ?? [],
      rate: input.rate ?? null,
      positioning: input.positioning ?? null,
      proposal_style: input.proposalStyle ?? null,
      effective_from: input.effectiveFrom ?? null,
    })
    .select('*')
    .single() as never)
  if (!inserted) throw new Error('Could not save the variant.')
  return inserted
}

export async function markVariantApplied(store: ScoutStore, variantId: string, repId: string): Promise<void> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_profile_variants')
    .update({ applied_at: new Date().toISOString(), approved_by: repId, approved_at: new Date().toISOString() })
    .eq('id', variantId)
  if (result.error) throw new Error(result.error.message)
}

// ── Market demand ────────────────────────────────────────────────────────────

export async function storeDemand(store: ScoutStore, organizationId: string, summary: DemandSummary): Promise<void> {
  const client = store.getSupabaseClient()
  for (const row of summary.rows) {
    const result = await client
      .from('upwork_os_market_demand')
      .upsert({
        organization_id: organizationId,
        day: row.day,
        dimension: row.dimension,
        key: row.key,
        count: row.count,
      }, { onConflict: 'organization_id,day,dimension,key' })
    if (result.error) throw new Error(result.error.message)
  }
}

export async function loadDemand(store: ScoutStore, organizationId: string, windowDays = 30): Promise<DemandSummary> {
  const since = new Date(Date.now() - windowDays * 86_400_000).toISOString().slice(0, 10)
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_market_demand')
    .select('day, dimension, key, count')
    .eq('organization_id', organizationId)
    .gte('day', since)
    .limit(5000)
  const rowsResult = rows<{ day: string; dimension: DemandSummary['rows'][number]['dimension']; key: string; count: number }>(result as never)
  return {
    windowDays,
    jobsConsidered: rowsResult.reduce((sum, row) => sum + row.count, 0),
    rows: rowsResult.map((row) => ({ day: row.day, dimension: row.dimension, key: row.key, count: row.count })),
    top: mergeTop(rowsResult),
  }
}

function mergeTop(rowsResult: Array<{ dimension: string; key: string; count: number }>): DemandSummary['top'] {
  const top: DemandSummary['top'] = { skill: [], role: [], industry: [], engagement: [], experience: [], title: [] }
  const merged = new Map<string, Map<string, number>>()
  for (const row of rowsResult) {
    const byKey = merged.get(row.dimension) ?? new Map<string, number>()
    byKey.set(row.key, (byKey.get(row.key) ?? 0) + row.count)
    merged.set(row.dimension, byKey)
  }
  for (const dimension of Object.keys(top)) {
    top[dimension] = [...(merged.get(dimension)?.entries() ?? [])]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
  }
  return top
}

// ── Connects ─────────────────────────────────────────────────────────────────

export async function recordConnects(
  store: ScoutStore,
  organizationId: string,
  input: { profileId?: string | null; repId?: string | null; applicationId?: string | null; connects: number; boost?: number; source?: string },
): Promise<void> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_connects_ledger')
    .insert({
      organization_id: organizationId,
      profile_id: input.profileId ?? null,
      rep_id: input.repId ?? null,
      application_id: input.applicationId ?? null,
      connects: input.connects,
      boost: input.boost ?? 0,
      source: input.source ?? 'confirmed',
    })
  if (result.error) throw new Error(result.error.message)
}

export async function loadConnectsLedger(store: ScoutStore, organizationId: string): Promise<ConnectsLedgerRow[]> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_connects_ledger')
    .select('profile_id, rep_id, application_id, connects, boost, recorded_at')
    .eq('organization_id', organizationId)
    .order('recorded_at', { ascending: false })
    .limit(2000)
  return rows<ConnectsLedgerRow>(result as never)
}

export function summarizeApplications(applications: UpworkApplication[], ledger: ConnectsLedgerRow[]) {
  return summarizeConnects(applications as unknown as ConnectsApplication[], ledger)
}

// ── Submission profile versions ──────────────────────────────────────────────

interface SubmissionProfileRow {
  id: string
  job_id: string
  application_id: string | null
  profile_id: string | null
  profile_variant_id: string | null
  proposal_version_id: string | null
  proposal_approach: string | null
  connects_spent: number | null
  submitted_at: string
  applicant_profile_id: string | null
  preparer_rep_id: string | null
  agency_name: string | null
  agency_authorized: boolean
  delivery_profile_id: string | null
  attribution_note: string | null
}

/**
 * Associate a confirmed submission with the exact profile version used. The
 * canonical application row is never altered; this is the OS-owned record.
 * Idempotent on applicationId so a repeated confirmation is one row.
 */
export async function recordSubmissionProfile(
  store: ScoutStore,
  organizationId: string,
  input: {
    jobId: string
    applicationId?: string | null
    profileId?: string | null
    profileVariantId?: string | null
    proposalVersionId?: string | null
    proposalApproach?: string | null
    connectsSpent?: number | null
    applicantProfileId?: string | null
    preparerRepId?: string | null
    agencyName?: string | null
    agencyAuthorized?: boolean
    deliveryProfileId?: string | null
    attributionNote?: string | null
  },
): Promise<SubmissionProfile> {
  const client = store.getSupabaseClient()
  if (input.applicationId) {
    const existing = one<SubmissionProfileRow>(await client
      .from('upwork_os_submission_profiles')
      .select('*')
      .eq('application_id', input.applicationId)
      .maybeSingle() as never)
    if (existing) return submissionProfile(existing)
  }
  const inserted = one<SubmissionProfileRow>(await client
    .from('upwork_os_submission_profiles')
    .insert({
      organization_id: organizationId,
      job_id: input.jobId,
      application_id: input.applicationId ?? null,
      profile_id: input.profileId ?? null,
      profile_variant_id: input.profileVariantId ?? null,
      proposal_version_id: input.proposalVersionId ?? null,
      proposal_approach: input.proposalApproach ?? null,
      connects_spent: input.connectsSpent ?? null,
      applicant_profile_id: input.applicantProfileId ?? input.profileId ?? null,
      preparer_rep_id: input.preparerRepId ?? null,
      agency_name: input.agencyName ?? null,
      agency_authorized: input.agencyAuthorized ?? false,
      delivery_profile_id: input.deliveryProfileId ?? null,
      attribution_note: input.attributionNote ?? null,
    })
    .select('*')
    .single() as never)
  if (!inserted) throw new Error('Could not record the submission profile.')
  return submissionProfile(inserted)
}

export async function listSubmissionProfiles(store: ScoutStore, organizationId: string): Promise<SubmissionProfile[]> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_submission_profiles')
    .select('*')
    .eq('organization_id', organizationId)
    .order('submitted_at', { ascending: false })
    .limit(500)
  return rows<SubmissionProfileRow>(result as never).map(submissionProfile)
}

// ── Project Catalog preparation ─────────────────────────────────────────────

interface CatalogProjectRow {
  id: string
  profile_id: string
  source_key: string
  version: number
  title: string
  description: string
  category: string | null
  skills: unknown[]
  tags: unknown[]
  packages: unknown[]
  client_requirements: unknown[]
  faqs: unknown[]
  evidence: unknown[]
  cover_brief: string | null
  missing: unknown[]
  status: string
  applied_at: string | null
  created_at: string
  updated_at: string
}

export async function listCatalogProjects(store: ScoutStore, organizationId: string, profileId?: string) {
  let query = store
    .getSupabaseClient()
    .from('upwork_os_catalog_projects')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(200)
  if (profileId) query = query.eq('profile_id', profileId)
  return rows<CatalogProjectRow>(await query as never)
}

export async function saveCatalogProject(
  store: ScoutStore,
  organizationId: string,
  input: {
    profileId: string
    sourceKey: string
    title: string
    description: string
    category?: string | null
    skills?: unknown[]
    tags?: unknown[]
    packages?: unknown[]
    clientRequirements?: unknown[]
    faqs?: unknown[]
    evidence?: unknown[]
    coverBrief?: string | null
    missing?: unknown[]
  },
): Promise<void> {
  const client = store.getSupabaseClient()
  const existing = one<{ version: number }>(await client
    .from('upwork_os_catalog_projects')
    .select('version')
    .eq('profile_id', input.profileId)
    .eq('source_key', input.sourceKey)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle() as never)
  const version = (existing?.version ?? 0) + 1
  const result = await client.from('upwork_os_catalog_projects').insert({
    organization_id: organizationId,
    profile_id: input.profileId,
    source_key: input.sourceKey,
    version,
    title: input.title,
    description: input.description,
    category: input.category ?? null,
    skills: input.skills ?? [],
    tags: input.tags ?? [],
    packages: input.packages ?? [],
    client_requirements: input.clientRequirements ?? [],
    faqs: input.faqs ?? [],
    evidence: input.evidence ?? [],
    cover_brief: input.coverBrief ?? null,
    missing: input.missing ?? [],
    status: 'draft',
  })
  if (result.error) throw new Error(result.error.message)
}

export async function decideCatalogProject(
  store: ScoutStore,
  organizationId: string,
  id: string,
  status: 'draft' | 'in_review' | 'approved',
): Promise<void> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_catalog_projects')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('organization_id', organizationId)
  if (result.error) throw new Error(result.error.message)
}

/** The external apply date is recorded only by a human. */
export async function markCatalogApplied(store: ScoutStore, organizationId: string, id: string): Promise<void> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_catalog_projects')
    .update({ applied_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('organization_id', organizationId)
  if (result.error) throw new Error(result.error.message)
}

// ── Acquisition learning ────────────────────────────────────────────────────

/**
 * Build the learning report from confirmed applications only. A proposal that
 * was generated or copied but never submitted is never analysed.
 */
export async function loadLearningReport(store: ScoutStore, organizationId: string) {
  const [jobs, applications, submissionProfiles] = await Promise.all([
    store.listUpworkJobs({ includeArchived: true, repIds: null }),
    store.listUpworkApplications({ repIds: [], includeArchived: true }),
    listSubmissionProfiles(store, organizationId),
  ])
  const jobById = new Map(jobs.map((job) => [job.id, job]))
  const submissionByApplication = new Map(
    submissionProfiles.filter((row) => row.applicationId).map((row) => [row.applicationId!, row]),
  )
  const versionIds = applications.map((app) => app.proposalVersionId).filter((id): id is string => Boolean(id))
  const versionRows = versionIds.length > 0
    ? rows<{ id: string; proof_refs: unknown[] }>(await store
      .getSupabaseClient()
      .from('upwork_proposal_versions')
      .select('id, proof_refs')
      .in('id', versionIds) as never)
    : []
  const proofByVersion = new Map(versionRows.map((row) => [row.id, row.proof_refs ?? []]))

  const input: LearningApplication[] = []
  for (const app of applications) {
    const job = jobById.get(app.jobId)
    if (!job) continue
    const submission = app.id ? submissionByApplication.get(app.id) : null
    input.push({
      applicationId: app.id,
      job,
      profileId: app.personProfileId,
      profileName: null,
      profileVariantId: submission?.profileVariantId ?? null,
      proposalVersionId: app.proposalVersionId ?? submission?.proposalVersionId ?? null,
      proposalText: app.proposalText ?? '',
      approach: submission?.proposalApproach ?? null,
      proofRefs: app.proposalVersionId ? proofByVersion.get(app.proposalVersionId) ?? [] : [],
      connectsSpent: app.connectsSpent,
      submittedAt: app.submittedAt,
      firstReplyAt: app.firstReplyAt,
      interviewAt: app.interviewAt,
      wonAt: app.wonAt,
      lostAt: app.lostAt,
      risks: Array.isArray(app.risks) ? app.risks : [],
    })
  }
  return analyzeApplications(input)
}

interface LearningRecommendationRow {
  id: string
  code: string
  category: string
  severity: string
  observed_count: number
  hypothesis: string
  recommendation: string
  evidence: unknown[]
  status: string
  created_at: string
  decided_at: string | null
  decided_by: string | null
}

/**
 * Persist the current findings as PROPOSED recommendations. Idempotent on
 * (code, category): re-running never stacks duplicates. Existing decisions are
 * never overwritten.
 */
export async function analyzeAndPersistRecommendations(store: ScoutStore, organizationId: string): Promise<number> {
  const report = await loadLearningReport(store, organizationId)
  const client = store.getSupabaseClient()
  let saved = 0
  for (const finding of report.findings) {
    const existing = one<{ id: string }>(await client
      .from('upwork_os_learning_recommendations')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('code', finding.code)
      .eq('category', finding.category)
      .maybeSingle() as never)
    if (existing) continue
    const insert = await client.from('upwork_os_learning_recommendations').insert({
      organization_id: organizationId,
      code: finding.code,
      category: finding.category,
      severity: finding.severity,
      observed_count: finding.observedCount,
      hypothesis: finding.hypothesis,
      recommendation: finding.recommendation,
      evidence: finding.examples,
      status: 'proposed',
    })
    if (insert.error) throw new Error(insert.error.message)
    saved += 1
  }
  return saved
}

/** Variant-level performance for one profile, for the optimization workspace. */
export async function loadProfileVariantMetrics(store: ScoutStore, profileId: string) {
  const [jobs, applications, submissionProfiles] = await Promise.all([
    store.listUpworkJobs({ includeArchived: true, repIds: null }),
    store.listUpworkApplications({ repIds: [], includeArchived: true }),
    listSubmissionProfiles(store, store.organizationId),
  ])
  const jobById = new Map(jobs.map((job) => [job.id, job]))
  const submissionByApplication = new Map(
    submissionProfiles.filter((row) => row.applicationId).map((row) => [row.applicationId!, row]),
  )
  const input: LearningApplication[] = []
  for (const app of applications) {
    if (app.personProfileId !== profileId) continue
    const job = jobById.get(app.jobId)
    if (!job) continue
    const submission = app.id ? submissionByApplication.get(app.id) : null
    input.push({
      applicationId: app.id,
      job,
      profileId: app.personProfileId,
      profileName: null,
      profileVariantId: submission?.profileVariantId ?? null,
      proposalVersionId: app.proposalVersionId ?? submission?.proposalVersionId ?? null,
      proposalText: app.proposalText ?? '',
      approach: submission?.proposalApproach ?? null,
      proofRefs: [],
      connectsSpent: app.connectsSpent,
      submittedAt: app.submittedAt,
      firstReplyAt: app.firstReplyAt,
      interviewAt: app.interviewAt,
      wonAt: app.wonAt,
      lostAt: app.lostAt,
      risks: Array.isArray(app.risks) ? app.risks : [],
    })
  }
  return compareProfileVariants(input)
}

export async function listLearningRecommendations(store: ScoutStore, organizationId: string) {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_learning_recommendations')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(100)
  return rows<LearningRecommendationRow>(result as never)
}

/**
 * Human decision on a recommendation. Approval of a writing-related finding
 * records the advisory preference through the canonical learning authority;
 * nothing is written silently and no profile fact is changed.
 */
export async function decideLearningRecommendation(
  store: ScoutStore,
  organizationId: string,
  recommendationId: string,
  decision: 'approved' | 'dismissed',
  authCtx: AuthContext,
) {
  const client = store.getSupabaseClient()
  const existing = one<LearningRecommendationRow>(await client
    .from('upwork_os_learning_recommendations')
    .select('*')
    .eq('id', recommendationId)
    .eq('organization_id', organizationId)
    .maybeSingle() as never)
  if (!existing) throw new Error('Recommendation not found.')

  const updated = one<LearningRecommendationRow>(await client
    .from('upwork_os_learning_recommendations')
    .update({
      status: decision === 'approved' ? 'approved' : 'dismissed',
      decided_at: new Date().toISOString(),
      decided_by: authCtx.repId,
    })
    .eq('id', recommendationId)
    .eq('organization_id', organizationId)
    .select('*')
    .single() as never)

  if (decision === 'approved' && isLearningCategory(existing.category)) {
    await recordCommunicationPreference(client, authCtx, {
      channel: 'upwork',
      category: existing.category,
      preference: existing.recommendation,
    })
  }
  return updated
}

function submissionProfile(row: SubmissionProfileRow): SubmissionProfile {
  return {
    id: row.id,
    jobId: row.job_id,
    applicationId: row.application_id,
    profileId: row.profile_id,
    profileVariantId: row.profile_variant_id,
    proposalVersionId: row.proposal_version_id,
    proposalApproach: row.proposal_approach,
    connectsSpent: row.connects_spent,
    submittedAt: row.submitted_at,
    applicantProfileId: row.applicant_profile_id,
    preparerRepId: row.preparer_rep_id,
    agencyName: row.agency_name,
    agencyAuthorized: row.agency_authorized ?? false,
    deliveryProfileId: row.delivery_profile_id,
    attributionNote: row.attribution_note,
  }
}

// ── Conversations ────────────────────────────────────────────────────────────

export async function getConversation(store: ScoutStore, jobId: string): Promise<ConversationRow | null> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_conversations')
    .select('*')
    .eq('job_id', jobId)
    .maybeSingle()
  return one<ConversationRow>(result as never)
}

export async function saveConversation(
  store: ScoutStore,
  organizationId: string,
  input: {
    jobId: string
    relationshipState: string
    agreedRequirements?: string[]
    unresolvedQuestions?: string[]
    promises?: string[]
  },
): Promise<void> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_conversations')
    .upsert({
      organization_id: organizationId,
      job_id: input.jobId,
      relationship_state: input.relationshipState,
      agreed_requirements: input.agreedRequirements ?? [],
      unresolved_questions: input.unresolvedQuestions ?? [],
      promises: input.promises ?? [],
      updated_at: new Date().toISOString(),
    }, { onConflict: 'job_id' })
  if (result.error) throw new Error(result.error.message)
}

export function conversationContext(row: ConversationRow | null): ConversationContext | null {
  if (!row) return null
  return {
    jobId: row.job_id,
    relationshipState: row.relationship_state,
    agreedRequirements: row.agreed_requirements ?? [],
    unresolvedQuestions: row.unresolved_questions ?? [],
    promises: row.promises ?? [],
    updatedAt: row.updated_at,
  }
}

// ── Outcomes ─────────────────────────────────────────────────────────────────

export async function getOutcome(store: ScoutStore, jobId: string): Promise<OutcomeRow | null> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_outcomes')
    .select('*')
    .eq('job_id', jobId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return one<OutcomeRow>(result as never)
}

export async function recordOutcome(
  store: ScoutStore,
  organizationId: string,
  input: {
    jobId: string
    applicationId?: string | null
    stage: 'offer' | 'negotiation' | 'won' | 'lost'
    agreedRate?: number | null
    currency?: string
    agreedScope?: string | null
    milestones?: unknown[]
    revenueAgreed?: number | null
    revenueInvoiced?: number | null
    revenueCollected?: number | null
    notes?: string | null
    /** Caller-supplied idempotency key; defaults to `${jobId}:${stage}`. */
    eventKey?: string | null
  },
): Promise<void> {
  // Stage history stays append-only (offer → negotiation → won/lost), but
  // replaying the same event must not create a second row.
  const outcomeEventKey = input.eventKey ?? `${input.jobId}:${input.stage}`
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_outcomes')
    .upsert(
      {
        organization_id: organizationId,
        job_id: input.jobId,
        application_id: input.applicationId ?? null,
        stage: input.stage,
        agreed_rate: input.agreedRate ?? null,
        agreed_currency: input.currency ?? 'USD',
        agreed_scope: input.agreedScope ?? null,
        milestones: input.milestones ?? [],
        confirmed_at: input.stage === 'won' ? new Date().toISOString() : null,
        revenue_agreed: input.revenueAgreed ?? null,
        revenue_invoiced: input.revenueInvoiced ?? null,
        revenue_collected: input.revenueCollected ?? null,
        notes: input.notes ?? null,
        outcome_event_key: outcomeEventKey,
      },
      { onConflict: 'organization_id,outcome_event_key', ignoreDuplicates: true },
    )
  if (result.error) throw new Error(result.error.message)
}

export async function listOutcomes(store: ScoutStore, organizationId: string): Promise<OutcomeRow[]> {
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_outcomes')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(200)
  return rows<OutcomeRow>(result as never)
}

export function commercialOutcome(row: OutcomeRow | null): CommercialOutcome | null {
  if (!row) return null
  return {
    jobId: row.job_id,
    stage: row.stage,
    agreedRate: row.agreed_rate,
    currency: row.agreed_currency,
    agreedScope: row.agreed_scope,
    revenueAgreed: row.revenue_agreed,
    revenueInvoiced: row.revenue_invoiced,
    revenueCollected: row.revenue_collected,
    confirmedAt: row.confirmed_at,
    notes: row.notes,
  }
}

// ── Job detail bundle ────────────────────────────────────────────────────────

export async function loadJobDetail(
  store: ScoutStore,
  authCtx: AuthContext,
  jobId: string,
  senders: Parameters<typeof matchOrgWide>[0]['profiles'],
): Promise<{
  job: UpworkJob
  freshness: Freshness
  captures: CaptureVersion[]
  matches: OrgMatchReport
  referrals: ReferralRow[]
  conversation: ConversationContext | null
  outcome: CommercialOutcome | null
} | null> {
  const job = await store.getUpworkJob(jobId)
  if (!job || job.organizationId !== authCtx.orgId) return null
  const policy = await loadOrgPolicy(store, authCtx.orgId)
  const [freshness, captures, referrals, conversation, outcome] = await Promise.all([
    freshnessForJob(store, job, policy),
    listCaptures(store, job.id),
    listReferrals(store, authCtx.orgId, job.id),
    getConversation(store, job.id),
    getOutcome(store, job.id),
  ])
  const matches = await matchJobOrgWide(store, job, senders)
  return {
    job,
    freshness,
    captures,
    matches,
    referrals,
    conversation: conversationContext(conversation),
    outcome: commercialOutcome(outcome),
  }
}

// ── Admin metrics ────────────────────────────────────────────────────────────

export interface AdminMetricsFilter {
  from?: string | null
  to?: string | null
  repId?: string | null
  profileId?: string | null
  skill?: string | null
}

/**
 * Administrator metrics over the full canonical population (never a capped
 * display page), optionally narrowed by the owner's filter set. Filtering is
 * in-memory because the store already loads the complete org population.
 */
export async function loadAdminMetrics(store: ScoutStore, organizationId: string, filter: AdminMetricsFilter = {}) {
  const { isArchiveCandidate, followUpDueAt } = await import('@/lib/upwork/lifecycle')
  const policy = await loadOrgPolicy(store, organizationId)
  const [allJobs, allApplications, allReferrals, allDossiers, allOutcomes, ledger] = await Promise.all([
    store.listUpworkJobs({ includeArchived: true, repIds: null }),
    store.listUpworkApplications({ repIds: [], includeArchived: true }),
    listReferrals(store, organizationId),
    listDossiers(store, organizationId),
    listOutcomes(store, organizationId),
    loadConnectsLedger(store, organizationId),
  ])

  const fromMs = filter.from ? Date.parse(filter.from) : null
  const toMs = filter.to ? Date.parse(filter.to) : null
  const inRange = (value: string | null | undefined): boolean => {
    if (!value) return true
    const ms = Date.parse(value)
    if (!Number.isFinite(ms)) return true
    if (fromMs != null && ms < fromMs) return false
    if (toMs != null && ms > toMs + 86_399_999) return false
    return true
  }
  const jobs = allJobs.filter((job) => {
    if (filter.repId && job.ownerRepId !== filter.repId) return false
    if (filter.skill && !(job.requiredSkills ?? []).some((skill) => skill.toLowerCase() === filter.skill!.toLowerCase())) return false
    return inRange(job.createdAt)
  })
  const jobIds = new Set(jobs.map((job) => job.id))
  const applications = allApplications.filter((application) => {
    if (!jobIds.has(application.jobId)) return false
    if (filter.repId && application.repId !== filter.repId) return false
    if (filter.profileId && application.personProfileId !== filter.profileId) return false
    return inRange(application.submittedAt)
  })
  const referrals = allReferrals.filter((referral) => jobIds.has(referral.job_id))
  const dossiers = allDossiers.filter((dossier) => !filter.profileId || dossier.profile_id === filter.profileId)
  const outcomes = allOutcomes.filter((outcome) => jobIds.has(outcome.job_id))
  const connects = summarizeConnects(applications as unknown as ConnectsApplication[], ledger)
  const now = new Date().toISOString()
  const DAY = 86_400_000

  const pipeline: Record<string, number> = {}
  for (const job of jobs) pipeline[job.status] = (pipeline[job.status] ?? 0) + 1
  const appByJob = new Map(applications.map((a) => [a.jobId, a]))

  const missedResponses = applications
    .filter((a) => !a.firstReplyAt && a.submittedAt && Date.now() - Date.parse(a.submittedAt) > 7 * DAY)
    .map((a) => {
      const job = jobs.find((j) => j.id === a.jobId)
      return { jobId: a.jobId, title: job?.title ?? 'Unknown', submittedAt: a.submittedAt, connects: a.connectsSpent ?? 0 }
    })

  const missedTiming = jobs
    .filter((job) => {
      if (appByJob.has(job.id) || job.status === 'ARCHIVED') return false
      const score = job.canonicalScore ?? (job.score != null ? job.score * 10 : 0)
      if (score < 70) return false
      return freshnessOf(job.postedAt, job.createdAt, new Date(), policy).state === 'stale'
    })
    .map((job) => ({ jobId: job.id, title: job.title, canonicalScore: job.canonicalScore ?? job.score ?? null, createdAt: job.createdAt }))

  const repPerformance = applications.reduce<Record<string, { repId: string | null; submissions: number; replies: number; interviews: number; contracts: number; connects: number }>>((acc, app) => {
    const key = app.repId ?? 'unassigned'
    const row = acc[key] ?? { repId: app.repId, submissions: 0, replies: 0, interviews: 0, contracts: 0, connects: 0 }
    row.submissions += 1
    if (app.firstReplyAt) row.replies += 1
    if (app.interviewAt) row.interviews += 1
    if (app.wonAt) row.contracts += 1
    row.connects += app.connectsSpent ?? 0
    acc[key] = row
    return acc
  }, {})

  const profilePerformance = applications.reduce<Record<string, { profileId: string | null; submissions: number; replies: number; interviews: number; contracts: number; connects: number; fitTotal: number; fitCount: number }>>((acc, app) => {
    const key = app.personProfileId ?? 'unassigned'
    const row = acc[key] ?? { profileId: app.personProfileId, submissions: 0, replies: 0, interviews: 0, contracts: 0, connects: 0, fitTotal: 0, fitCount: 0 }
    row.submissions += 1
    if (app.firstReplyAt) row.replies += 1
    if (app.interviewAt) row.interviews += 1
    if (app.wonAt) row.contracts += 1
    row.connects += app.connectsSpent ?? 0
    if (app.fitScore != null) { row.fitTotal += app.fitScore; row.fitCount += 1 }
    acc[key] = row
    return acc
  }, {})

  const qualityIssues = applications.flatMap((app) =>
    (Array.isArray(app.risks) ? (app.risks as string[]) : []).slice(0, 2).map((risk) => ({ jobId: app.jobId, risk })),
  )

  return {
    policy,
    pipeline,
    counts: {
      captured: jobs.length,
      relevant: jobs.filter((j) => isRelevantJob(j)).length,
      referred: referrals.length,
      submissions: applications.length,
      replies: applications.filter((a) => a.firstReplyAt).length,
      interviews: applications.filter((a) => a.interviewAt).length,
      contracts: applications.filter((a) => a.wonAt).length,
      missedResponses: missedResponses.length,
      missedTiming: missedTiming.length,
      optimizationTasks: dossiers.reduce((sum, d) => sum + d.missing.length, 0),
    },
    connects,
    revenue: {
      agreed: outcomes.reduce((sum, o) => sum + (o.revenue_agreed ?? 0), 0),
      invoiced: outcomes.reduce((sum, o) => sum + (o.revenue_invoiced ?? 0), 0),
      collected: outcomes.reduce((sum, o) => sum + (o.revenue_collected ?? 0), 0),
    },
    missedResponses: missedResponses.slice(0, 20),
    missedTiming: missedTiming.slice(0, 20),
    repPerformance: Object.values(repPerformance).sort((a, b) => b.submissions - a.submissions),
    profilePerformance: Object.values(profilePerformance).sort((a, b) => b.submissions - a.submissions),
    qualityIssues: qualityIssues.slice(0, 20),
    profileOptimization: dossiers.map((d) => ({ profileId: d.profile_id, version: d.version, missing: d.missing, reviewStatus: d.review_status })),
    followUpsDue: applications.filter((a) => {
      const due = followUpDueAt(a.submittedAt, [], a.firstReplyAt)
      return due && due <= now && !a.firstReplyAt
    }).length,
    archiveCandidates: applications.filter((a) => isArchiveCandidate(a.submittedAt, [], a.firstReplyAt, now)).length,
  }
}

// ── Action queue ─────────────────────────────────────────────────────────────

export async function buildRepQueue(
  store: ScoutStore,
  authCtx: AuthContext,
  senders: Parameters<typeof matchOrgWide>[0]['profiles'],
): Promise<RepAction[]> {
  const isAdmin = Boolean(authCtx.isAdmin || authCtx.isOwner)
  const policy = await loadOrgPolicy(store, authCtx.orgId)
  const [jobs, applications, referrals] = await Promise.all([
    store.listUpworkJobs({ includeArchived: true, repIds: isAdmin ? null : undefined }),
    store.listUpworkApplications({ repIds: isAdmin ? [] : [authCtx.repId], includeArchived: false }),
    listReferrals(store, authCtx.orgId),
  ])

  const matchesByJob: Record<string, OrgMatchReport> = {}
  for (const job of jobs.slice(0, 40)) {
    try {
      matchesByJob[job.id] = await matchJobOrgWide(store, job, senders)
    } catch {
      matchesByJob[job.id] = { jobId: job.id, candidates: [], bestProfileId: null, bestReason: null, comparisonReady: false, generatedAt: new Date().toISOString() }
    }
  }

  const dossiers = await listDossiers(store, authCtx.orgId)
  const profiles = senders.map((sender) => {
    const dossier = dossiers.find((d) => d.profile_id === sender.id)
    return {
      profileId: sender.id,
      name: sender.name ?? sender.id,
      missing: dossier?.missing ?? ['No profile dossier yet'],
      titleSuggestion: null as string | null,
    }
  })

  const input: ActionQueueInput = {
    repId: authCtx.repId,
    isAdmin,
    jobs: jobs.map((job) => ({
      id: job.id,
      title: job.title,
      status: job.status,
      ownerRepId: job.ownerRepId,
      createdAt: job.createdAt,
      postedAt: job.postedAt ?? null,
      freshness: freshnessOf(job.postedAt, job.createdAt, new Date(), policy),
      canonicalScore: job.canonicalScore ?? (job.score != null ? Math.round(job.score * 10) : null),
      connectsCost: job.connectsCost,
      requiredSkills: job.requiredSkills,
    })),
    applications: applications.map((application) => ({
      jobId: application.jobId,
      repId: application.repId,
      profileId: application.personProfileId,
      submittedAt: application.submittedAt,
      firstReplyAt: application.firstReplyAt,
      latestReplyAt: application.latestReplyAt,
      interviewAt: application.interviewAt,
      wonAt: application.wonAt,
      lostAt: application.lostAt,
      connectsSpent: application.connectsSpent,
    })),
    referrals: referrals.map((referral) => ({
      id: referral.id,
      jobId: referral.job_id,
      toRepId: referral.to_rep_id,
      status: referral.status,
      priority: referral.priority,
      reviewDeadline: referral.review_deadline,
      reason: referral.reason,
    })),
    profiles,
    matchesByJob,
    draftReadyJobIds: jobs.filter((job) => job.status === 'DRAFT_READY').map((job) => job.id),
  }
  return buildActionQueue(input)
}
