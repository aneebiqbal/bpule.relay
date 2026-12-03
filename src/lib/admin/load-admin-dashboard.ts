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
 * Period-aware: every figure for the selected window comes from the same
 * accountability rules as getOrganizationDailySummary / lanePersonalTarget.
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
  snapshot: DashboardSnapshotItem[]
  interventions: AdminV3AttentionRow[]
  team: AdminV3PersonRow[]
  /** Per-rep personal assigned/completed for the focus day (period.to). */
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

  const matrixResult = policy
    ? await loadExecutionMatrix(client, { orgId, period, policy }).catch(() => null)
    : null

  const focus = matrixResult?.focus ?? {
    businessDate: period.to,
    tracked: 0,
    requirement: data.teamTarget,
    assigned: data.teamTarget,
    unallocated: data.orgUnallocated ?? 0,
    completed: data.teamCompleted,
    remaining: Math.max(0, (data.teamTarget ?? 0) - (data.teamCompleted ?? 0)),
  }

  const health = data.health
  const needsAttention = data.attention.length

  const snapshot: DashboardSnapshotItem[] = [
    {
      key: 'completed',
      label: 'Credited work',
      value: focus.completed,
      detail: `of ${focus.assigned} assigned · ${period.label}`,
      href: '/reports/activity',
      tone: 'neutral',
      explanation:
        'Credited completions from the accountability ledger for the selected period’s focus day (period end). Lane completions are counted once.',
    },
    {
      key: 'progress',
      label: 'Progress to assigned',
      value:
        focus.assigned > 0
          ? `${Math.min(100, Math.round((focus.completed / focus.assigned) * 100))}%`
          : focus.completed > 0
            ? 'Credited'
            : '—',
      detail:
        focus.assigned > 0
          ? `${focus.completed} / ${focus.assigned} personal`
          : focus.completed > 0
            ? `${focus.completed} credited · no personal target`
            : 'No personal allocation',
      href: '/admin/targets',
      tone: focus.assigned > 0 && focus.completed < focus.assigned ? 'warning' : 'neutral',
      explanation:
        'Personal progress uses lanePersonalTarget (allocation or solo seat). Shared unallocated lanes are not personal failures.',
    },
    {
      key: 'remaining',
      label: 'Remaining assigned',
      value: Math.max(0, focus.assigned - focus.completed),
      detail: focus.unallocated > 0 ? `${focus.unallocated} unallocated org units` : 'All tracked work assigned',
      href: '/admin/targets',
      tone: Math.max(0, focus.assigned - focus.completed) > 0 ? 'warning' : 'success',
      explanation: 'Outstanding personal obligation on the focus day. Unallocated org requirement is reported separately.',
    },
    {
      key: 'attention',
      label: 'Needs attention',
      value: needsAttention,
      detail: `${health.overdueTasks} overdue · ${health.followUpsOverdue} follow-ups`,
      href: '/dashboard?focus=interventions',
      tone: needsAttention > 0 ? 'danger' : 'success',
      explanation: 'Live operational interventions from the attention policy — not heuristic health scores.',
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

  const focusCells = new Map(
    (matrixResult?.rows ?? []).map((row) => {
      const cell = row.cells.find((c) => c.date === period.to) ?? row.cells[row.cells.length - 1]
      return [
        row.repId,
        {
          assigned: cell?.allocated ?? 0,
          completed: cell?.credited ?? 0,
          remaining: Math.max(0, (cell?.allocated ?? 0) - (cell?.credited ?? 0)),
        },
      ] as const
    }),
  )

  const presentedTeam = buildAdminV3TeamRows(data.rows)
  const teamFocus = presentedTeam.map((row) => {
    const focusRow = focusCells.get(row.id)
    return {
      repId: row.id,
      repName: row.name,
      assigned: focusRow?.assigned ?? 0,
      completed: focusRow?.completed ?? 0,
      remaining: focusRow?.remaining ?? 0,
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
    snapshot,
    interventions: buildAdminV3Attention(data.attention),
    team: presentedTeam,
    teamFocus,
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
    focus,
    health: {
      overdueTasks: health.overdueTasks,
      followUpsOverdue: health.followUpsOverdue,
      repliesWaiting: health.repliesWaiting,
      needsAttention,
    },
  }
}
