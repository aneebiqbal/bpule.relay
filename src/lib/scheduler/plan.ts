/**
 * Scheduler planning — pure.
 *
 * Given an organization's policy and the current instant, decide which
 * operational jobs should exist for this business date. The result is
 * deterministic, so planning the same day twice produces the same keys and the
 * outbox's unique constraint makes the second run a no-op.
 *
 * The stage is the only time bucket. Six jobs per organization per day, not one
 * per rep and not one per hour.
 */
import {
  isOrgWorkingDay,
  orgParts,
  previousOperatingDay,
  workdayProgress,
  type OperatingPolicy,
  type WarningThresholds,
} from '@/lib/org-clock'
import type { DbClient } from '@/lib/db/types'

export type OperationalJobKind =
  | 'OPEN_DAY'
  | 'EVALUATE_REP_DAY'
  | 'EMIT_WARNING'
  | 'EMIT_ESCALATION'
  | 'CLOSE_MISSED_DAY'
  | 'PREPARE_CARRYOVER'
  | 'EVALUATE_FOLLOWUP'
  | 'ENQUEUE_EMAIL'
  | 'SYNC_MAILBOX'
  | 'SEND_EMAIL'
  | 'SEND_FOLLOWUP'
  | 'PROCESS_INBOUND_EMAIL'
  | 'RETRY_EMAIL'
  | 'DISCOVER_PROSPECTS'
  | 'CONTENT_RESEARCH'
  | 'EXECUTIVE_BRIEF'
  | 'BRAIN_DIGEST'
  | 'DAILY_GROWTH_CYCLE'
  | 'EXECUTE_RECOVERY'

export type DayStage = 'early' | 'midday' | 'at_risk' | 'final' | 'end'

export interface PlannedJob {
  organizationId: string
  businessDate: string
  repId: string | null
  jobKind: OperationalJobKind
  timeBucket: string
  dedupeKey: string
  payload: Record<string, unknown>
}

/** Deterministic identity of a job. */
export function dedupeKeyFor(businessDate: string, jobKind: OperationalJobKind, timeBucket: string): string {
  return `${businessDate}:${jobKind}:${timeBucket}`
}

export function dayStage(progress: number, thresholds: WarningThresholds): DayStage {
  const pct = Math.min(1, Math.max(0, progress)) * 100
  if (progress >= 1) return 'end'
  if (pct >= thresholds.finalStartPct) return 'final'
  if (pct >= thresholds.criticalStartPct) return 'at_risk'
  if (pct >= thresholds.riskStartPct) return 'midday'
  return 'early'
}

export function planOperationalJobs(input: {
  policy: OperatingPolicy
  businessDate: string
  now: Date
}): PlannedJob[] {
  const { policy, businessDate, now } = input
  if (!isOrgWorkingDay(policy, businessDate)) return []

  const progress = workdayProgress(now, policy, businessDate)
  const stage = dayStage(progress, policy.warningThresholds)

  const job = (jobKind: OperationalJobKind, timeBucket: string, date = businessDate): PlannedJob => ({
    organizationId: policy.organizationId,
    businessDate: date,
    repId: null,
    jobKind,
    timeBucket,
    dedupeKey: dedupeKeyFor(date, jobKind, timeBucket),
    payload: { stage, progress: Number(progress.toFixed(4)) },
  })

  const jobs: PlannedJob[] = [
    job('OPEN_DAY', 'day'),
    job('EVALUATE_REP_DAY', stage),
    job('EMIT_WARNING', stage),
  ]

  // Escalation is planned from midday onward. The handler sends only for reps
  // whose derived state is CRITICAL, so planning it early is a cheap no-op —
  // and it means a rep who falls behind before 15:00 is still escalated.
  if (stage !== 'early') {
    jobs.push(job('EMIT_ESCALATION', 'critical'))
    jobs.push(job('EVALUATE_FOLLOWUP', 'midday'))
  }

  if (stage === 'end') {
    jobs.push(job('CLOSE_MISSED_DAY', 'end'))
    jobs.push(job('PREPARE_CARRYOVER', 'end'))
  }

  // Mailbox sync and retry run every cycle. Both are cursor-bounded and cheap:
  // sync advances the history cursor only after a page is persisted, and retry
  // only touches attempts already marked FAILED after the provider accepted.
  jobs.push(job('SYNC_MAILBOX', 'sync'))
  jobs.push(job('RETRY_EMAIL', 'retry'))

  // Deterministic learning surfaces: one brief and one digest per business day.
  jobs.push(job('EXECUTIVE_BRIEF', 'day'))
  jobs.push(job('BRAIN_DIGEST', 'day'))

  // One recovery-execution pass per business day. It creates the assigned task
  // for every actionable signal that does not have one yet; the stable
  // `recovery:<lead>:<signal>:<action>` key makes a replay write nothing.
  jobs.push(job('EXECUTE_RECOVERY', 'day'))

  // V10.1: one orchestrated cycle per business day. It runs its eight steps in
  // order internally; planning it here keeps the existing outbox as the only
  // scheduler and the dedupe key makes a replay a no-op.
  jobs.push(job('DAILY_GROWTH_CYCLE', 'day'))

  // Recovery: if the worker was down through the end of the previous operating
  // day, its close job was never planned. In the first two hours of a new day,
  // plan it for the previous day so the shortfall is still recorded.
  const minutesIntoDay = orgParts(now, policy.timezone).minutesOfDay
  if (minutesIntoDay < 120) {
    const previous = previousOperatingDay(policy, businessDate)
    if (isOrgWorkingDay(policy, previous)) {
      jobs.push(job('CLOSE_MISSED_DAY', 'end', previous))
      jobs.push(job('PREPARE_CARRYOVER', 'end', previous))
    }
  }

  return jobs
}

/**
 * Provider discovery is an external, calendar-day job: it runs regardless of
 * whether Relay considers the org's day a working day.
 *
 * One job per enabled saved search, each carrying its own cursor, so a replay
 * resumes exactly where the last run stopped.
 */
export async function planDiscoveryJobs(
  client: DbClient,
  organizationId: string,
  businessDate: string,
): Promise<PlannedJob[]> {
  const { data, error } = await client
    .from('provider_saved_searches')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('enabled', true)
    .limit(200)
  if (error || !data) return []
  return (data as Array<{ id: string }>).map((row) => ({
    organizationId,
    businessDate,
    repId: null,
    jobKind: 'DISCOVER_PROSPECTS' as const,
    timeBucket: row.id,
    dedupeKey: `${businessDate}:DISCOVER_PROSPECTS:${row.id}`,
    payload: { searchId: row.id },
  }))
}

export function recoveredRepIds(
  escalated: Iterable<string>,
  alreadyRecovered: Iterable<string>,
  stillCritical: Iterable<string>,
): string[] {
  const recovered = new Set(alreadyRecovered)
  const critical = new Set(stillCritical)
  const out: string[] = []
  for (const repId of escalated) {
    if (critical.has(repId)) continue
    if (recovered.has(repId)) continue
    out.push(repId)
  }
  return out
}
