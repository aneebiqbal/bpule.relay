import { assignableReps, getPeopleDirectory, type OpsPageContext } from '@/lib/operations/page-context'
import { loadTeamDay } from '@/lib/rep-day/team'
import { loadCoverageFacts, loadCoveragePlan } from '@/lib/coverage/load'
import { loadDailyPlanProgress } from '@/lib/targets/load-plan-progress'
import { getOrganizationDailySummary, getRepProgressForRange } from '@/lib/execution/accountability'
import { loadCanonicalProfileAssignments } from '@/lib/profiles/canonical'
import { loadTimeline } from '@/lib/operations/activity'
import { effectiveRepIds } from '@/lib/operations/scope'
import { businessDateRange, currentInstant } from '@/lib/org-clock'
import { listAssignedTaskRows } from '@/lib/tasks/assigned-tasks'
import { listTaskTemplates, type TaskTemplateRow } from '@/lib/tasks/assignment'
import type { UnifiedTaskPriority, UnifiedTaskStatus } from '@/lib/tasks/types'
import { listDossiers } from '@/lib/opportunities/service'
import { activityLabel } from '@/lib/accountability/default-targets'
import { catalogChannelLabels, loadActivityCatalog } from '@/lib/execution/activity-catalog'
import {
  attachChannelTasks,
  buildTeamOverview,
  canPerformTeamAction,
  deriveCommandCenter,
  type CommandCenterData,
  type CommandProfileFact,
  type TeamOverview,
} from './command-center'
import type { CoverageStatus } from '@/lib/coverage/engine'
import { loadQualityWorkspace, parseQualityFilters } from '@/lib/quality/directory'
import type { TeamPeriod } from '@/lib/team/team-period'

/**
 * Load the Team Command Center in bounded, batched reads.
 *
 * Every source is a canonical contract already used by another surface, so the
 * command center cannot invent a number the rest of the product disagrees with.
 * Unassigned profiles and pending acknowledgements are read directly instead of
 * re-running the whole profile directory (which would repeat `loadTeamLive`).
 */
export async function loadTeamCommandCenter(ctx: OpsPageContext, period?: TeamPeriod): Promise<CommandCenterData> {
  const [directory, team, facts, canonical, acknowledgementRows] = await Promise.all([
    getPeopleDirectory(),
    loadTeamDay(period ? { date: period.businessDate } : {}),
    loadCoverageFacts(ctx.auth.orgId, { client: ctx.client }),
    loadCanonicalProfileAssignments(ctx.auth.orgId, { client: ctx.client }),
    ctx.client
      .from('responsibility_acknowledgements')
      .select('profile_id, rep_id')
      .eq('organization_id', ctx.auth.orgId)
      .is('acknowledged_at', null)
      .in('subject', ['PRIMARY', 'OPERATOR'])
      .limit(2000),
  ])
  if (acknowledgementRows.error) throw acknowledgementRows.error

  const pendingByProfile = new Map<string, string[]>()
  for (const row of (acknowledgementRows.data ?? []) as Array<{ profile_id: string; rep_id: string }>) {
    const list = pendingByProfile.get(row.profile_id) ?? []
    if (!list.includes(row.rep_id)) list.push(row.rep_id)
    pendingByProfile.set(row.profile_id, list)
  }
  const nameByProfileId = new Map(canonical.profiles.map((profile) => [profile.profileId, profile.profileName]))
  const channelsByProfileId = new Map(canonical.profiles.map((profile) => [profile.profileId, profile.channels]))
  const profiles: CommandProfileFact[] = [...pendingByProfile.entries()].map(([profileId, repIds]) => ({
    profileId,
    profileName: nameByProfileId.get(profileId) ?? 'Profile',
    channels: channelsByProfileId.get(profileId) ?? [],
    pendingAcknowledgementRepIds: repIds,
  }))

  const [plan, progress, timeline, accountability] = await Promise.all([
    loadCoveragePlan(ctx.auth.orgId, { client: ctx.client }, facts),
    loadDailyPlanProgress(ctx.client, {
      orgId: ctx.auth.orgId,
      businessDate: team.businessDate,
    }),
    loadTimeline(ctx.client, {
      orgId: ctx.auth.orgId,
      repIds: effectiveRepIds(ctx.scope, {}),
      start: businessDateRange(period?.start ?? team.businessDate, team.timezone, team.dailyResetTime).start,
      end: businessDateRange(period?.end ?? team.businessDate, team.timezone, team.dailyResetTime).end,
      limit: 50,
    }).catch(() => null),
    getOrganizationDailySummary(ctx.client, {
      orgId: ctx.auth.orgId,
      businessDate: team.businessDate,
    }).catch(() => null),
  ])

  // Exact ledger events behind today's contributions, so a channel segment can
  // reveal the records rather than restate a count. Absent on ledgers that did
  // not record source ids; the lanes still render.
  const sourceEventIds = [
    ...new Set(progress.flatMap((row) => row.contributions.flatMap((entry) => entry.sourceEventIds ?? []))),
  ]
  const eventsById = new Map<string, { id: string; actionType: string; occurredAt: string }>()
  if (sourceEventIds.length > 0) {
    const eventRows = await ctx.client
      .from('action_events')
      .select('id, action_type, occurred_at')
      .eq('organization_id', ctx.auth.orgId)
      .in('id', sourceEventIds.slice(0, 2000))
      .limit(2000)
    if (!eventRows.error) {
      for (const row of (eventRows.data ?? []) as Array<{ id: string; action_type: string; occurred_at: string }>) {
        eventsById.set(row.id, { id: row.id, actionType: row.action_type, occurredAt: row.occurred_at })
      }
    }
  }

  return deriveCommandCenter({
    businessDate: team.businessDate,
    timezone: team.timezone,
    isWorkingDay: team.isWorkingDay,
    team,
    directory,
    plan,
    progress,
    canonical,
    profiles,
    timeline,
    repNameById: new Map(directory.rows.map((row) => [row.repId, row.repName])),
    accountability: accountability ?? undefined,
    eventsById,
  })
}

/* ------------------------------------------------------------------ *
 * V15 Team workspace — one payload for the three tabs.
 * ------------------------------------------------------------------ */

export interface TeamProfileChannel {
  identityId: string
  channel: string
  /** Canonical channel reference; wins over the legacy enum for naming. */
  channelId?: string | null
  name: string
  status: string
  /** Canonical plan progress for this channel identity today. */
  target: number
  completed: number
}

export interface TeamProfileLane {
  planId: string
  activityType: string
  label: string
  targetCount: number
  completedCount: number
}

export interface TeamProfileRow {
  id: string
  name: string
  role: string | null
  company: string | null
  url: string | null
  platform: string
  archived: boolean
  channels: TeamProfileChannel[]
  primary: { repId: string; name: string } | null
  operators: Array<{ repId: string; name: string }>
  backups: Array<{ repId: string; name: string }>
  coverageStatus: CoverageStatus | 'NONE'
  target: number
  completed: number
  remaining: number
  lanes: TeamProfileLane[]
}

export interface TeamTaskRow {
  id: string
  title: string
  description: string | null
  kind: string
  priority: UnifiedTaskPriority
  status: UnifiedTaskStatus
  dueAt: string | null
  overdue: boolean
  assignee: { repId: string; name: string }
  profileId: string | null
  profileName: string | null
  identityId: string | null
  channel: string | null
  createdAt: string
}

/**
 * Message-quality summary for the Team workspace — the same authority as
 * `/team/quality`, reduced to the facts a manager scans. No second feedback
 * system and no invented quality score.
 */
export interface TeamQualitySummary {
  openFlags: number
  totalFlags: number
  reviewedCount: number
  /** Messages in the reviewable set (bounded fetch), not a total mailbox. */
  total: number
  /** Share of the most recent fetched messages that carry a review decision. */
  reviewedCoveragePct: number | null
  weekly: Array<{ week: string; flagged: number; reviewed: number }>
  /** Most recent reviewable messages, for "review now" drill-downs. */
  rows: Array<{ id: string; repId: string | null; repName: string | null; company: string; channel: string; flagged: boolean; reviewed: boolean; href: string }>
  unavailable: boolean
}

export interface TeamWorkspaceData {
  center: CommandCenterData
  profiles: TeamProfileRow[]
  tasks: TeamTaskRow[]
  overview: TeamOverview
  quality: TeamQualitySummary | null
  /** Selected reporting period. */
  period: TeamPeriod
  /** Completed target units per rep over the selected period (range aggregate). */
  progressByRep: Record<string, number>
  /** Canonical commercial contribution per rep (contracts owned by that rep). */
  commercialByRep: Record<string, { wins: number; agreed: number; collected: number; currency: string }>
  options: {
    reps: Array<{ id: string; name: string }>
    profiles: Array<{ id: string; name: string }>
    identities: Array<{ id: string; profileId: string; channel: string; channelId?: string | null; name: string }>
    /** Roster active flag per rep; absent means active (legacy rows). */
    activeByRep: Record<string, boolean>
  }
  permissions: {
    isOwner: boolean
    canManagePeople: boolean
    canManageProfiles: boolean
    canAssign: boolean
    canManageTargets: boolean
    canManageTasks: boolean
  }
  /** The signed-in rep, so a roster action can skip the self row. */
  currentRepId: string
  /** Reusable task templates, for copying a shape onto another profile. */
  templates: TaskTemplateRow[]
  /** Registry channel id/slug → configured name, so Team never folds a custom channel into "Other". */
  channelLabels: Record<string, string>
}

/**
 * Load the whole Team workspace in one request: the command center (People +
 * overview), the profile directory (Profiles) and assigned work (Work).
 *
 * Every figure is a canonical contract already used elsewhere — the workspace
 * never recomputes a number the rest of the product would disagree with.
 */
export async function loadTeamWorkspace(ctx: OpsPageContext, period?: TeamPeriod): Promise<TeamWorkspaceData> {
  const center = await loadTeamCommandCenter(ctx, period)
  const canonical = center.canonical ?? null
  const progress = center.progress ?? []

  const [reps, repActiveRows, profileRows, identityRows, planRows, taskRows, dossiers, templateRows, contractRows] = await Promise.all([
    assignableReps(ctx),
    ctx.client.from('reps').select('id, active').eq('organization_id', ctx.auth.orgId).limit(2000),
    ctx.client
      .from('profiles')
      .select('id, display_name, full_name, label, current_role, company, profile_url, platform, archived_at')
      .eq('organization_id', ctx.auth.orgId)
      .limit(2000),
    ctx.client
      .from('revenue_identities')
      .select('id, profile_id, channel, channel_id, identity_name, status')
      .eq('organization_id', ctx.auth.orgId)
      .limit(5000),
    ctx.client
      .from('daily_target_plans')
      .select('id, revenue_identity_id, activity_type, target_count, active')
      .eq('organization_id', ctx.auth.orgId)
      .eq('active', true)
      .limit(5000),
    listAssignedTaskRows(ctx.client, ctx.auth, { includeCompleted: false }).catch(() => []),
    listDossiers(ctx.client, ctx.auth.orgId, { status: 'OPEN', limit: 500 }).catch(() => []),
    canPerformTeamAction(
      {
        isOwner: ctx.auth.isOwner,
        isAdmin: ctx.auth.isAdmin,
        isManager: ctx.auth.isManager,
        capabilities: ctx.auth.capabilities,
      },
      'task.create',
    )
      ? listTaskTemplates(ctx.client, ctx.auth).catch(() => [])
      : Promise.resolve([]),
    // Commercial contribution is the canonical contract authority, attributed
    // by owner rep. Never summed with the Upwork OS outcome ledger.
    ctx.client
      .from('client_contracts')
      .select('owner_rep_id, status, budget_earned, collected_amount, invoiced_amount, budget_currency')
      .eq('organization_id', ctx.auth.orgId)
      .limit(2000),
  ])

  const repNameById = new Map([
    ...center.directory.rows.map((row) => [row.repId, row.repName] as const),
    ...((reps ?? []).map((row) => [row.id, row.name] as const)),
  ])
  const progressByIdentity = new Map(progress.map((row) => [row.identityId, row]))
  const identityByProfile = new Map<string, TeamProfileChannel[]>()
  const identityById = new Map<string, { id: string; profileId: string; channel: string; channelId: string | null; name: string }>()
  for (const row of (identityRows.data ?? []) as Array<{
    id: string
    profile_id: string | null
    channel: string
    channel_id?: string | null
    identity_name: string
    status: string
  }>) {
    if (!row.profile_id) continue
    const planProgress = progressByIdentity.get(row.id)
    const entry = {
      identityId: row.id,
      channel: row.channel,
      channelId: row.channel_id ?? null,
      name: row.identity_name,
      status: row.status,
      target: planProgress?.target ?? 0,
      completed: planProgress?.completed ?? 0,
    }
    const list = identityByProfile.get(row.profile_id) ?? []
    list.push(entry)
    identityByProfile.set(row.profile_id, list)
    identityById.set(row.id, { id: row.id, profileId: row.profile_id, channel: row.channel, channelId: row.channel_id ?? null, name: row.identity_name })
  }

  const canonicalByProfile = new Map((canonical?.profiles ?? []).map((profile) => [profile.profileId, profile]))
  const coverageStatusByProfile = new Map<string, CoverageStatus>(
    center.coverage.profiles.map((profile) => [profile.profileId, profile.status]),
  )
  const plansByIdentity = new Map<string, Array<{ id: string; activityType: string; targetCount: number }>>()
  for (const row of (planRows.data ?? []) as Array<{
    id: string
    revenue_identity_id: string
    activity_type: string
    target_count: number
    active: boolean
  }>) {
    const list = plansByIdentity.get(row.revenue_identity_id) ?? []
    list.push({ id: row.id, activityType: row.activity_type, targetCount: row.target_count })
    plansByIdentity.set(row.revenue_identity_id, list)
  }

  const profiles: TeamProfileRow[] = (profileRows.data ?? [])
    .map((row) => {
      const channels = identityByProfile.get(row.id) ?? []
      const assignment = canonicalByProfile.get(row.id)
      const lanes: TeamProfileLane[] = []
      let target = 0
      let completed = 0
      for (const channel of channels) {
        const planProgress = progressByIdentity.get(channel.identityId)
        if (planProgress) {
          target += planProgress.target
          completed += planProgress.completed
        }
        const completedByActivity = new Map(
          (planProgress?.lanes ?? []).map((lane) => [lane.activityType, lane.completedCount]),
        )
        for (const plan of plansByIdentity.get(channel.identityId) ?? []) {
          lanes.push({
            planId: plan.id,
            activityType: plan.activityType,
            label: activityLabel(plan.activityType as never),
            targetCount: plan.targetCount,
            completedCount: completedByActivity.get(plan.activityType) ?? 0,
          })
        }
      }
      return {
        id: row.id,
        name: (row.display_name ?? row.full_name ?? row.label ?? 'Unnamed profile') as string,
        role: (row.current_role as string | null) ?? null,
        company: (row.company as string | null) ?? null,
        url: (row.profile_url as string | null) ?? null,
        platform: (row.platform as string) ?? 'other',
        archived: Boolean(row.archived_at),
        channels,
        primary: assignment?.primaryRepId
          ? { repId: assignment.primaryRepId, name: assignment.primaryRepName ?? repNameById.get(assignment.primaryRepId) ?? 'Unknown' }
          : null,
        operators: (assignment?.operators ?? []).map((seat) => ({
          repId: seat.repId,
          name: seat.repName || repNameById.get(seat.repId) || 'Unknown',
        })),
        backups: (assignment?.backups ?? []).map((seat) => ({
          repId: seat.repId,
          name: seat.repName || repNameById.get(seat.repId) || 'Unknown',
        })),
        coverageStatus: (coverageStatusByProfile.get(row.id) ?? 'NONE') as CoverageStatus | 'NONE',
        target,
        completed,
        remaining: Math.max(0, target - completed),
        lanes,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))

  const profileNameById = new Map(profiles.map((profile) => [profile.id, profile.name]))
  const now = currentInstant().toISOString()
  const tasks: TeamTaskRow[] = (taskRows ?? []).map((row) => {
    const identity = row.revenue_identity_id ? identityById.get(row.revenue_identity_id) : null
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      kind: row.kind,
      priority: row.priority,
      status: row.status,
      dueAt: row.due_at,
      overdue: Boolean(row.due_at && row.due_at < now && row.status !== 'DONE' && row.status !== 'CANCELLED'),
      assignee: { repId: row.assignee_rep_id, name: repNameById.get(row.assignee_rep_id) ?? 'Unknown' },
      profileId: row.profile_id,
      profileName: row.profile_id ? profileNameById.get(row.profile_id) ?? null : null,
      identityId: row.revenue_identity_id,
      channel: identity?.channel ?? null,
      createdAt: row.created_at,
    }
  })

  // Each channel segment now carries the rep's open tasks on that identity, so a
  // click reveals the actual work instead of only a link away.
  center.channelProgressByRep = attachChannelTasks(
    center.channelProgressByRep,
    tasks.map((task) => ({
      assigneeRepId: task.assignee.repId,
      revenueIdentityId: task.identityId,
      id: task.id,
      title: task.title,
      status: task.status,
      dueAt: task.dueAt,
      overdue: task.overdue,
    })),
  )

  // Commercial contribution per rep from the canonical contract authority.
  const commercialByRep: Record<string, { wins: number; agreed: number; collected: number; currency: string }> = {}
  if (!contractRows.error) {
    for (const row of (contractRows.data ?? []) as Array<{
      owner_rep_id: string | null
      budget_earned: number | null
      collected_amount: number | null
      invoiced_amount: number | null
      budget_currency: string | null
    }>) {
      if (!row.owner_rep_id) continue
      const entry = commercialByRep[row.owner_rep_id] ?? {
        wins: 0,
        agreed: 0,
        collected: 0,
        currency: row.budget_currency || 'USD',
      }
      entry.wins += 1
      entry.agreed += Number(row.budget_earned ?? 0)
      entry.collected += Number(row.collected_amount ?? 0)
      commercialByRep[row.owner_rep_id] = entry
    }
  }

  const overview = buildTeamOverview({
    summary: center.summary,
    coverage: center.coverage,
    matrix: center.matrix,
    tasks: tasks.map((task) => ({ status: task.status, overdue: task.overdue })),
    followUpsOverdue: center.directory.rows.reduce((sum, row) => sum + row.followUpsOverdue, 0),
    opportunities: dossiers.length,
  })

  const actor = {
    isOwner: ctx.auth.isOwner,
    isAdmin: ctx.auth.isAdmin,
    isManager: ctx.auth.isManager,
    capabilities: ctx.auth.capabilities,
  }

  // Message quality is the canonical `/team/quality` authority, reduced to a
  // bounded summary. A failed read degrades to null; nothing is shown as zero.
  const quality = await loadQualityWorkspace(ctx.client, ctx.auth, ctx.scope, {
    ...parseQualityFilters({}),
    from: period?.start ?? null,
    to: period?.end ?? null,
    limit: 30,
  })
    .then((payload) => {
      const reviewed = payload.rows.length
      return {
        openFlags: payload.intelligence.openCount,
        totalFlags: payload.intelligence.flagsTotal,
        reviewedCount: payload.intelligence.reviewedCount,
        total: payload.total,
        reviewedCoveragePct: reviewed > 0 ? Math.round((payload.rows.filter((row) => row.reviewed).length / reviewed) * 100) : null,
        weekly: payload.intelligence.weekly,
        rows: payload.rows.slice(0, 5).map((row) => ({
          id: row.id,
          repId: row.repId,
          repName: row.repName,
          company: row.leadCompany,
          channel: row.channel,
          flagged: row.flagged,
          reviewed: row.reviewed,
          href: row.href,
        })),
        unavailable: payload.unavailable,
      }
    })
    .catch(() => null)

  // Completed target units per rep over the selected period. Same canonical
  // ledger as Today's completion; a range sum, never a day snapshot.
  const progressByRep = period && period.start !== period.end
    ? await getRepProgressForRange(ctx.client, { orgId: ctx.auth.orgId, start: period.start, end: period.end }).catch(() => ({}))
    : {}

  return {
    center,
    profiles,
    tasks,
    overview,
    period: period ?? {
      key: 'today',
      label: 'Today',
      start: center.businessDate,
      end: center.businessDate,
      businessDate: center.businessDate,
      isCurrent: true,
    },
    progressByRep,
    commercialByRep,
    quality,
    options: {
      reps: (reps ?? []).map((row) => ({ id: row.id, name: row.name })),
      profiles: profiles.map((profile) => ({ id: profile.id, name: profile.name })),
      identities: [...identityById.values()],
      activeByRep: Object.fromEntries(
        ((repActiveRows.data ?? []) as Array<{ id: string; active: boolean }>).map((row) => [row.id, row.active !== false]),
      ),
    },
    permissions: {
      isOwner: ctx.auth.isOwner,
      canManagePeople: canPerformTeamAction(actor, 'person.invite'),
      canManageProfiles: canPerformTeamAction(actor, 'profile.create'),
      canAssign: canPerformTeamAction(actor, 'profile.assign'),
      canManageTargets: canPerformTeamAction(actor, 'target.edit'),
      canManageTasks: canPerformTeamAction(actor, 'task.create'),
    },
    currentRepId: ctx.auth.repId,
    templates: templateRows,
    channelLabels: catalogChannelLabels(
      await loadActivityCatalog(ctx.client).catch(() => ({ channels: [], definitions: [], aliases: [] })),
    ),
  }
}
