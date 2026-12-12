import { createServerSupabase } from '@/lib/supabase/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { loadTeamDay } from '@/lib/rep-day/team'
import { loadTeamLive } from '@/lib/admin/load-team-live'
import { addDays, businessDateRange, currentInstant } from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { loadTeamTrend, type TeamTrendPoint } from '@/lib/operations/team-trend'
import {
  activityLabelForAction,
  assembleManagerHomeTeamData,
  filterTeamLiveToRepIds,
  type ManagerActivityItem,
  type ManagerHomeTeamData,
} from '@/lib/team/manager-home-summary'
import { countOverdueAssignedByRep, countUnassignedOpenTasks, listAssignedTaskRows } from '@/lib/tasks/assigned-tasks'
import { toUnifiedTaskFromAssigned } from '@/lib/tasks/map-unified-task'
import type { UnifiedTask } from '@/lib/tasks/types'
import { loadOutcomeEventCounts } from '@/lib/operations/outcome-events'
import { listExecutableIdentityScope } from '@/lib/coverage/access'
import { loadCoveragePlan } from '@/lib/coverage/load'
import { getInboxCountsForRep } from '@/lib/operations/inbox-counts'
import { perfTrace } from '@/lib/perf-trace'
import { OPERATIONAL_ACTION_TYPES } from '@/lib/operations/activity'
import {
  deriveManagerOverview,
  type ManagerOverview,
  type ManagerProfileCoverageRow,
} from '@/lib/team/manager-overview'

// Same canonical set as /reports/activity — see load-admin-command-center.
const MEANINGFUL_ACTIONS = OPERATIONAL_ACTION_TYPES

export interface ManagerHomePayload {
  data: ManagerHomeTeamData
  overview: ManagerOverview
  tasks: UnifiedTask[]
  profiles: ManagerProfileCoverageRow[]
  reps: Array<{ id: string; name: string }>
  businessDate: string
  /** Fourteen days of team replies, meetings and completed tasks. Null when the
   * aggregate is unavailable — the panel then says so instead of inventing trend. */
  trend: TeamTrendPoint[] | null
  error?: boolean
}

function emptyManagerData(teamName: string): ManagerHomeTeamData {
  return {
    teamName,
    memberCount: 0,
    needsAttentionCount: 0,
    metrics: {
      repliesWaiting: 0,
      followUpsOverdue: 0,
      highPriority: 0,
      completedToday: 0,
      meetings: 0,
      wins: 0,
    },
    attention: [],
    rows: [],
    activity: [],
    scopeNote: 'managed_team',
  }
}

function emptyOverview(businessDate: string): ManagerOverview {
  return {
    businessDate,
    isWorkingDay: false,
    headcount: 0,
    workingNow: 0,
    needsAttention: 0,
    critical: 0,
    onTrack: 0,
    profileCount: 0,
    covered: 0,
    backupActive: 0,
    atRisk: 0,
    uncovered: 0,
    missingCoverage: 0,
    targetTotal: 0,
    targetCompleted: 0,
    targetRemaining: 0,
    targetPct: 0,
    unassigned: 0,
    overdueTasks: 0,
    waitingTasks: 0,
    commitments: 0,
    opportunities: 0,
    meetings: 0,
    wins: 0,
    rows: [],
    profiles: [],
  }
}

/**
 * Manager Home team payload.
 *
 * Parallel waves (no per-rep waterfall):
 * 1. loadTeamDay (already batched + scoped) + loadTeamLive + coverage plan
 * 2. team names, assigned tasks, recent meaningful activity
 * 3. assemble the 30-second overview from those canonical reads
 *
 * Team metrics are NEVER filtered by the manager's active sending profile.
 * `date` scopes every read to one business day (today when omitted).
 */
export async function loadManagerHomeTeam(options: { date?: string } = {}): Promise<ManagerHomePayload> {
  const ctx = await getAuthContext()
  if (!ctx || (!ctx.isManager && !ctx.isAdmin)) {
    return {
      data: emptyManagerData('Team'),
      overview: emptyOverview(''),
      tasks: [],
      profiles: [],
      reps: [],
      businessDate: '',
      trend: null,
    }
  }

  const requestedDate =
    options.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date) ? options.date : undefined
  // loadTeamLive derives its business date from `now`; noon UTC keeps the
  // requested calendar day in every realistic org timezone.
  // shortcut: UTC+14 orgs can roll to the next day, upgrade to a tz-aware instant.
  const liveNow = requestedDate ? new Date(`${requestedDate}T12:00:00Z`) : currentInstant()

  try {
    const store = await createScoutStore()
    const [teamDay, teamLiveFull, coverage] = await Promise.all([
      loadTeamDay(requestedDate ? { date: requestedDate } : {}),
      loadTeamLive(ctx.orgId, liveNow),
      loadCoveragePlan(ctx.orgId, requestedDate ? { date: requestedDate } : {}).catch(() => null),
    ])

    const allowed = new Set(teamDay.reps.map((r) => r.repId))
    // loadTeamDay already scopes; keep live in lockstep.
    const teamLive = filterTeamLiveToRepIds(teamLiveFull, allowed)

    const client = store.getSupabaseClient()
    const today = businessDateRange(teamDay.businessDate, teamDay.timezone, teamDay.dailyResetTime)
    // A past day is judged as of that day's close; today is judged now.
    const overdueAsOf = requestedDate ? new Date(today.end) : currentInstant()
    const [teamNames, activity, overdueTasksByRep, outcomeEvents, taskRows, unassigned] = await Promise.all([
      Promise.all(
        ctx.managedTeamIds.map(async (teamId) => {
          const info = await store.getTeamInfo(teamId)
          return info?.name ?? null
        }),
      ),
      loadRecentTeamActivity(ctx.orgId, allowed, teamDay.businessDate),
      countOverdueAssignedByRep(client, ctx.orgId, [...allowed], overdueAsOf),
      loadOutcomeEventCounts(client, { orgId: ctx.orgId, repIds: [...allowed], start: today.start, end: today.end }),
      listAssignedTaskRows(client, ctx, { includeCompleted: false }).catch(() => []),
      countUnassignedOpenTasks(client, ctx.orgId).catch(() => 0),
    ])

    const named = teamNames.filter(Boolean) as string[]
    const teamName =
      named.length === 0
        ? 'My Team'
        : named.length === 1
          ? named[0]
          : named.join(' · ')

    // Canonical Inbox counts per managed rep over each rep's executable
    // profiles (primary + active coverage). Team scope never uses the
    // manager's personal identity.
    const inboxCountsByRep = await perfTrace('manager:inboxCounts', () =>
      Promise.all([...allowed].map(async (repId) => {
        const scope = await listExecutableIdentityScope(client, ctx.orgId, repId, teamDay.businessDate)
        const counts = await getInboxCountsForRep(client, {
          orgId: ctx.orgId,
          repId,
          executableIdentities: scope.executableIdentities,
          coveredIdentityIds: scope.coveredIdentityIds,
        }).catch(() => null)
        return [repId, counts ? { needsReply: counts.needsReply, followups: counts.followups } : null] as const
      })).then((entries) => new Map(entries.filter((entry): entry is [string, { needsReply: number; followups: number }] => entry[1] !== null))),
    )

    const data = assembleManagerHomeTeamData({
      teamName,
      teamDay,
      teamLive,
      allowedRepIds: allowed,
      activity,
      overdueTasksByRep,
      outcomeEventsByRep: outcomeEvents.byActor,
      inboxCountsByRep,
    })

    // Bounded: the action queue never loads an unbounded task list.
    const tasks = taskRows.slice(0, 200).map((row) => toUnifiedTaskFromAssigned(row))
    const waitingByRep = new Map<string, number>()
    for (const task of tasks) {
      if (task.status === 'WAITING') {
        waitingByRep.set(task.assigneeRepId, (waitingByRep.get(task.assigneeRepId) ?? 0) + 1)
      }
    }

    // Fourteen days ending on the selected business date. One aggregate read,
    // reused from Team Performance; a failure degrades to null, never to zeros.
    const trendStart = businessDateRange(
      addDays(teamDay.businessDate, -13),
      teamDay.timezone,
      teamDay.dailyResetTime,
    ).start
    const trend = await loadTeamTrend(client, {
      orgId: ctx.orgId,
      repIds: [...allowed],
      start: trendStart,
      end: today.end,
      timezone: teamDay.timezone,
    }).catch(() => null)
    // Fill the window with zero days: a gap in the aggregate means "no activity",
    // not "missing data", and a trend with holes reads as a data fault.
    const filledTrend = trend
      ? Array.from({ length: 14 }, (_, index) => {
          const day = addDays(teamDay.businessDate, -(13 - index))
          return (
            trend.find((point) => point.day === day) ?? { day, replies: 0, meetings: 0, tasks: 0 }
          )
        })
      : null

    const overview = deriveManagerOverview({
      data,
      teamDay,
      coverage,
      allowedRepIds: allowed,
      waitingByRep,
      unassigned,
      teamLive: {
        people: teamLive.people.map((person) => ({
          repId: person.repId,
          goals: person.goals.map((goal) => ({
            identityId: goal.identityId,
            label: goal.label,
            target: goal.target,
            completed: goal.completed,
            remaining: goal.remaining,
          })),
          identities: person.identities.map((identity) => ({ id: identity.id, channel: identity.channel })),
        })),
      },
    })

    return {
      data,
      overview,
      tasks,
      profiles: overview.profiles,
      reps: teamDay.reps.map((rep) => ({ id: rep.repId, name: rep.repName })),
      businessDate: teamDay.businessDate,
      trend: filledTrend,
    }
  } catch (err) {
    console.error('loadManagerHomeTeam failed:', err)
    return {
      data: emptyManagerData('My Team'),
      overview: emptyOverview(''),
      tasks: [],
      profiles: [],
      reps: [],
      businessDate: '',
      trend: null,
      error: true,
    }
  }
}

async function loadRecentTeamActivity(
  orgId: string,
  allowedRepIds: Set<string>,
  businessDate: string,
): Promise<ManagerActivityItem[]> {
  if (allowedRepIds.size === 0) return []
  const supabase = await createServerSupabase()
  const policy = await loadOperatingPolicy(orgId)
  // Look back 7 business-calendar days via ISO range on the org clock day.
  const { start } = businessDateRange(businessDate, policy.timezone, policy.dailyResetTime)
  const startDate = new Date(start)
  startDate.setUTCDate(startDate.getUTCDate() - 7)

  const { data } = await supabase
    .from('action_events')
    .select('id, actor_id, action_type, occurred_at, lead_id')
    .eq('organization_id', orgId)
    .in('actor_id', [...allowedRepIds])
    .in('action_type', [...MEANINGFUL_ACTIONS])
    .gte('occurred_at', startDate.toISOString())
    .order('occurred_at', { ascending: false })
    .limit(30)

  const items: ManagerActivityItem[] = []
  for (const row of data ?? []) {
    const label = activityLabelForAction(row.action_type as string)
    if (!label) continue
    const leadId = row.lead_id as string | null
    items.push({
      id: row.id as string,
      label,
      detail: '',
      occurredAt: row.occurred_at as string,
      href: leadId ? `/leads/${leadId}` : null,
    })
    if (items.length >= 10) break
  }
  return items
}
