import type { DbClient } from '@/lib/db/types'
import { STALE_RUNNING_MS } from './run'

/**
 * Operational diagnostics for the admin health surface.
 *
 * Read-only aggregation over `operational_jobs`: how much work is pending,
 * running or dead-lettered, which terminal failures need a human, when each job
 * kind last succeeded, and the newest daily-cycle outcome. Fail-soft by design —
 * a missing table or a failed query yields zeros/null so the health endpoint
 * never breaks because a diagnostic did. No secrets, no writes.
 */

export interface DeadJobSummary {
  id: string
  jobKind: string
  businessDate: string
  dedupeKey: string | null
  attempt: number
  maxAttempts: number
  lastError: string | null
  updatedAt: string | null
}

export interface LastJobSuccess {
  jobKind: string
  businessDate: string
  completedAt: string
}

export interface SchedulerDiagnostics {
  pendingJobs: number
  runningJobs: number
  deadJobs: number
  /** RUNNING jobs whose lease is older than the reaper's stale window. */
  staleRunningJobs: number
  recentDeadJobs: DeadJobSummary[]
  lastSuccess: LastJobSuccess | null
  lastCycle: {
    businessDate: string
    state: string
    complete: boolean | null
    steps: number
    error: string | null
    completedAt: string | null
  } | null
}

async function countJobs(client: DbClient, orgId: string, state: string): Promise<number> {
  const { count, error } = await client
    .from('operational_jobs')
    .select('id', { head: true, count: 'exact' })
    .eq('organization_id', orgId)
    .eq('state', state)
  if (error) throw error
  return count ?? 0
}

async function countStaleRunning(client: DbClient, orgId: string, now: Date): Promise<number> {
  const staleBefore = new Date(now.getTime() - STALE_RUNNING_MS).toISOString()
  const { count, error } = await client
    .from('operational_jobs')
    .select('id', { head: true, count: 'exact' })
    .eq('organization_id', orgId)
    .eq('state', 'running')
    .lte('locked_at', staleBefore)
  if (error) throw error
  return count ?? 0
}

/** The terminal failures a manager can act on: what, when, why, how often. */
async function recentDeadJobs(client: DbClient, orgId: string): Promise<DeadJobSummary[]> {
  const { data, error } = await client
    .from('operational_jobs')
    .select('id, job_kind, business_date, dedupe_key, attempt, max_attempts, last_error, updated_at')
    .eq('organization_id', orgId)
    .eq('state', 'dead')
    .order('updated_at', { ascending: false, nullsFirst: false })
    .limit(20)
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    jobKind: String(row.job_kind),
    businessDate: String(row.business_date),
    dedupeKey: (row.dedupe_key as string | null) ?? null,
    attempt: Number(row.attempt) || 0,
    maxAttempts: Number(row.max_attempts) || 0,
    lastError: (row.last_error as string | null) ?? null,
    updatedAt: (row.updated_at as string | null) ?? null,
  }))
}

async function lastSuccess(client: DbClient, orgId: string): Promise<LastJobSuccess | null> {
  const { data, error } = await client
    .from('operational_job_last_success')
    .select('job_kind, business_date, completed_at')
    .eq('organization_id', orgId)
    .order('completed_at', { ascending: false, nullsFirst: false })
    .limit(1)
  if (error) throw error
  const row = (data ?? [])[0] as Record<string, unknown> | undefined
  if (!row) return null
  return {
    jobKind: String(row.job_kind),
    businessDate: String(row.business_date),
    completedAt: String(row.completed_at),
  }
}

async function lastCycle(
  client: DbClient,
  orgId: string,
): Promise<SchedulerDiagnostics['lastCycle']> {
  const { data, error } = await client
    .from('operational_jobs')
    .select('business_date, state, result, last_error, completed_at')
    .eq('organization_id', orgId)
    .eq('job_kind', 'DAILY_GROWTH_CYCLE')
    .order('completed_at', { ascending: false, nullsFirst: false })
    .limit(1)
  if (error) throw error
  const row = (data ?? [])[0] as Record<string, unknown> | undefined
  if (!row) return null
  const result = row.result as { dailyCycle?: { complete?: boolean; steps?: unknown[] } } | null
  return {
    businessDate: String(row.business_date),
    state: String(row.state),
    complete: typeof result?.dailyCycle?.complete === 'boolean' ? result.dailyCycle.complete : null,
    steps: Array.isArray(result?.dailyCycle?.steps) ? result.dailyCycle.steps.length : 0,
    error: (row.last_error as string | null) ?? null,
    completedAt: (row.completed_at as string | null) ?? null,
  }
}

const EMPTY: SchedulerDiagnostics = {
  pendingJobs: 0,
  runningJobs: 0,
  deadJobs: 0,
  staleRunningJobs: 0,
  recentDeadJobs: [],
  lastSuccess: null,
  lastCycle: null,
}

export async function schedulerDiagnostics(
  client: DbClient,
  orgId: string,
): Promise<SchedulerDiagnostics> {
  try {
    const now = new Date()
    const [pendingJobs, runningJobs, deadJobs, staleRunningJobs, dead, success, cycle] = await Promise.all([
      countJobs(client, orgId, 'pending'),
      countJobs(client, orgId, 'running'),
      countJobs(client, orgId, 'dead'),
      countStaleRunning(client, orgId, now),
      recentDeadJobs(client, orgId),
      lastSuccess(client, orgId),
      lastCycle(client, orgId),
    ])
    return {
      pendingJobs,
      runningJobs,
      deadJobs,
      staleRunningJobs,
      recentDeadJobs: dead,
      lastSuccess: success,
      lastCycle: cycle,
    }
  } catch {
    return { ...EMPTY }
  }
}
