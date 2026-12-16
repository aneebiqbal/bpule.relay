/**
 * Upwork → canonical contract attribution.
 *
 * `client_contracts` is the financial authority. A confirmed Upwork outcome
 * contributes exactly one attributable contract row, keyed by
 * `(organization_id, upwork_job_id)`, so the reconciliation is idempotent and
 * can never double count. Offers and negotiations stay in the Upwork OS and
 * create no contract; an agreed value is never treated as invoiced or collected
 * money.
 *
 * This module is deliberately free of UI and transport: the planner is pure over
 * fetched rows, and the writer is a thin org-scoped upsert.
 */
import type { DbClient } from '@/lib/db/types'

export const UPWORK_ACQUISITION_SOURCE = 'upwork'
export const ATTRIBUTION_TABLE = 'client_contracts'

export interface UpworkAttributionRows {
  outcomes: Array<Record<string, unknown>>
  jobs: Array<Record<string, unknown>>
  submissions: Array<Record<string, unknown>>
  contracts: Array<Record<string, unknown>>
}

export interface UpworkContractProposal {
  organizationId: string
  jobId: string
  outcomeId: string | null
  action: 'insert' | 'update' | 'none'
  confidence: 'high' | 'medium'
  reasons: string[]
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
}

export interface UpworkAttributionPlan {
  proposals: UpworkContractProposal[]
  summary: {
    wonOutcomes: number
    inserts: number
    updates: number
    unchanged: number
    skipped: number
    agreedTotal: number
    invoicedTotal: number
    collectedTotal: number
  }
}

const text = (value: unknown): string | null => {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  const trimmed = String(value).trim()
  return trimmed.length > 0 ? trimmed : null
}

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null
}

/** Never reduce recorded money: an attribute update may only raise these. */
function raiseAmount(current: unknown, next: unknown): number | null {
  const currentAmount = num(current)
  const nextAmount = num(next)
  if (nextAmount === null) return currentAmount
  if (currentAmount === null) return nextAmount
  return Math.max(currentAmount, nextAmount)
}

function provenance(outcome: Record<string, unknown>, job: Record<string, unknown>): string {
  return JSON.stringify({
    source: 'upwork_os_outcomes',
    outcomeId: text(outcome.id),
    stage: text(outcome.stage),
    confirmedAt: text(outcome.confirmed_at),
    jobId: text(job.id),
    reconciledFrom: 'upwork-contract-attribution',
  })
}

/**
 * Build the canonical row for one confirmed outcome. Pure: the caller supplies
 * the existing attributed row (or null) and receives the exact after-image.
 */
export function buildUpworkContractRow(
  organizationId: string,
  outcome: Record<string, unknown>,
  job: Record<string, unknown>,
  submission: Record<string, unknown> | null,
  existing: Record<string, unknown> | null,
): { after: Record<string, unknown>; changed: boolean; confidence: 'high' | 'medium'; reasons: string[] } {
  const reasons: string[] = []
  const agreed = num(outcome.revenue_agreed)
  if (agreed === null) reasons.push('outcome has no agreed revenue; nothing to attribute')
  const jobTitle = text(job.title)
  const profileId = text(submission?.profile_id) ?? null
  if (!jobTitle) reasons.push('job has no title; contract title falls back to the job id')
  if (!profileId) reasons.push('no submission profile links a profile; attribution is rep-level only')

  const currency = text(outcome.agreed_currency) ?? 'USD'
  const base: Record<string, unknown> = existing ?? {
    organization_id: organizationId,
    upwork_job_id: text(job.id),
    upwork_outcome_id: text(outcome.id) ?? null,
    acquisition_source: UPWORK_ACQUISITION_SOURCE,
    status: 'won',
    source_kind: 'import',
    created_at: new Date().toISOString(),
  }

  const after: Record<string, unknown> = {
    ...base,
    upwork_outcome_id: text(outcome.id) ?? null,
    budget_earned: agreed ?? num(base.budget_earned),
    budget_currency: currency,
    project_title: jobTitle ?? `${text(job.id) ?? 'Upwork'} engagement`,
    client_name: text(outcome.agreed_scope) ?? text(base.client_name) ?? text(jobTitle) ?? null,
    profile_id: profileId ?? base.profile_id ?? null,
    owner_rep_id: text(job.owner_rep_id) ?? text(submission?.recorded_by) ?? base.owner_rep_id ?? null,
    evidence_note: provenance(outcome, job),
    updated_at: new Date().toISOString(),
  }

  // Invoiced and collected are explicit money events. Only raise them, and only
  // when the Upwork outcome actually carries a value.
  const invoiced = raiseAmount(base.invoiced_amount, outcome.revenue_invoiced)
  const collected = raiseAmount(base.collected_amount, outcome.revenue_collected)
  after.invoiced_amount = invoiced
  after.collected_amount = collected
  if (invoiced !== null) {
    after.invoiced_currency = text(base.invoiced_currency) ?? currency
    if (!text(base.invoiced_at)) after.invoiced_at = text(outcome.confirmed_at) ?? after.updated_at
    if (num(base.invoiced_amount) !== invoiced) reasons.push('raised invoiced amount from the confirmed outcome')
  }
  if (collected !== null) {
    after.collected_currency = text(base.collected_currency) ?? currency
    if (!text(base.collected_at)) after.collected_at = text(outcome.confirmed_at) ?? after.updated_at
    if (num(base.collected_amount) !== collected) reasons.push('raised collected amount from the confirmed outcome')
  }

  const sameValue = (a: unknown, b: unknown): boolean => {
    const left = num(a)
    const right = num(b)
    if (left !== null && right !== null) return left === right
    return String(a ?? '') === String(b ?? '')
  }

  const changed =
    existing === null ||
    ['budget_earned', 'budget_currency', 'project_title', 'client_name', 'profile_id', 'owner_rep_id', 'upwork_outcome_id']
      .some((key) => !sameValue(after[key], existing[key])) ||
    !sameValue(invoiced, existing.invoiced_amount) ||
    !sameValue(collected, existing.collected_amount)

  const confidence: 'high' | 'medium' = profileId && jobTitle ? 'high' : 'medium'
  return { after, changed, confidence, reasons }
}

/** Plan the reconciliation without writing. Rows may come from Supabase or SQL. */
export function planUpworkContractReconciliation(
  organizationId: string,
  rows: UpworkAttributionRows,
): UpworkAttributionPlan {
  const jobsById = new Map(rows.jobs.map((job) => [String(job.id), job]))
  const submissionByJob = new Map<string, Record<string, unknown>>()
  for (const submission of rows.submissions) {
    const jobId = text(submission.job_id)
    if (!jobId) continue
    const previous = submissionByJob.get(jobId)
    if (!previous || String(submission.submitted_at ?? '') >= String(previous.submitted_at ?? '')) {
      submissionByJob.set(jobId, submission)
    }
  }
  const contractByJob = new Map<string, Record<string, unknown>>()
  for (const contract of rows.contracts) {
    const jobId = text(contract.upwork_job_id)
    if (jobId) contractByJob.set(jobId, contract)
  }

  const proposals: UpworkContractProposal[] = []
  let inserts = 0
  let updates = 0
  let unchanged = 0
  let skipped = 0
  let agreedTotal = 0
  let invoicedTotal = 0
  let collectedTotal = 0

  for (const outcome of rows.outcomes) {
    if (text(outcome.stage) !== 'won') continue
    const jobId = text(outcome.job_id)
    if (!jobId) {
      skipped += 1
      proposals.push({
        organizationId, jobId: '', outcomeId: text(outcome.id) ?? null, action: 'none',
        confidence: 'medium', reasons: ['outcome has no job id'], before: null, after: null,
      })
      continue
    }
    const job = jobsById.get(jobId)
    if (!job) {
      skipped += 1
      proposals.push({
        organizationId, jobId, outcomeId: text(outcome.id) ?? null, action: 'none',
        confidence: 'medium', reasons: ['job not found in the attribution scope'], before: null, after: null,
      })
      continue
    }
    const existing = contractByJob.get(jobId) ?? null
    const { after, changed, confidence, reasons } = buildUpworkContractRow(
      organizationId, outcome, job, submissionByJob.get(jobId) ?? null, existing,
    )
    const action = existing === null ? 'insert' : changed ? 'update' : 'none'
    if (action === 'insert') inserts += 1
    else if (action === 'update') updates += 1
    else unchanged += 1
    agreedTotal += num(after.budget_earned) ?? 0
    invoicedTotal += num(after.invoiced_amount) ?? 0
    collectedTotal += num(after.collected_amount) ?? 0
    proposals.push({
      organizationId, jobId, outcomeId: text(outcome.id) ?? null, action, confidence, reasons,
      before: existing, after,
    })
  }

  return {
    proposals,
    summary: {
      wonOutcomes: proposals.filter((p) => p.jobId).length,
      inserts, updates, unchanged, skipped,
      agreedTotal: Math.round(agreedTotal * 100) / 100,
      invoicedTotal: Math.round(invoicedTotal * 100) / 100,
      collectedTotal: Math.round(collectedTotal * 100) / 100,
    },
  }
}

/** Fetch the rows the planner needs, scoped to one organization. */
export async function loadUpworkAttributionRows(
  client: DbClient,
  organizationId: string,
): Promise<UpworkAttributionRows> {
  const [outcomes, submissions, contracts] = await Promise.all([
    client.from('upwork_os_outcomes').select('*').eq('organization_id', organizationId).eq('stage', 'won').limit(1000),
    client.from('upwork_os_submission_profiles').select('*').eq('organization_id', organizationId).limit(2000),
    client.from(ATTRIBUTION_TABLE).select('*').eq('organization_id', organizationId).not('upwork_job_id', 'is', null).limit(2000),
  ])
  if (outcomes.error) throw outcomes.error
  if (submissions.error) throw submissions.error
  if (contracts.error) throw contracts.error

  const jobIds = [...new Set((outcomes.data ?? []).map((row) => text(row.job_id)).filter(Boolean))] as string[]
  const jobs = jobIds.length === 0
    ? { data: [] as Array<Record<string, unknown>>, error: null }
    : await client.from('upwork_jobs').select('id,title,owner_rep_id').in('id', jobIds.slice(0, 500))
  if (jobs.error) throw jobs.error

  return {
    outcomes: (outcomes.data ?? []) as Array<Record<string, unknown>>,
    jobs: (jobs.data ?? []) as Array<Record<string, unknown>>,
    submissions: (submissions.data ?? []) as Array<Record<string, unknown>>,
    contracts: (contracts.data ?? []) as Array<Record<string, unknown>>,
  }
}

/** Apply a plan through the canonical table. Idempotent by the unique key. */
export async function applyUpworkContractProposals(
  client: DbClient,
  proposals: UpworkContractProposal[],
): Promise<{ inserted: number; updated: number }> {
  let inserted = 0
  let updated = 0
  for (const proposal of proposals) {
    if (proposal.action === 'insert' && proposal.after) {
      const { error } = await client.from(ATTRIBUTION_TABLE).insert(proposal.after)
      if (error) throw error
      inserted += 1
    } else if (proposal.action === 'update' && proposal.after && proposal.before) {
      const { error } = await client
        .from(ATTRIBUTION_TABLE)
        .update(proposal.after)
        .eq('id', proposal.before.id)
        .eq('organization_id', proposal.organizationId)
      if (error) throw error
      updated += 1
    }
  }
  return { inserted, updated }
}
