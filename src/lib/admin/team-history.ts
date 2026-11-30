import type { DbClient } from '@/lib/db/types'
import { ACTIVITY_EVENT_TYPES } from '@/lib/analytics/aggregates'
import { businessDateForOrg } from '@/lib/org-clock/load'
import { businessDateRange } from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'

/**
 * Team history — credited execution per rep per day for the admin dashboard.
 *
 * Reads the canonical action ledger (never logins or page views) and groups by
 * the organization's business-day boundary. Returns null when the aggregate is
 * unavailable (Supabase path) so the UI hides the section rather than invent
 * numbers.
 */

export type HistoryPeriod = 'yesterday' | 'week' | 'month'

export interface TeamHistoryRow {
  repId: string
  repName: string
  byDay: Record<string, number>
  total: number
}

export interface TeamHistory {
  period: HistoryPeriod
  timezone: string
  /** Every day in the window, ascending. */
  days: string[]
  rows: TeamHistoryRow[]
  totals: { byDay: Record<string, number>; total: number; activeReps: number; maxDay: string | null }
}

const DAY_MS = 86_400_000

export async function loadTeamHistory(
  client: DbClient,
  input: { orgId: string; period: HistoryPeriod; timezone?: string },
): Promise<TeamHistory | null> {
  if (!client.raw) return null

  const policy = await loadOperatingPolicy(input.orgId, client).catch(() => null)
  const timezone = input.timezone ?? policy?.timezone ?? 'UTC'
  const reset = policy?.dailyResetTime ?? '00:00'
  const today = await businessDateForOrg(input.orgId, client).catch(() =>
    new Date().toISOString().slice(0, 10),
  )
  const window = businessDateRange(today, timezone, reset)
  const span = input.period === 'yesterday' ? 1 : input.period === 'week' ? 7 : 30

  const end = new Date(window.end)
  const start = new Date(window.start)
  if (input.period === 'yesterday') {
    start.setUTCMilliseconds(start.getUTCMilliseconds() - DAY_MS)
    end.setUTCMilliseconds(end.getUTCMilliseconds() - DAY_MS)
  } else {
    start.setUTCMilliseconds(start.getUTCMilliseconds() - (span - 1) * DAY_MS)
  }

  const days: string[] = []
  for (const cursor = new Date(start); cursor < end; cursor.setUTCMilliseconds(cursor.getUTCMilliseconds() + DAY_MS)) {
    days.push(new Date(cursor).toISOString().slice(0, 10))
  }

  const params = [timezone, input.orgId, start.toISOString(), end.toISOString()]
  const placeholders = ACTIVITY_EVENT_TYPES.map(() => '?').join(', ')
  const query = {
    sql: `SELECT actor_id AS rep_id, (occurred_at AT TIME ZONE ?)::date AS day, COUNT(*) AS n
      FROM action_events
      WHERE organization_id = ?
        AND occurred_at >= ? AND occurred_at < ?
        AND execution_status IS DISTINCT FROM 'failed'
        AND actor_id IS NOT NULL
        AND action_type IN (${placeholders})
      GROUP BY 1, 2`,
    params: [...params, ...ACTIVITY_EVENT_TYPES],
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
    timezone,
    days,
    rows,
    totals: { byDay, total, activeReps: rows.length, maxDay: maxDay && maxDay[1] > 0 ? maxDay[0] : null },
  }
}
