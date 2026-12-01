import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { addDays } from '@/lib/org-clock'
import { businessDateForOrg, loadOperatingPolicy } from '@/lib/org-clock/load'
import { loadAdminCommandCenter } from '@/lib/team/load-admin-command-center'
import { loadTeamHistory, type TeamHistory } from '@/lib/admin/team-history'
import {
  buildAdminV3Activity,
  buildAdminV3Attention,
  buildAdminV3TeamRows,
  type AdminV3ActivityItem,
  type AdminV3AttentionRow,
  type AdminV3PersonRow,
} from '@/lib/admin/v3-command-present'

/**
 * The Admin Dashboard payload — one canonical read behind every tile, so the
 * Dashboard, Team and Insights never calculate the same metric differently.
 *
 * Every number here comes from the same loaders the rest of the product uses
 * (`loadAdminCommandCenter`, `loadTeamHistory`) plus one bounded daily
 * projection for the trend.
 */

export interface DashboardSnapshotItem {
  key: string
  label: string
  value: number | string
  /** Previous-period comparison, only when the windows match (today vs yesterday). */
  delta?: number
  deltaLabel?: string
  href: string
  tone: 'neutral' | 'danger' | 'warning' | 'success'
}

export interface DashboardTrendPoint {
  date: string
  allocated: number
  credited: number
  /** True when the ledger has no rows for this date — a gap, not zero work. */
  missing: boolean
}

export interface DashboardOutcome {
  key: string
  label: string
  value: number
  hint: string
  href: string
}

export interface AdminDashboardPayload {
  orgName: string
  businessDate: string
  timezone: string
  isWorkingDay: boolean
  accountabilityError: boolean
  snapshot: DashboardSnapshotItem[]
  interventions: AdminV3AttentionRow[]
  team: AdminV3PersonRow[]
  trend: DashboardTrendPoint[]
  outcomes: DashboardOutcome[]
  heatmap: TeamHistory | null
  activity: AdminV3ActivityItem[]
}

/** 14-day credited vs allocated, straight from the daily accountability ledger. */
async function loadTrend(
  client: Awaited<ReturnType<typeof createServerSupabase>>,
  orgId: string,
  businessDate: string,
): Promise<DashboardTrendPoint[]> {
  const days: string[] = []
  for (let i = 13; i >= 0; i -= 1) days.push(addDays(businessDate, -i))

  const { data, error } = await client
    .from('daily_accountability')
    .select('target_date, target_count, completed_count')
    .eq('organization_id', orgId)
    .gte('target_date', days[0])
    .lte('target_date', businessDate)
  if (error) return days.map((date) => ({ date, allocated: 0, credited: 0, missing: true }))

  const byDate = new Map<string, { allocated: number; credited: number }>()
  for (const row of data ?? []) {
    const date = String(row.target_date).slice(0, 10)
    const bucket = byDate.get(date) ?? { allocated: 0, credited: 0 }
    bucket.allocated += Number(row.target_count ?? 0)
    bucket.credited += Number(row.completed_count ?? 0)
    byDate.set(date, bucket)
  }
  return days.map((date) => {
    const bucket = byDate.get(date)
    return {
      date,
      allocated: bucket?.allocated ?? 0,
      credited: bucket?.credited ?? 0,
      missing: !bucket,
    }
  })
}

export async function loadAdminDashboard(): Promise<AdminDashboardPayload> {
  const ctx = await getAuthContext()
  const orgId = ctx?.orgId ?? ''
  const { data } = await loadAdminCommandCenter()

  const client = await createServerSupabase()
  const policy = await loadOperatingPolicy(orgId, client).catch(() => null)
  const timezone = policy?.timezone ?? 'UTC'
  const today = await businessDateForOrg(orgId, client).catch(() =>
    new Date().toISOString().slice(0, 10),
  )

  const [trend, heatmap] = await Promise.all([
    loadTrend(client, orgId, today),
    loadTeamHistory(client, { orgId, period: 'week', mode: 'execution' }),
  ])

  const movement = data.movement
  const yesterday = data.yesterday
  const health = data.health

  const delta = (current: number, prior: number | undefined): number | undefined =>
    typeof prior === 'number' ? current - prior : undefined

  const snapshot: DashboardSnapshotItem[] = [
    {
      key: 'active',
      label: 'Reps active',
      value: `${data.teamDay.counts.ACTIVE + data.teamDay.counts.READY_TO_CLOSE} of ${data.teamDay.totals.reps}`,
      deltaLabel: 'scheduled today',
      href: '/team',
      tone: 'neutral',
    },
    {
      key: 'credited',
      label: 'Credited today',
      value: data.teamCompleted,
      delta: delta(data.teamCompleted, yesterday.completed),
      deltaLabel: 'vs yesterday',
      href: '/reports/activity',
      tone: 'neutral',
    },
    {
      key: 'allocated',
      label: 'Allocated target',
      value: data.teamTarget,
      deltaLabel: data.accountabilityError ? 'target unavailable' : 'personal targets',
      href: '/admin/targets',
      tone: data.accountabilityError ? 'warning' : 'neutral',
    },
    {
      key: 'overdue',
      label: 'Overdue tasks',
      value: health.overdueTasks,
      href: '/tasks?view=overdue',
      tone: health.overdueTasks > 0 ? 'warning' : 'neutral',
    },
    {
      key: 'replies',
      label: 'Replies waiting',
      value: health.repliesWaiting,
      delta: delta(movement.repliesHandledToday, yesterday.replies),
      deltaLabel: 'handled vs yesterday',
      href: '/chats?view=waiting_me',
      tone: health.repliesCritical > 0 ? 'danger' : health.repliesWaiting > 0 ? 'warning' : 'neutral',
    },
    {
      key: 'followups',
      label: 'Follow-ups due',
      value: health.followUpsOverdue,
      delta: delta(movement.followupsToday, yesterday.followups),
      deltaLabel: 'completed vs yesterday',
      href: '/chats?view=followups',
      tone: health.followUpsOverdue > 0 ? 'warning' : 'neutral',
    },
    {
      key: 'opportunities',
      label: 'Active opportunities',
      value: health.activeOpportunities,
      href: '/leads',
      tone: 'neutral',
    },
    {
      key: 'wins',
      label: 'Wins',
      value: health.wins,
      delta: delta(health.wins, yesterday.wins),
      deltaLabel: 'vs yesterday',
      href: '/leads?filter=won',
      tone: health.wins > 0 ? 'success' : 'neutral',
    },
  ]

  const outcomes: DashboardOutcome[] = [
    { key: 'newLeads', label: 'New leads', value: movement.newLeadsToday, hint: 'today', href: '/leads?filter=new' },
    { key: 'qualified', label: 'Qualified', value: movement.qualifiedToday, hint: 'new + strong fit', href: '/leads?view=qualified' },
    { key: 'repliesHandled', label: 'Replies handled', value: movement.repliesHandledToday, hint: 'today', href: '/reports/activity' },
    { key: 'followups', label: 'Follow-ups sent', value: movement.followupsToday, hint: 'today', href: '/reports/activity' },
    { key: 'meetings', label: 'Meetings', value: movement.meetingsToday, hint: 'today', href: '/reports/sales' },
    { key: 'proposals', label: 'Proposals drafted', value: movement.draftsGeneratedToday, hint: 'today', href: '/upwork?view=prepared' },
    { key: 'applications', label: 'Applications', value: movement.applicationsToday, hint: 'submitted today', href: '/upwork?view=in-progress' },
    { key: 'wins', label: 'Wins', value: movement.winsToday, hint: 'today', href: '/leads?filter=won' },
  ]

  return {
    orgName: data.orgName,
    businessDate: data.teamDay.businessDate,
    timezone,
    isWorkingDay: data.teamDay.isWorkingDay ?? true,
    accountabilityError: data.accountabilityError,
    snapshot,
    interventions: buildAdminV3Attention(data.attention),
    team: buildAdminV3TeamRows(data.rows),
    trend,
    outcomes,
    heatmap,
    activity: buildAdminV3Activity(data.activity),
  }
}
