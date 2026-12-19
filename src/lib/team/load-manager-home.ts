import type { DbClient } from '@/lib/db/types'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { loadTeamDay } from '@/lib/rep-day/team'
import { loadTeamLive } from '@/lib/admin/load-team-live'
import { addDays, businessDateRange, currentInstant, orgDate } from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { loadTeamTrend, type TeamTrendPoint } from '@/lib/operations/team-trend'
import {
  assembleManagerHomeTeamData,
  filterTeamLiveToRepIds,
  type ManagerActivityItem,
  type ManagerHomeTeamData,
} from '@/lib/team/manager-home-summary'
import { countOverdueAssignedByRep, countUnassignedOpenTasks, listAssignedTaskRows } from '@/lib/tasks/assigned-tasks'
import { toUnifiedTaskFromAssigned } from '@/lib/tasks/map-unified-task'
import type { UnifiedTask } from '@/lib/tasks/types'
import { loadOutcomeEventCounts } from '@/lib/operations/outcome-events'
import { loadCoveragePlan } from '@/lib/coverage/load'
import { getInboxCountsForRep, getInboxCommitmentRows, type InboxCommitmentRow } from '@/lib/operations/inbox-counts'
import { listExecutableIdentityScope } from '@/lib/coverage/access'
import { getAccountabilityLedger } from '@/lib/execution/accountability'
import { revenueSummary } from '@/lib/revenue/service'
import { perfTrace } from '@/lib/perf-trace'
import { loadTimeline, type TimelineRow } from '@/lib/operations/activity'
import {
  deriveManagerOverview,
  type ManagerOverview,
  type ManagerProfileCoverageRow,
} from '@/lib/team/manager-overview'
import {
  resolveOwnerTodayRange,
  resolveOwnerTodaySnapshotDate,
  type OwnerTodayRange,
} from '@/lib/team/owner-today-range'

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
  /** Selected period. The dashboard is a day snapshot; the range only widens
   * the trend and the period totals, and the UI says so. */
  range: OwnerTodayRange
  /** Sums over the selected range from the same canonical trend aggregate. */
  rangeTotals: { replies: number; meetings: number; tasks: number }
  /** Organization requirement from the canonical accountability ledger. Kept
   *  distinct from personal allocations so two populations never share a label.
   *  `available` is false when the ledger read failed — never shown as zero. */
  organization: { requirement: number; completed: number; remaining: number; available: boolean }
  /** Commercial outcomes from the canonical revenue authority, scoped to the
   *  managed team and the selected period. Missing data is null, never zero. */
  commercial: {
    proposals: number
    agreed: number
    invoiced: number
    collected: number
    currency: string | null
    windowDays: number
    available: boolean
  }
  /** Recorded operations for the business day, bucketed by local hour. Real
   *  event timestamps only — never inferred working time. Null when the read
   *  is unavailable, so the panel says so instead of drawing an empty chart. */
  activityTimeline: ManagerActivityTimeline | null
  /** Drill-down records behind the follow-up count. Null when unavailable. */
  commitmentRows: InboxCommitmentRow[] | null
  error?: boolean
}

export interface ManagerActivityHour {
  hour: number
  total: number
  /** Proposal preparation — the only AI-preparation event in the registry. */
  preparation: number
  execution: number
  byChannel: Record<string, number>
  byRep: Record<string, number>
}

export interface ManagerActivityTimeline {
  businessDate: string
  timezone: string
  hours: ManagerActivityHour[]
  channels: string[]
  max: number
  recent: { last60: number; prev60: number; lastActivityAt: string | null }
}

const PREPARATION_ACTIONS = new Set(['UPWORK_PROPOSAL_PREPARED'])

/**
 * Hourly recorded operations for the business day, plus a 60-minute recency
 * comparison. One bounded canonical read over `action_events`; failures and
 * the PostgREST rollback path degrade to null, never to a fabricated zero.
 */
async function loadActivityTimeline(params: {
  client: DbClient
  orgId: string
  repIds: string[]
  start: string
  end: string
  timezone: string
}): Promise<ManagerActivityTimeline | null> {
  const { client, orgId, repIds, start, end, timezone } = params
  try {
    const { data, error } = await client
      .from('action_events')
      .select('actor_id, action_type, channel, occurred_at')
      .eq('organization_id', orgId)
      .in('actor_id', repIds)
      .gte('occurred_at', start)
      .lt('occurred_at', end)
      .limit(2000)
    if (error) return null
    const rows = (data ?? []) as Array<{ actor_id: string | null; action_type: string; channel: string | null; occurred_at: string }>

    const hours: ManagerActivityHour[] = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      total: 0,
      preparation: 0,
      execution: 0,
      byChannel: {},
      byRep: {},
    }))
    const channels = new Set<string>()
    let lastActivityAt: string | null = null
    for (const row of rows) {
      const hour = localHourOf(row.occurred_at, timezone)
      const bucket = hours[hour]
      const weight = 1
      bucket.total += weight
      if (PREPARATION_ACTIONS.has(row.action_type)) bucket.preparation += 1
      else bucket.execution += 1
      const channel = row.channel ?? 'other'
      channels.add(channel)
      bucket.byChannel[channel] = (bucket.byChannel[channel] ?? 0) + 1
      if (row.actor_id) bucket.byRep[row.actor_id] = (bucket.byRep[row.actor_id] ?? 0) + 1
      if (!lastActivityAt || row.occurred_at > lastActivityAt) lastActivityAt = row.occurred_at
    }

    const now = Date.now()
    let last60 = 0
    let prev60 = 0
    for (const row of rows) {
      const age = now - Date.parse(row.occurred_at)
      if (!Number.isFinite(age)) continue
      if (age <= 60 * 60_000) last60 += 1
      else if (age <= 120 * 60_000) prev60 += 1
    }

    return {
      businessDate: '',
      timezone,
      hours,
      channels: [...channels].sort(),
      max: Math.max(1, ...hours.map((hour) => hour.total)),
      recent: { last60, prev60, lastActivityAt },
    }
  } catch {
    return null
  }
}

function localHourOf(iso: string, timezone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(iso))
    return Number(parts.find((part) => part.type === 'hour')?.value ?? 0) % 24
  } catch {
    return 0
  }
}

function emptyManagerData(teamName: string): ManagerHomeTeamData {
  return {
    teamName,
    memberCount: 0,
    needsAttentionCount: 0,
    metrics: {
      repliesWaiting: 0,
      followUpsOverdue: 0,
      staleFollowups: 0,
      highPriority: 0,
      completedToday: 0,
      meetings: 0,
      wins: 0,
    },
    attention: [],
    rows: [],
    activity: [],
    workday: null,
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
    staleFollowUps: 0,
    actionableFollowUps: 0,
    waitingOnClient: 0,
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
export async function loadManagerHomeTeam(options: { date?: string; range?: OwnerTodayRange } = {}): Promise<ManagerHomePayload> {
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
      range: resolveOwnerTodayRange(options.range),
      rangeTotals: { replies: 0, meetings: 0, tasks: 0 },
      organization: { requirement: 0, completed: 0, remaining: 0, available: false },
      commercial: { proposals: 0, agreed: 0, invoiced: 0, collected: 0, currency: null, windowDays: 1, available: false },
      activityTimeline: null,
      commitmentRows: null,
    }
  }

  const range = resolveOwnerTodayRange(options.range)
  // An explicit date wins. Otherwise "yesterday" resolves against the org clock
  // so the period selector cannot label today's snapshot as yesterday's.
  const policy = await loadOperatingPolicy(ctx.orgId).catch(() => null)
  const todayBusinessDate = orgDate(
    currentInstant(),
    policy?.timezone ?? 'UTC',
    policy?.dailyResetTime ?? '00:00',
  )
  const requestedDate = resolveOwnerTodaySnapshotDate(range, todayBusinessDate, options.date)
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
    const activityStart = new Date(today.start)
    activityStart.setUTCDate(activityStart.getUTCDate() - 6)
    const [teamNames, timeline, availabilityRows, overdueTasksByRep, outcomeEvents, taskRows, unassigned, ledger] = await Promise.all([
      Promise.all(
        ctx.managedTeamIds.map(async (teamId) => {
          const info = await store.getTeamInfo(teamId)
          return info?.name ?? null
        }),
      ),
      // One canonical timeline authority (action + task events), enriched with
      // actor, profile and company. Never a second activity projection.
      loadTimeline(client, {
        orgId: ctx.orgId,
        repIds: [...allowed],
        start: activityStart.toISOString(),
        end: today.end,
        limit: 80,
      }).catch(() => []),
      client
        .from('rep_availability')
        .select('rep_id, state')
        .eq('organization_id', ctx.orgId)
        .eq('business_date', teamDay.businessDate)
        .limit(500),
      countOverdueAssignedByRep(client, ctx.orgId, [...allowed], overdueAsOf),
      loadOutcomeEventCounts(client, { orgId: ctx.orgId, repIds: [...allowed], start: today.start, end: today.end }),
      listAssignedTaskRows(client, ctx, { includeCompleted: false }).catch(() => []),
      countUnassignedOpenTasks(client, ctx.orgId).catch(() => 0),
      // Canonical organization requirement, kept separate from personal
      // allocations. A failure degrades to zeros and the UI says "unavailable".
      getAccountabilityLedger(client, {
        orgId: ctx.orgId,
        businessDate: teamDay.businessDate,
        timezone: teamDay.timezone,
      }).catch(() => null),
    ])
    const organization = ledger
      ? {
          requirement: ledger.populations.requirement,
          completed: ledger.populations.completed,
          remaining: Math.max(0, ledger.populations.requirement - ledger.populations.completed),
          available: true,
        }
      : { requirement: 0, completed: 0, remaining: 0, available: false }
    const activity = timeline.map(timelineToActivityItem)

    const named = teamNames.filter(Boolean) as string[]
    const teamName =
      named.length === 0
        ? 'My Team'
        : named.length === 1
          ? named[0]
          : named.join(' · ')

    // Canonical Inbox counts per managed rep over each rep's executable
    // profiles (primary + active coverage). Team scope never uses the
    // manager's personal identity. The same scopes feed the drill-down rows.
    const repScopes = await perfTrace('manager:inboxScopes', () =>
      Promise.all([...allowed].map(async (repId) => {
        const scope = await listExecutableIdentityScope(client, ctx.orgId, repId, teamDay.businessDate)
        return {
          repId,
          repName: teamDay.reps.find((rep) => rep.repId === repId)?.repName ?? repId,
          executableIdentities: scope.executableIdentities,
          coveredIdentityIds: scope.coveredIdentityIds,
        }
      })),
    )
    const inboxCountsByRep = await perfTrace('manager:inboxCounts', () =>
      Promise.all(repScopes.map(async (scope) => {
        const counts = await getInboxCountsForRep(client, {
          orgId: ctx.orgId,
          repId: scope.repId,
          executableIdentities: scope.executableIdentities,
          coveredIdentityIds: scope.coveredIdentityIds,
        }).catch(() => null)
        return [scope.repId, counts] as const
      })).then((entries) => new Map(entries.filter((entry): entry is [string, NonNullable<typeof entry[1]>] => entry[1] !== null))),
    )

    // Open communication-quality flags per rep — one bounded read. A failure
    // degrades to an empty map; the UI then shows no flag count, never a fake 0
    // that hides a broken read.
    const qualityFlagsByRep = new Map<string, number>()
    const qualityRes = await client
      .from('message_feedback')
      .select('rep_id')
      .eq('organization_id', ctx.orgId)
      .eq('status', 'OPEN')
      .in('rep_id', [...allowed])
      .limit(1000)
    for (const row of ((qualityRes.data ?? []) as Array<{ rep_id: string }>)) {
      qualityFlagsByRep.set(row.rep_id, (qualityFlagsByRep.get(row.rep_id) ?? 0) + 1)
    }

    // Explicit current work: only a task the rep actually started. Never
    // inferred from an open tab or from an open task.
    const currentWorkByRep = new Map<string, string>()
    for (const row of taskRows) {
      if (row.status === 'IN_PROGRESS' && !currentWorkByRep.has(row.assignee_rep_id)) {
        currentWorkByRep.set(row.assignee_rep_id, row.title)
      }
    }

    const checkInByRep = new Map<string, string | null>(
      teamDay.reps.map((rep) => [rep.repId, rep.checkInAt]),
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
      // Pass the canonical availability state through verbatim. Collapsing
      // ON_LEAVE/OFFLINE/CHECKED_OUT to AVAILABLE made leave invisible on Today.
      availabilityByRep: new Map(
        ((availabilityRows?.data ?? []) as Array<{ rep_id: string; state: string }>).map((row) => [
          row.rep_id,
          row.state,
        ]),
      ),
      currentWorkByRep,
      qualityFlagsByRep,
      checkInByRep,
    })

    // Bounded: the action queue never loads an unbounded task list.
    const tasks = taskRows.slice(0, 200).map((row) => toUnifiedTaskFromAssigned(row))
    const waitingByRep = new Map<string, number>()
    for (const task of tasks) {
      if (task.status === 'WAITING') {
        waitingByRep.set(task.assigneeRepId, (waitingByRep.get(task.assigneeRepId) ?? 0) + 1)
      }
    }

    // Trend window ends on the selected business date. One aggregate read,
    // reused from Team Performance; a failure degrades to null, never to zeros.
    const trendDays = range === 'week' ? 7 : range === 'month' ? 30 : 14
    const trendStart = businessDateRange(
      addDays(teamDay.businessDate, -(trendDays - 1)),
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
      ? Array.from({ length: trendDays }, (_, index) => {
          const day = addDays(teamDay.businessDate, -(trendDays - 1 - index))
          return (
            trend.find((point) => point.day === day) ?? { day, replies: 0, meetings: 0, tasks: 0 }
          )
        })
      : null
    const rangeTotals = (filledTrend ?? []).reduce(
      (acc, point) => ({
        replies: acc.replies + point.replies,
        meetings: acc.meetings + point.meetings,
        tasks: acc.tasks + point.tasks,
      }),
      { replies: 0, meetings: 0, tasks: 0 },
    )

    // Commercial window matches the period selector. Agreed/invoiced/collected
    // come from client_contracts via the canonical revenue service; proposals
    // from action events. A failure is surfaced as unavailable, not as zero.
    const commercialDays = range === 'week' ? 7 : range === 'month' ? 30 : 1
    const commercial = await loadCommercial(client, ctx.orgId, [...allowed], commercialDays)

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

    const activityTimeline = await loadActivityTimeline({
      client,
      orgId: ctx.orgId,
      repIds: [...allowed],
      start: today.start,
      end: today.end,
      timezone: teamDay.timezone,
    })

    // Drill-down records behind the follow-up metric. A failure degrades to
    // null; the count stays, the drawer says it could not load.
    const commitments = await getInboxCommitmentRows(client, {
      orgId: ctx.orgId,
      scopes: repScopes,
      limit: 120,
    }).catch(() => null)
    const commitmentRows = commitments?.rows ?? null
    // Staleness comes from the same canonical rows, so the drawer and the metric
    // can never disagree.
    if (commitments) {
      overview.staleFollowUps = commitments.stale
      overview.actionableFollowUps = Math.max(0, overview.commitments - commitments.stale)
    }

    return {
      data,
      overview,
      tasks,
      profiles: overview.profiles,
      reps: teamDay.reps.map((rep) => ({ id: rep.repId, name: rep.repName })),
      businessDate: teamDay.businessDate,
      trend: filledTrend,
      range,
      rangeTotals,
      organization,
      commercial,
      activityTimeline: activityTimeline
        ? { ...activityTimeline, businessDate: teamDay.businessDate }
        : null,
      commitmentRows,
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
      range,
      rangeTotals: { replies: 0, meetings: 0, tasks: 0 },
      organization: { requirement: 0, completed: 0, remaining: 0, available: false },
      commercial: { proposals: 0, agreed: 0, invoiced: 0, collected: 0, currency: null, windowDays: 1, available: false },
      activityTimeline: null,
      commitmentRows: null,
      error: true,
    }
  }
}

/**
 * Commercial outcomes for the owner dashboard, from the canonical revenue
 * authority (`client_contracts`) plus proposal action events. Agreed, invoiced
 * and collected are kept separate; a missing read degrades to `available:false`
 * rather than a fabricated zero.
 */
async function loadCommercial(
  client: Parameters<typeof revenueSummary>[0],
  orgId: string,
  repIds: string[],
  days: number,
): Promise<ManagerHomePayload['commercial']> {
  const empty = {
    proposals: 0,
    agreed: 0,
    invoiced: 0,
    collected: 0,
    currency: null,
    windowDays: days,
    available: false,
  }
  try {
    const [summary, proposalRes] = await Promise.all([
      revenueSummary(client, orgId, days),
      client
        .from('action_events')
        .select('id')
        .eq('organization_id', orgId)
        .in('actor_id', repIds)
        .in('action_type', ['UPWORK_PROPOSAL_PREPARED', 'UPWORK_APPLIED', 'UPWORK_APPLICATION_SUBMITTED'])
        .gte('occurred_at', new Date(Date.now() - days * 86_400_000).toISOString())
        .limit(1000),
    ])
    const allowed = new Set(repIds)
    const byRep = summary.byRep.filter((row) => allowed.has(row.repId))
    const currencyCounts = new Map<string, number>()
    for (const code of summary.currencies) currencyCounts.set(code, (currencyCounts.get(code) ?? 0) + 1)
    const currency = [...currencyCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
    return {
      proposals: (proposalRes.data ?? []).length,
      agreed: byRep.reduce((sum, row) => sum + row.contractValue, 0),
      invoiced: byRep.reduce((sum, row) => sum + row.invoicedValue, 0),
      collected: byRep.reduce((sum, row) => sum + row.collectedValue, 0),
      currency,
      windowDays: days,
      available: true,
    }
  } catch {
    return empty
  }
}

/** Timeline row → dashboard activity item. One mapping, no second projection. */
function timelineToActivityItem(row: TimelineRow): ManagerActivityItem {
  return {
    id: row.id,
    label: row.event,
    detail: row.company ?? row.leadLabel ?? row.result ?? '',
    occurredAt: row.at,
    href: row.href,
    actorId: row.actorRepId,
    actorName: row.actorName,
    profileName: row.profileName,
    channel: row.source,
    category: row.category,
    company: row.company,
  }
}
