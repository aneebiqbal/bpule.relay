import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { loadAdminCommandCenter } from '@/lib/team/load-admin-command-center'
import {
  buildAdminV3Activity,
  buildAdminV3Attention,
  buildAdminV3TeamRows,
  type AdminV3ActivityItem,
  type AdminV3AttentionRow,
  type AdminV3PersonRow,
} from '@/lib/admin/v3-command-present'
import { businessDateForOrg, loadOperatingPolicy } from '@/lib/org-clock/load'
import { parseReportingPeriod, type ReportingPeriod } from '@/lib/reporting/period'
import { loadExecutionMatrix } from '@/lib/reporting/load-execution-matrix'
import type { DayMatrixRow, DayMatrixSummary } from '@/lib/reporting/day-matrix'

/**
 * Admin Dashboard payload — one canonical read behind every tile.
 * Period-aware: multi-day presets aggregate every day in the window
 * (not the final day alone). Personal targets use lanePersonalTarget.
 */

export interface DashboardSnapshotItem {
  key: string
  label: string
  value: number | string
  /** Plain-English denominator / context. */
  detail: string
  href: string
  tone: 'neutral' | 'danger' | 'warning' | 'success'
  explanation: string
}

export interface DashboardTrendPoint {
  date: string
  allocated: number
  credited: number
  /** True when the ledger has no rows for this date — a gap, not zero work. */
  missing: boolean
}

export interface AdminDashboardPayload {
  orgName: string
  /** Organization's current business day (for navigation anchors). */
  businessDate: string
  timezone: string
  isWorkingDay: boolean
  accountabilityError: boolean
  period: ReportingPeriod
  /** True when period.from !== period.to. */
  multiDay: boolean
  snapshot: DashboardSnapshotItem[]
  interventions: AdminV3AttentionRow[]
  team: AdminV3PersonRow[]
  /** Per-rep personal assigned/completed for the selected period. */
  teamPeriod: Array<{
    repId: string
    repName: string
    assigned: number
    completed: number
    remaining: number
    href: string
  }>
  /** @deprecated alias of teamPeriod */
  teamFocus: Array<{
    repId: string
    repName: string
    assigned: number
    completed: number
    remaining: number
    href: string
  }>
  trend: DashboardTrendPoint[]
  matrix: {
    days: string[]
    rows: DayMatrixRow[]
    summary: DayMatrixSummary
  }
  activity: AdminV3ActivityItem[]
  /** Selected-period aggregates (headline metrics). */
  periodTotals: {
    from: string
    to: string
    tracked: number
    requirement: number
    assigned: number
    unallocated: number
    completed: number
    remaining: number
    workingDays: number
    missingDays: number
    dayCount: number
  }
  /** End-of-window single day — only surface when multiDay. */
  focusDay: {
    businessDate: string
    tracked: number
    requirement: number
    assigned: number
    unallocated: number
    completed: number
    remaining: number
  }
  /** @deprecated Prefer periodTotals. */
  focus: {
    businessDate: string
    tracked: number
    requirement: number
    assigned: number
    unallocated: number
    completed: number
    remaining: number
  }
  health: {
    overdueTasks: number
    followUpsOverdue: number
    repliesWaiting: number
    needsAttention: number
  }
}

type SearchParams = Record<string, string | string[] | undefined>

export async function loadAdminDashboard(
  searchParams: SearchParams = {},
): Promise<AdminDashboardPayload> {
  const ctx = await getAuthContext()
  const orgId = ctx?.orgId ?? ''
  const { data } = await loadAdminCommandCenter()

  const client = await createServerSupabase()
  const policy = await loadOperatingPolicy(orgId, client).catch(() => null)
  const timezone = policy?.timezone ?? 'UTC'
  const today = await businessDateForOrg(orgId, client).catch(() =>
    new Date().toISOString().slice(0, 10),
  )
  const period = parseReportingPeriod(searchParams, today)
  const multiDay = period.from !== period.to

  const matrixResult = policy
    ? await loadExecutionMatrix(client, { orgId, period, policy }).catch(() => null)
    : null

  const periodTotals = matrixResult?.periodTotals ?? {
    from: period.from,
    to: period.to,
    tracked: 0,
    requirement: data.teamTarget,
    assigned: data.teamTarget,
    unallocated: data.orgUnallocated ?? 0,
    completed: data.teamCompleted,
    remaining: Math.max(0, (data.teamTarget ?? 0) - (data.teamCompleted ?? 0)),
    workingDays: 0,
    missingDays: 0,
    dayCount: multiDay ? 0 : 1,
  }

  const focusDay = matrixResult?.focusDay ?? {
    businessDate: period.to,
    tracked: 0,
    requirement: 0,
    assigned: 0,
    unallocated: 0,
    completed: 0,
    remaining: 0,
  }

  const health = data.health
  const needsAttention = data.attention.length
  const coverageNote =
    periodTotals.missingDays > 0
      ? ` · ${periodTotals.missingDays} day${periodTotals.missingDays === 1 ? '' : 's'} without ledger coverage`
      : ''

  const snapshot: DashboardSnapshotItem[] = [
    {
      key: 'completed',
      label: 'Credited work',
      value: periodTotals.completed,
      detail: `of ${periodTotals.assigned} assigned · ${period.label}${coverageNote}`,
      href: '/reports/activity',
      tone: 'neutral',
      explanation: multiDay
        ? `Sum of lane completions across ${periodTotals.dayCount} days in ${period.label}. Each lane is counted once per day.`
        : 'Credited completions from the accountability ledger for the selected business day. Lane completions are counted once.',
    },
    {
      key: 'progress',
      label: 'Progress to assigned',
      value:
        periodTotals.assigned > 0
          ? `${Math.min(100, Math.round((periodTotals.completed / periodTotals.assigned) * 100))}%`
          : periodTotals.completed > 0
            ? 'Credited'
            : '—',
      detail:
        periodTotals.assigned > 0
          ? `${periodTotals.completed} / ${periodTotals.assigned} personal`
          : periodTotals.completed > 0
            ? `${periodTotals.completed} credited · no personal target`
            : 'No personal allocation',
      href: '/admin/targets',
      tone: periodTotals.assigned > 0 && periodTotals.completed < periodTotals.assigned ? 'warning' : 'neutral',
      explanation:
        'Personal progress uses lanePersonalTarget (allocation or solo seat) summed over the selected period. Shared unallocated lanes are not personal failures.',
    },
    {
      key: 'remaining',
      label: 'Remaining assigned',
      value: periodTotals.remaining,
      detail:
        periodTotals.unallocated > 0
          ? `${periodTotals.unallocated} unallocated org units in window`
          : 'All tracked work assigned in window',
      href: '/admin/targets',
      tone: periodTotals.remaining > 0 ? 'warning' : 'success',
      explanation:
        'Outstanding personal obligation across the selected period (sum of daily personal targets minus credited). Unallocated org units are reported separately.',
    },
    {
      key: 'attention',
      label: 'Needs attention',
      value: needsAttention,
      detail: `${health.overdueTasks} overdue · ${health.followUpsOverdue} follow-ups`,
      href: '/dashboard?focus=interventions',
      tone: needsAttention > 0 ? 'danger' : 'success',
      explanation: 'Live operational interventions from the attention policy — current state, not historical.',
    },
    {
      key: 'overdue',
      label: 'Overdue tasks',
      value: health.overdueTasks,
      detail: `${health.repliesWaiting} replies waiting`,
      href: '/tasks?view=overdue',
      tone: health.overdueTasks > 0 ? 'warning' : 'neutral',
      explanation: 'Assigned tasks currently past due (current state, not historical transitions).',
    },
  ]

  const presentedTeam = buildAdminV3TeamRows(data.rows)
  const teamPeriod = presentedTeam.map((row) => {
    const matrixRow = matrixResult?.rows.find((r) => r.repId === row.id)
    const assigned = matrixRow?.totalAllocated ?? 0
    const completed = matrixRow?.totalCredited ?? 0
    return {
      repId: row.id,
      repName: row.name,
      assigned,
      completed,
      remaining: Math.max(0, assigned - completed),
      href: row.href,
    }
  })

  return {
    orgName: data.orgName,
    businessDate: today,
    timezone,
    isWorkingDay: data.teamDay.isWorkingDay ?? true,
    accountabilityError: data.accountabilityError || !matrixResult,
    period,
    multiDay,
    snapshot,
    interventions: buildAdminV3Attention(data.attention),
    team: presentedTeam,
    teamPeriod,
    teamFocus: teamPeriod,
    trend: matrixResult?.trend ?? [],
    matrix: {
      days: matrixResult?.days ?? [],
      rows: matrixResult?.rows ?? [],
      summary:
        matrixResult?.summary ?? {
          totalCredited: 0,
          totalAllocated: 0,
          cellCount: 0,
          byStatus: { off: 0, empty: 0, partial: 0, met: 0, over: 0 },
        },
    },
    activity: buildAdminV3Activity(data.activity),
    periodTotals,
    focusDay,
    focus: {
      businessDate: period.to,
      tracked: periodTotals.tracked,
      requirement: periodTotals.requirement,
      assigned: periodTotals.assigned,
      unallocated: periodTotals.unallocated,
      completed: periodTotals.completed,
      remaining: periodTotals.remaining,
    },
    health: {
      overdueTasks: health.overdueTasks,
      followUpsOverdue: health.followUpsOverdue,
      repliesWaiting: health.repliesWaiting,
      needsAttention,
    },
  }
}
