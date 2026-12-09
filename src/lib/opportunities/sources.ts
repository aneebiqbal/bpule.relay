/**
 * Opportunity discovery sources — the bridge between `job_sources` adapters and
 * dossiers.
 *
 * Pure builders live here so the intent classification, dedupe key and dossier
 * input are testable without a database; the SQL helpers are thin reads over
 * the existing job-discovery tables.
 */
import type { DbClient } from '@/lib/db/types'
import type { UpworkJob } from '@/lib/domain/types'
import { adapterFor } from '@/lib/job-discovery/adapters'
import type { DiscoveryJob, SourceAdapter } from '@/lib/job-discovery/types'
import {
  buildDedupeKey,
  signalsFromText,
  dedupeSignals,
  type AssembleDossierInput,
  type DossierSource,
  type DossierSignal,
} from './dossier'
import { classifySignalIntent, type IntentLabel } from './intent'

export interface OpportunitySourceRef {
  id: string
  name: string
  kind: string
}

/** Adapters that need no credential. ATS boards are keyless too, but only once configured with a slug. */
export const KEYLESS_ADAPTERS: ReadonlySet<string> = new Set([
  'remoteok',
  'remotive',
  'arbeitnow',
  'rss',
])

export function isKeylessAdapter(adapterId: string): boolean {
  return KEYLESS_ADAPTERS.has(adapterId)
}

export function resolveSourceAdapter(source: OpportunitySourceRef & { config?: Record<string, unknown> | null }): SourceAdapter {
  const config = source.config ?? {}
  const adapterId = String(config.adapter ?? source.id)
  const adapter = adapterFor(adapterId)
  if (!adapter) throw new Error(`No adapter registered for ${adapterId}`)
  return adapter
}

export function opportunitySignalKey(sourceId: string, job: Pick<DiscoveryJob, 'sourceJobId'>): string {
  return `job:${sourceId}:${job.sourceJobId}`
}

/**
 * Identity key for one observation. A real company domain collapses the same
 * account across sources; otherwise the source ref separates postings.
 */
export function opportunityDedupeKey(
  company: string | null | undefined,
  signalKey: string,
  companyDomain?: string | null,
): string {
  return buildDedupeKey(company, signalKey, companyDomain)
}

/** The only board kind whose link is the company's own site. */
export function companyDomainForJob(
  source: OpportunitySourceRef,
  job: Pick<DiscoveryJob, 'applyUrl' | 'sourceUrl'>,
): string | null {
  if (source.kind !== 'rss') return null
  return hostOf(job.applyUrl) ?? hostOf(job.sourceUrl)
}

function hostOf(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

const INTENT_SIGNAL: Record<IntentLabel, Omit<DossierSignal, 'evidence'>> = {
  purchasing_intent: { topic: 'intent_purchase', polarity: 'positive', strength: 'strong' },
  hiring: { topic: 'intent_hiring', polarity: 'positive', strength: 'moderate' },
  strategic_hypothesis: { topic: 'intent_strategic', polarity: 'neutral', strength: 'weak' },
  partner_channel: { topic: 'intent_partner', polarity: 'positive', strength: 'moderate' },
}

/**
 * Build the deterministic dossier input for one parsed source row. No I/O: the
 * same job + source + clock always assembles to the same dedupe key, signals
 * and evidence.
 */
export function opportunityInputFromJob(
  job: DiscoveryJob,
  source: OpportunitySourceRef,
  now: Date = new Date(),
): AssembleDossierInput & { source: DossierSource } {
  const signalKey = opportunitySignalKey(source.id, job)
  const intent = classifySignalIntent({
    title: job.title,
    body: job.description ?? job.excerpt,
    company: job.company,
    sourceKind: source.kind,
  })

  const text = `${job.title}\n${job.excerpt ?? job.description}`
  const signals = signalsFromText(text)
  const intentBase = INTENT_SIGNAL[intent.classification]
  signals.push({ ...intentBase, evidence: `${intent.classification} (${intent.score})` })
  if (intent.classification === 'purchasing_intent') {
    signals.push({
      topic: 'buyer_request',
      polarity: 'positive',
      strength: 'strong',
      evidence: intent.reasons[0] ?? 'purchasing intent detected',
    })
  }

  const observedAt = job.postedAt && !Number.isNaN(Date.parse(job.postedAt))
    ? job.postedAt
    : now.toISOString()
  const excerpt = job.excerpt || job.description.slice(0, 400)
  const companyDomain = companyDomainForJob(source, job)

  return {
    company: job.company ?? 'Unknown company',
    title: job.title,
    domain: hostOf(job.sourceUrl) ?? hostOf(job.applyUrl),
    companyDomain,
    // Full description: keyword noise in a job ad is only distinguishable from
    // real demand with the employment context intact.
    text: job.description ?? job.excerpt,
    intent: intent.classification,
    intentReasons: intent.reasons,
    employmentSignal: intent.employmentSignal,
    context: {
      discovery: {
        sourceId: source.id,
        sourceName: source.name,
        sourceKind: source.kind,
        sourceJobId: job.sourceJobId,
        url: job.applyUrl ?? job.sourceUrl ?? null,
        location: job.locationRaw ?? null,
        postedAt: job.postedAt ?? null,
        companyDomain,
        intent: {
          classification: intent.classification,
          score: intent.score,
          purchaseScore: intent.purchaseScore,
          hiringScore: intent.hiringScore,
          strategicScore: intent.strategicScore,
          partnerScore: intent.partnerScore,
          employmentSignal: intent.employmentSignal,
          reasons: intent.reasons,
        },
      },
    },
    signals: dedupeSignals(signals),
    evidence: [
      {
        text: excerpt,
        source: source.id,
        observedAt,
        topic: 'intent',
        polarity: intentBase.polarity,
      },
      {
        text: job.title,
        source: source.id,
        observedAt,
        topic: 'signal',
        polarity: 'neutral',
      },
    ],
    decisionMakers: [],
    risks: [],
    serviceFit: {
      score: null,
      level: null,
      reasons: [intent.reasons[0] ?? intent.classification].filter(Boolean),
      capabilities: (job.skills ?? []).slice(0, 12),
    },
    value: { amount: null, currency: null, basis: 'UNKNOWN', note: null },
    source: 'discovery',
    sourceRef: `${source.id}:${job.sourceJobId}`,
    signalKey,
  }
}

export interface SourceHealthRow extends OpportunitySourceRef {
  base_url: string | null
  enabled: boolean
  interval_secs: number
  cursor: string | null
  last_run_at: string | null
  last_ok_at: string | null
  last_error: string | null
  consecutive_failures: number
  last_status: 'running' | 'ok' | 'partial' | 'failed' | null
  last_started_at: string | null
  jobs_found: number | null
  /** Real dossier count and conversions for this source; never fabricated. */
  dossiers: number | null
  conversions: number | null
  /** conversions / dossiers, rounded; null when the source has no dossiers. */
  conversion_rate: number | null
  adapter_id: string
  keyless: boolean
}

/**
 * Real stored dossier→lead conversion across every source, rounded to 4 dp.
 * Null when no dossier exists yet: an absent yield is never presented as zero.
 */
export function qualifiedYieldFromHealth(health: readonly SourceHealthRow[]): number | null {
  let dossiers = 0
  let conversions = 0
  for (const row of health) {
    dossiers += row.dossiers ?? 0
    conversions += row.conversions ?? 0
  }
  if (dossiers === 0) return null
  return Math.round((conversions / dossiers) * 10_000) / 10_000
}

/**
 * Every source plus its latest run outcome and real yield. When `orgId` is
 * given, yield is scoped to that organization's dossiers.
 */
export async function loadSourceHealth(db: DbClient, orgId?: string | null): Promise<SourceHealthRow[]> {
  const result = await db.raw!<Record<string, unknown>[]>(
    `select s.id, s.name, s.kind, s.base_url, s.config, s.enabled, s.interval_secs, s.cursor,
            s.last_run_at, s.last_ok_at, s.last_error, s.consecutive_failures,
            r.status as last_status, r.started_at as last_started_at, r.jobs_found,
            y.dossiers, y.conversions
     from job_sources s
     left join lateral (
       select status, started_at, jobs_found
       from ingestion_runs
       where source_id = s.id
       order by started_at desc
       limit 1
     ) r on true
     left join lateral (
       select count(*)::int as dossiers,
              count(converted_lead_id)::int as conversions
       from opportunity_dossiers d
       where (d.context->'discovery'->>'sourceId') = s.id
         and (?::uuid is null or d.organization_id = ?::uuid)
     ) y on true
     order by s.id`,
    [orgId ?? null, orgId ?? null],
  )
  if (result.error) throw new Error(result.error.message)
  return (result.data ?? []).map((row) => {
    const config = (row.config && typeof row.config === 'object' ? row.config : {}) as Record<string, unknown>
    const adapterId = String(config.adapter ?? row.id)
    return {
      id: String(row.id),
      name: String(row.name ?? row.id),
      kind: String(row.kind ?? 'feed'),
      base_url: (row.base_url as string) ?? null,
      enabled: Boolean(row.enabled),
      interval_secs: Number(row.interval_secs ?? 3600),
      cursor: (row.cursor as string) ?? null,
      last_run_at: (row.last_run_at as string) ?? null,
      last_ok_at: (row.last_ok_at as string) ?? null,
      last_error: (row.last_error as string) ?? null,
      consecutive_failures: Number(row.consecutive_failures ?? 0),
      last_status: (row.last_status as SourceHealthRow['last_status']) ?? null,
      last_started_at: (row.last_started_at as string) ?? null,
      jobs_found: row.jobs_found == null ? null : Number(row.jobs_found),
      dossiers: row.dossiers == null ? null : Number(row.dossiers),
      conversions: row.conversions == null ? null : Number(row.conversions),
      conversion_rate:
        row.dossiers == null || Number(row.dossiers) === 0
          ? null
          : Math.round((Number(row.conversions ?? 0) / Number(row.dossiers)) * 10_000) / 10_000,
      adapter_id: adapterId,
      keyless: isKeylessAdapter(adapterId),
    }
  })
}

function num(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number(value) : value
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function arr(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item)) : []
}

function mapUpworkRow(row: Record<string, unknown>): UpworkJob {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    ownerRepId: str(row.owner_rep_id),
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    budgetMin: num(row.budget_min),
    budgetMax: num(row.budget_max),
    hourlyRateMin: num(row.hourly_rate_min),
    hourlyRateMax: num(row.hourly_rate_max),
    proposalCount: num(row.proposal_count),
    connectsCost: num(row.connects_cost) ?? 0,
    requiredSkills: arr(row.required_skills),
    urgencySignal: str(row.urgency_signal),
    score: num(row.canonical_score ?? row.score),
    verdict: (row.verdict as UpworkJob['verdict']) ?? null,
    canonicalScore: num(row.canonical_score),
    scoreVersion: str(row.score_version),
    scoreBreakdown: row.score_breakdown ?? null,
    jobFacts: row.job_facts ?? null,
    profileMatch: row.profile_match ?? null,
    status: (row.status as UpworkJob['status']) ?? 'SAVED',
    extractedFields: (row.extracted_fields as Record<string, unknown>) ?? null,
    rawInput: str(row.raw_input),
    tags: arr(row.tags),
    screeningQuestions: arr(row.screening_questions),
    applicationRequirements: arr(row.application_requirements),
    engagementType: str(row.engagement_type),
    weeklyHours: str(row.weekly_hours),
    duration: str(row.duration),
    experienceLevel: str(row.experience_level),
    createdAt: String(row.created_at),
    postedAt: str(row.posted_at),
    clientName: str(row.client_name),
    revenueIdentityId: str(row.revenue_identity_id),
    senderProfileId: str(row.sender_profile_id),
    archivedAt: str(row.archived_at),
  }
}

/**
 * Bounded feed of qualified Upwork jobs for the discover route. Deliberately
 * conservative: only human/score-approved verdicts, never archived, capped per
 * call. Used to expose dossier creation behind the route instead of wiring it
 * into the high-frequency save path.
 */
export async function loadQualifiedUpworkJobs(
  db: DbClient,
  orgId: string,
  limit = 25,
): Promise<UpworkJob[]> {
  const capped = Math.max(1, Math.min(limit, 100))
  const result = await db.raw!<Record<string, unknown>[]>(
    `select * from upwork_jobs
     where organization_id = ?
       and archived_at is null
       and verdict in ('apply', 'apply_if_connects')
     order by canonical_score desc nulls last, created_at desc
     limit ?`,
    [orgId, capped],
  )
  if (result.error) throw new Error(result.error.message)
  return (result.data ?? []).map(mapUpworkRow)
}
