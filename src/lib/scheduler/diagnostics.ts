import type { DbClient } from '@/lib/db/types'
/**
 * Operational diagnostics for the admin health surface.
 *
 * Read-only aggregation over `operational_jobs`: how much work is pending,
 * running or dead-lettered, plus the newest daily-cycle outcome. Fail-soft by
 * design — a missing table or a failed query yields zeros/null so the health
 * endpoint never breaks because a diagnostic did. No secrets, no writes.
 */

export interface SchedulerDiagnostics {
  pendingJobs: number
  runningJobs: number
  deadJobs: number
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

export async function schedulerDiagnostics(
  client: DbClient,
  orgId: string,
): Promise<SchedulerDiagnostics> {
  try {
    const [pendingJobs, runningJobs, deadJobs, cycle] = await Promise.all([
      countJobs(client, orgId, 'pending'),
      countJobs(client, orgId, 'running'),
      countJobs(client, orgId, 'dead'),
      lastCycle(client, orgId),
    ])
    return { pendingJobs, runningJobs, deadJobs, lastCycle: cycle }
  } catch {
    return { pendingJobs: 0, runningJobs: 0, deadJobs: 0, lastCycle: null }
  }
}
