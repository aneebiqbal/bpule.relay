import type { DbClient } from '@/lib/db/types'
import { ACTIVITY_EVENT_TYPES, EXECUTION_EVENT_TYPES } from '@/lib/analytics/aggregates'
import { addDays, businessDateRange } from '@/lib/org-clock'
import { businessDateForOrg, loadOperatingPolicy } from '@/lib/org-clock/load'

/**
 * Team history — credited execution per rep per day for the admin dashboard.
 *
 * Reads the canonical action ledger (never logins or page views) and groups by
 * the organization's business-day boundary. Returns null when the aggregate is
 * unavailable (Supabase path) so the UI hides the section rather than invent
 * numbers.
 */

export type HistoryPeriod = 'yesterday' | 'week' | 'month'
/** `execution` counts rep-attributable work; `activity` also counts system noise. */
export type HistoryMode = 'execution' | 'activity'

export interface TeamHistoryRow {
  repId: string
  repName: string
  byDay: Record<string, number>
  total: number
}

export interface TeamHistory {
  period: HistoryPeriod
  mode: HistoryMode
  timezone: string
  /** Every day in the window, ascending. */
  days: string[]
  rows: TeamHistoryRow[]
  totals: { byDay: Record<string, number>; total: number; activeReps: number; maxDay: string | null }
}

export async function loadTeamHistory(
  client: DbClient,
  input: { orgId: string; period: HistoryPeriod; timezone?: string; mode?: HistoryMode },
): Promise<TeamHistory | null> {
  if (!client.raw) return null

  const mode: HistoryMode = input.mode === 'activity' ? 'activity' : 'execution'
  const policy = await loadOperatingPolicy(input.orgId, client).catch(() => null)
  const timezone = input.timezone ?? policy?.timezone ?? 'UTC'
  const reset = policy?.dailyResetTime ?? '00:00'
  const today = await businessDateForOrg(input.orgId, client).catch(() =>
    new Date().toISOString().slice(0, 10),
  )
  const span = input.period === 'yesterday' ? 1 : input.period === 'week' ? 7 : 30

  // Labels and buckets must use the same local business dates. Building labels
  // from UTC instants shifted every non-UTC org by a day.
  const firstDay = addDays(today, input.period === 'yesterday' ? -1 : -(span - 1))
  const days: string[] = []
  for (let i = 0; i < span; i += 1) days.push(addDays(firstDay, i))

  const firstRange = businessDateRange(firstDay, timezone, reset)
  const lastRange = businessDateRange(today, timezone, reset)
  const start = firstRange.start
  // Yesterday's window ends where today's business day begins.
  const end = input.period === 'yesterday' ? lastRange.start : lastRange.end

  const eventTypes = mode === 'execution' ? EXECUTION_EVENT_TYPES : ACTIVITY_EVENT_TYPES
  const placeholders = eventTypes.map(() => '?').join(', ')
  // One business event can be logged twice: UPWORK_APPLIED is the legacy alias
  // of UPWORK_APPLICATION_SUBMITTED. Dedupe that pair by job (falling back to
  // the lead), and count every other action by its own event id.
  const query = {
    sql: `SELECT actor_id AS rep_id, (occurred_at AT TIME ZONE ?)::date AS day,
        COUNT(DISTINCT CASE
          WHEN action_type IN ('UPWORK_APPLIED', 'UPWORK_APPLICATION_SUBMITTED')
            THEN COALESCE(job_id::text, 'upwork:' || lead_id, id::text)
          ELSE id::text
        END) AS n
      FROM action_events
      WHERE organization_id = ?
        AND occurred_at >= ? AND occurred_at < ?
        AND execution_status IS DISTINCT FROM 'failed'
        AND actor_id IS NOT NULL
        AND action_type IN (${placeholders})
      GROUP BY 1, 2`,
    params: [timezone, input.orgId, start, end, ...eventTypes],
  }
  const result = await client.raw<{ rep_id: string; day: string; n: number }[]>(query.sql, query.params)
  if (result.error) {
    console.error('[team-history] aggregate failed', result.error.message)
    return null
  }

  const repIds = [...new Set((result.data ?? []).map((row) => String(row.rep_id)))]
  const repNameById = new Map<string, string>()
  if (repIds.length > 0) {
    const reps = await client.from('reps').select('id, name').eq('organization_id', input.orgId).in('id', repIds).limit(500)
    for (const row of reps.data ?? []) repNameById.set(String(row.id), String(row.name))
  }

  const byRep = new Map<string, Record<string, number>>()
  const byDay: Record<string, number> = {}
  for (const day of days) byDay[day] = 0
  for (const row of result.data ?? []) {
    const repId = String(row.rep_id)
    const day = String(row.day)
    const count = Number(row.n)
    const bucket = byRep.get(repId) ?? {}
    bucket[day] = (bucket[day] ?? 0) + count
    byRep.set(repId, bucket)
    byDay[day] = (byDay[day] ?? 0) + count
  }

  const rows: TeamHistoryRow[] = [...byRep.entries()]
    .map(([repId, bucket]) => ({
      repId,
      repName: repNameById.get(repId) ?? 'Unknown',
      byDay: bucket,
      total: Object.values(bucket).reduce((sum, value) => sum + value, 0),
    }))
    .sort((a, b) => b.total - a.total || a.repName.localeCompare(b.repName))

  const total = rows.reduce((sum, row) => sum + row.total, 0)
  const maxDay = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0]

  return {
    period: input.period,
    mode,
    timezone,
    days,
    rows,
    totals: { byDay, total, activeReps: rows.length, maxDay: maxDay && maxDay[1] > 0 ? maxDay[0] : null },
  }
}
