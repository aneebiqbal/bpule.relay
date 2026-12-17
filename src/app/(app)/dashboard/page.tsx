import { createServerSupabase } from '@/lib/supabase/server'
import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth/current'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { buildRoleContext } from '@/lib/relay/role-intelligence'
import { buildRelayQueue } from '@/lib/relay/queue-engine'
import { rankNextActions, type NextBestAction } from '@/lib/relay/next-best-action'
import { getInboxCountsForRep, type InboxCounts } from '@/lib/operations/inbox-counts'
import { logRecommendation } from '@/lib/action-ledger'
import type { RelayTodayAction } from '@/lib/tasks/relay-today-action'
import type { RelayTaskKind } from '@/lib/domain/types'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import { V4RepHome } from '@/components/v4/v4-rep-home'
import { NextActionBanner } from '@/components/execution/next-action-banner'
import { V4ManagerHome } from '@/components/v4/v4-manager-home'
import { AdminDashboard } from '@/components/admin/admin-dashboard'
import { loadAdminDashboard } from '@/lib/admin/load-admin-dashboard'
import { loadManagerHomeTeam } from '@/lib/team/load-manager-home'
import { resolveOwnerTodayRange } from '@/lib/team/owner-today-range'
import { qualifyCanonicalScore, displayScoreForCanonical } from '@/lib/scoring/qualification'
import { resolveActiveWorkspace } from '@/lib/workspace/resolve-active-identity'
import {
  filterActionsByWorkspace,
  filterLeadsByWorkspace,
  sliceTargetSummaryForWorkspace,
  sumTargets,
} from '@/lib/rep-home/profile-scope'
import { actionDeepLink } from '@/lib/rep-home/action-presentation'
import { REP_V3_ACTIVITY_LIMIT } from '@/lib/rep-home/v3-present'
import { buildProfilesToday } from '@/lib/rep-home/profile-completion'
import { upworkDailyAction } from '@/lib/daily-actions/project'
import { EMPTY_V9_QUEUE } from '@/lib/daily-actions/v9-queue'
import { loadV9TodayQueue } from '@/lib/daily-actions/v9-load'
import { catalogChannelLabels, catalogKeyLabels, loadActivityCatalog } from '@/lib/execution/activity-catalog'
import { loadTimeline } from '@/lib/operations/activity'
import type { OpenLeadFact } from '@/lib/team/admin-command-summary'
import { businessDateRange, currentInstant, orgDate, addDays, isOrgWorkingDay, weekdayOfDate } from '@/lib/org-clock'
import type { OperatingPolicy } from '@/lib/org-clock'
import { getRepDailyActivity, buildActivityTrendPoints, type DailyActivity } from '@/lib/performance/activity-model'
import { teamTasksTrendSql } from '@/lib/analytics/aggregates'
import { REP_TREND_SERIES } from '@/lib/rep-home/v3-present'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { perfTrace } from '@/lib/perf-trace'

export const dynamic = 'force-dynamic'

export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await perfTrace('auth:getCurrentUser', () => getCurrentUser())
  if (!user) redirect('/login')
  const authCtx = await perfTrace('auth:getAuthContext', () => getAuthContext())
  if (!authCtx) redirect('/login')
  // Computed server-side in the org operating timezone so SSR and the client agree.
  const policy = await loadOperatingPolicy(user.organization.id)
  const timeZone = policy.timezone
  const greeting = greetingFor(timeZone)
  // Epoch captured once per request: the action projection must not differ
  // between the server render and hydration.
  const renderedAt = Date.now()
  const sp = await searchParams

  if (authCtx.isAdmin && !authCtx.isOwner) {
    // Admin-only engineering/operations console. Owners land on Today, the
    // consolidated 30-second team brief, and reach Admin from the utility nav.
    const dashboard = await loadAdminDashboard(sp)
    return <AdminDashboard data={dashboard} />
  }

  if (authCtx.isManager || authCtx.isOwner) {
    // Personal work is profile-scoped; team payload is managed-team scope —
    // never filter team metrics by the manager's active sending profile.
    const dateParam = typeof sp.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : undefined
    const rangeParam = resolveOwnerTodayRange(sp.range)
    const [repData, teamResult] = await Promise.all([
      loadRepWorkspaceData(user.rep.id),
      loadManagerHomeTeam({ date: dateParam, range: rangeParam }),
    ])

    return (
      <Suspense fallback={<DashboardShellSkeleton />}>
        <div className="space-y-6">
          <V4ManagerHome
            personal={repData}
            team={teamResult.data}
            error={teamResult.error}
            greeting={greeting}
            timeZone={timeZone}
            overview={teamResult.overview}
            reps={teamResult.reps}
            businessDate={teamResult.businessDate}
            trend={teamResult.trend}
            range={teamResult.range}
            rangeTotals={teamResult.rangeTotals}
            organization={teamResult.organization}
            commercial={teamResult.commercial}
            activityTimeline={teamResult.activityTimeline}
            commitmentRows={teamResult.commitmentRows}
            now={renderedAt}
          />
        </div>
      </Suspense>
    )
  }

  const repData = await loadRepWorkspaceData(user.rep.id)

  return (
    <Suspense fallback={<DashboardShellSkeleton />}>
      <div className="space-y-5">
        <NextActionBanner />
        <V4RepHome
          data={repData}
          role={user.rep.role}
          greeting={greeting}
          now={renderedAt}
        />
      </div>
    </Suspense>
  )
}

function greetingFor(timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date())
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24
  if (h < 12) return 'morning'
  if (h < 17) return 'afternoon'
  return 'evening'
}


async function loadRepWorkspaceData(repId: string): Promise<RepWorkspaceData> {
  const user = await getCurrentUser()
  if (!user || user.rep.id !== repId) {
    throw new Error('Not signed in')
  }

  const store = await perfTrace('rep:createScoutStore', () => createScoutStore())
  // Read-only composition: collapse the repeated lead-list reads described below.
  store.beginReadOnlySnapshot()

  const { getDailyWorkspace } = await import('@/lib/auth/workspace')
  // Workspace resolution and the dashboard batch are independent; running them
  // serially added the full workspace cost on top of the batch every request.
  // `getDailyWorkspace` is request-cached, so `loadRepDay` still shares it.
  const [workspaceResult, dashboardResult] = await Promise.all([
    perfTrace('rep:workspace', () => Promise.all([
      perfTrace('rep:getDailyWorkspace', () => getDailyWorkspace()),
      perfTrace('rep:resolveActiveWorkspace', () => resolveActiveWorkspace()),
    ])),
    perfTrace('rep:dashboard-batch', () => Promise.all([
      perfTrace('rep:getTodayDashboard', () => store.getTodayDashboard()),
      // Optional sections must not take the page down: an empty queue still
      // renders header, metrics and pipeline pulse.
      perfTrace('rep:getRelayQueueData', () =>
        store.getRelayQueueData().catch(() => ({
          conversations: new Map(),
          messagesByLead: new Map(),
          messagesByJob: new Map(),
          assignedProfiles: [],
        })),
      ),
      // The canonical rep day. `getDailyWorkspace` is request-cached, so this
      // shares the same identities/targets/accountability load as `workspace`.
      perfTrace('rep:loadRepDay', () => import('@/lib/rep-day/load').then((m) => m.loadRepDay())),
    ])),
  ])
  const [workspace, activeWorkspace] = workspaceResult
  const [dash, relayData, repDay] = dashboardResult

  // The dashboard is the rep's whole day, not one sending profile: scoping these
  // by the active workspace meant forgetting to switch profiles showed no work.
  const scopedLeads = filterLeadsByWorkspace(dash.mine?.queue ?? [], null)
  const scopedFollowups = dash.followupsDue.filter((row) =>
    filterLeadsByWorkspace([row.lead], null).length > 0,
  )
  const leadsById = new Map(scopedLeads.map((lead) => [lead.id, lead]))

  const roleContext = buildRoleContext(user.rep, user.organization)
  // One suppression read feeds both the queue and the ranking layer, so the
  // raw-lead fallback in rankNextActions can never bypass it.
  const suppressedLeadIds = await perfTrace('rep:suppressedLeadIds', () =>
    store.getSuppressedLeadIds().catch(() => new Set<string>()))
  const queue = buildRelayQueue({
    roleContext,
    queueData: dash.mine ? { ...dash.mine, queue: scopedLeads } : dash.mine,
    followupsDue: scopedFollowups,
    upwork: dash.upwork,
    conversations: relayData.conversations,
    messagesByLead: relayData.messagesByLead,
    messagesByJob: relayData.messagesByJob,
    assignedProfiles: relayData.assignedProfiles,
    allReps: undefined,
    allLeads: [],
    suppressedLeadIds,
  })

  const { filterQueueByRole } = await import('@/lib/relay/queue-engine')
  const visibleTasks = filterQueueByRole(queue, roleContext.role)

  const profilesPulled = await perfTrace('rep:countProfilesPulled', () =>
    countProfilesPulled(user.organization.id, user.rep.id).catch(() => 0))
  const [referredLeads, recentLeads, allUpworkJobs, activityRows] = await perfTrace('rep:secondary-batch', () => Promise.all([
    store.getReferredLeads(user.rep.id),
    store.getRecentLeads(user.rep.id, 5),
    store.listUpworkJobs().catch(() => []),
    // Canonical operational timeline — same authority as the Activity Center.
    // The demo store has no direct client, so this stays optional there.
    (async () => {
      try {
        return await loadTimeline(store.getSupabaseClient(), {
          orgId: user.organization.id,
          repIds: [user.rep.id],
          limit: REP_V3_ACTIVITY_LIMIT,
        })
      } catch {
        return []
      }
    })(),
  ]))
  const upworkApplications = await store.listUpworkApplications({ repIds: [user.rep.id] }).catch(() => [])
  const applicationByJob = new Map(upworkApplications.map((a) => [a.jobId, a]))
  // APPLIED jobs stay eligible: a due follow-up is real work, and the
  // projection derives it. Filtering them out here made that branch
  // unreachable, so Upwork follow-ups never reached the Rep Home.
  const upworkApplyJobs = allUpworkJobs.filter((j) => j.verdict === 'apply').slice(0, 12)
  const upworkDetails = await Promise.all(upworkApplyJobs.map((j) => store.getUpworkJob(j.id))).catch(() => [])
  const upworkJobs = upworkApplyJobs.map((j, index) => {
    const application = applicationByJob.get(j.id)
    const detail = upworkDetails[index]
    const followUps = (detail?.messages ?? [])
      .filter((m) => m.type === 'followup' && m.direction !== 'inbound' && (m.sentAt ?? m.createdAt))
      .map((m) => m.sentAt ?? m.createdAt)
      .sort()
    return {
      id: j.id,
      title: j.title,
      company: j.clientName ?? j.tags[0] ?? 'Client',
      canonicalScore: j.score,
      fitScore: j.score,
      status: j.status,
      submittedAt: application?.submittedAt ?? null,
      firstReplyAt: application?.firstReplyAt ?? null,
      followUpCount: followUps.length,
      followUps,
    }
  }).filter((job) => upworkDailyAction(job, Date.now()) !== null).slice(0, 3)

  // Attach the canonical person to every identity lane so Rep Today can group
  // by professional profile without parsing a display string.
  const personIds = [
    ...new Set(
      workspace.identities
        .map((identity) => identity.personId)
        .filter((id): id is string => Boolean(id)),
    ),
  ]
  const personNameById = new Map<string, string>()
  if (personIds.length > 0) {
    const { data: personRows } = await store
      .getSupabaseClient()
      .from('profiles')
      .select('id, display_name, full_name')
      .in('id', personIds)
      .limit(200)
    for (const row of (personRows ?? []) as Array<{
      id: string
      display_name: string | null
      full_name: string | null
    }>) {
      personNameById.set(row.id, row.display_name ?? row.full_name ?? '')
    }
  }
  const personByIdentity = new Map(
    workspace.identities.map((identity) => [identity.revenueIdentityId, identity]),
  )
  const identityRows = sliceTargetSummaryForWorkspace(workspace.targetSummary.byIdentity, null).map((row) => {
    const identity = personByIdentity.get(row.revenueIdentityId)
    const personId = identity?.personId ?? null
    return {
      ...row,
      personId,
      personName: personId ? (personNameById.get(personId) ?? null) : null,
    }
  })
  // Every operator's combined completion for the same identities, so a shared
  // plan reads as the profile's progress rather than one rep's private target.
  // Also loads this rep's allocated share, when the admin set one.
  const profileTotalsByIdentity = await (async () => {
    try {
      const identityIds = identityRows.map((row) => row.revenueIdentityId)
      if (identityIds.length === 0) {
        return {
          byIdentity: new Map<string, number>(),
          byActivity: new Map<string, number>(),
          allocations: new Map<string, number>(),
        }
      }
      const planKeyById = new Map<string, { identityId: string; activityType: string }>()
      for (const row of identityRows) {
        for (const target of row.targets) {
          if (target.targetId) {
            planKeyById.set(target.targetId, {
              identityId: row.revenueIdentityId,
              activityType: target.activityType,
            })
          }
        }
      }
      const [accountabilityRes, allocationRes] = await Promise.all([
        store
          .getSupabaseClient()
          .from('daily_accountability')
          .select('revenue_identity_id, activity_type, completed_count')
          .eq('organization_id', user.organization.id)
          .eq('target_date', workspace.businessDate)
          .in('revenue_identity_id', identityIds)
          .limit(2000),
        planKeyById.size > 0
          ? store
              .getSupabaseClient()
              .from('daily_plan_allocations')
              .select('plan_id, target_count')
              .eq('organization_id', user.organization.id)
              .eq('rep_id', user.rep.id)
              .eq('active', true)
              .in('plan_id', [...planKeyById.keys()])
              .limit(500)
          : Promise.resolve({ data: [], error: null }),
      ])
      const byIdentity = new Map<string, number>()
      const byActivity = new Map<string, number>()
      for (const row of (accountabilityRes.data ?? []) as Array<{ revenue_identity_id: string; activity_type: string; completed_count: number }>) {
        byIdentity.set(row.revenue_identity_id, (byIdentity.get(row.revenue_identity_id) ?? 0) + row.completed_count)
        const key = `${row.revenue_identity_id}:${row.activity_type}`
        byActivity.set(key, (byActivity.get(key) ?? 0) + row.completed_count)
      }
      const allocations = new Map<string, number>()
      if (!allocationRes.error) {
        for (const row of (allocationRes.data ?? []) as Array<{ plan_id: string; target_count: number }>) {
          const key = planKeyById.get(row.plan_id)
          if (!key) continue
          const laneKey = `${key.identityId}:${key.activityType}`
          allocations.set(laneKey, (allocations.get(laneKey) ?? 0) + row.target_count)
        }
      }
      return { byIdentity, byActivity, allocations }
    } catch {
      return {
        byIdentity: new Map<string, number>(),
        byActivity: new Map<string, number>(),
        allocations: new Map<string, number>(),
      }
    }
  })()
  const scopedTargets = sumTargets(identityRows)
  const totalTarget = scopedTargets.totalTarget
  const totalRemaining = scopedTargets.totalRemaining
  const completionDone = scopedTargets.totalCompleted

  // Derive resume work: leads with drafts started but not yet sent
  const resumeWork = recentLeads
    .filter((l) => {
      const hasDraft = (l as any).messages?.some((m: any) => m.draftText && !m.sentText)
      const isTerminal = l.status === 'won' || l.status === 'lost' || l.status === 'dead'
      return hasDraft && !isTerminal
    })
    .slice(0, 3)
    .map((l) => ({
      id: l.id,
      company: l.company,
      contactName: (l as any).contactName ?? null,
      lastAction: (l as any).messages?.find((m: any) => m.draftText && !m.sentText)?.type ?? 'draft',
      state: (l as any).status === 'new' ? 'Draft started' : 'In progress',
    }))

  // Canonical ranking via next-best-action.ts — single source of truth
  // Use role-filtered queue so reps don't see admin tasks
  const filteredQueue: typeof queue = {
    ...queue,
    tasks: visibleTasks,
    summary: {
      total: visibleTasks.length,
      urgent: visibleTasks.filter(t => t.priority === 'urgent').length,
      byKind: queue.summary.byKind,
    },
  }
  const rankedActions = rankNextActions({
    queue: filteredQueue,
    leads: scopedLeads,
    messagesByLead: relayData.messagesByLead,
    suppressedLeadIds,
  })

  // Apply live conversation override — active conversations supersede cold prospect score
  const { evaluateLiveOpportunity } = await import('@/lib/relay/live-opportunity')
  // The full canonical action list. The Today KPI card and the section lists both
  // read this, so they cannot disagree (REL-QA-003/004).
  const allActionsRaw: RelayTodayAction[] = rankedActions.map((nba) => {
    const action = nbaToRelayAction(nbaToActionKind, workspace, activeWorkspace)(nba)

    // Check if this lead has an active live conversation that should override
    const leadId = action.id.replace(/^(reply-|followup-|highfit-|opportunity-|connection-dm-)/, '')
    const messages = (relayData.messagesByLead.get(leadId) ?? []).map((m: {
      direction?: 'inbound' | 'outbound' | null
      sentText?: string | null
      sentAt?: string | null
    }) => ({
      direction: m.direction ?? 'outbound',
      sentText: m.sentText,
      sentAt: m.sentAt,
    }))
    const lead = scopedLeads.find(l => l.id === leadId)

    if (lead && messages.length > 0) {
      const liveState = evaluateLiveOpportunity({
        leadId,
        messages,
        initialAction: action.humanAction,
        initialScore: lead.canonicalScore ?? lead.score ?? 0,
      })

      // A canonical progression action is the more specific truth (a meeting
      // request is still a reply, but "reply now" would hide the coordination
      // job). Never let the generic live override flatten it.
      const isProgression =
        action.humanAction === 'MEETING_COORDINATION' || action.humanAction === 'OPPORTUNITY_ASSESSMENT'
      if (!isProgression && liveState.supersedesInitialScore && liveState.liveAction === 'REPLY_NOW') {
        action.priority = 'urgent'
        action.humanAction = 'REPLY_NOW'
        action.whatHappened = liveState.reason
      }
    }

    return action
  })

  const allActions = filterActionsByWorkspace(allActionsRaw, leadsById, null).map((action) => ({
    ...action,
    href: actionDeepLink(action),
  }))
  const actions = allActions.slice(0, 10)

  // Canonical Inbox counts over the rep's executable profiles. Rep Home and
  // /chats read the same authority, so the header metric and the queue agree.
  const inboxCounts: InboxCounts = await perfTrace('rep:inboxCounts', () =>
    getInboxCountsForRep(store.getSupabaseClient(), {
      orgId: user.organization.id,
      repId: user.rep.id,
      executableIdentities: workspace.identities.map((identity) => ({
        id: identity.revenueIdentityId,
        profileId: identity.profileId,
      })),
      coveredIdentityIds: workspace.identities
        .filter((identity) => identity.access === 'coverage')
        .map((identity) => identity.revenueIdentityId),
    }).catch(() => ({ needsReply: 0, waitingOnClient: 0, followups: 0, all: 0, staleFollowups: 0 })),
  )

  const authCtx = await perfTrace('rep:getAuthContext', () => getAuthContext())
  let unifiedTasks: import('@/lib/tasks/types').UnifiedTask[] = []
  if (authCtx) {
    const { loadUnifiedTasks } = await import('@/lib/tasks/load-unified-tasks')
    unifiedTasks = await perfTrace('rep:unifiedTasks', () =>
      loadUnifiedTasks({
        auth: authCtx,
        derivedActions: allActions,
        forRepId: user.rep.id,
        includeCompleted: false,
      }).catch(() => []),
    )
  }

  // Canonical meetings / wins today (src/lib/sales/meetings.ts) — same events
  // Manager Home, Admin Home, Rep 360 and Team Performance count.
  const outcomeEvents = user.organization?.id
    ? await perfTrace('rep:outcomeEventsToday', () =>
        countOutcomeEventsToday(user.organization.id, user.rep.id).catch(() => null))
    : null

  // Dashboard visuals. Each optional read degrades on its own — a failed
  // heatmap or trend never takes metrics, attention or the action list down.
  let activityDaily: DailyActivity[] | null = null
  let tasksTrend: Map<string, number> | null = null
  let tasksCompletedToday: number | null = null
  let targetWindows: RepWorkspaceData['targetWindows'] = null
  let coverage: RepWorkspaceData['coverage'] = undefined
  if (user.organization?.id) {
    // Coverage is optional: a failure must never take the rep's Today down.
    coverage = await perfTrace('rep:coverage', () =>
      import('@/lib/coverage/load').then((m) =>
        m.loadRepCoverage(user.organization.id, user.rep.id).catch(() => null),
      ))
  }
  if (user.organization?.id) {
    const policy = await perfTrace('rep:operatingPolicy', () =>
      loadOperatingPolicy(user.organization.id).catch(() => null))
    if (policy) {
      const businessDate = orgDate(currentInstant(), policy.timezone, policy.dailyResetTime)
      const dayRange = businessDateRange(businessDate, policy.timezone, policy.dailyResetTime)
      const trendStart = businessDateRange(addDays(businessDate, -29), policy.timezone, policy.dailyResetTime).start
      const [daily, tasksByDay] = await perfTrace('rep:visual-batch', () => Promise.all([
        perfTrace('rep:activityDaily', () =>
          loadRepActivityDaily(user.organization.id, user.rep.id, businessDate, policy.timezone).catch(() => null)),
        perfTrace('rep:tasksTrend', () =>
          loadRepTasksTrend(user.organization.id, [user.rep.id], trendStart, dayRange.end, policy.timezone).catch(() => null)),
      ]))
      activityDaily = daily
      tasksTrend = tasksByDay
      tasksCompletedToday = tasksByDay ? (tasksByDay.get(businessDate) ?? 0) : null
      targetWindows = await perfTrace('rep:targetWindows', () =>
        loadRepTargetWindows({
          orgId: user.organization.id,
          repId: user.rep.id,
          dailyDone: completionDone,
          dailyTarget: totalTarget,
          businessDate,
          policy,
        }).catch(() => null))
    }
  }

  // Log recommendations for observability (non-blocking)
  if (actions.length > 0 && user.organization?.id) {
    Promise.all(actions.slice(0, 5).map(action =>
      logRecommendation({
        orgId: user.organization.id,
        repId: user.rep.id,
        leadId: action.id.startsWith('reply-') || action.id.startsWith('followup-') ? action.id.replace(/^(reply-|followup-|highfit-|opportunity-|connection-dm-)/, '') : null,
        action: action.humanAction,
        priority: action.priority === 'urgent' ? 90 : action.priority === 'high' ? 70 : action.priority === 'medium' ? 50 : 30,
        reason: action.whatHappened,
      })
    )).catch(() => { /* observability failure is non-fatal */ })
  }

  const pipelineLeads: OpenLeadFact[] = scopedLeads.map((lead) => ({
    id: lead.id,
    company: lead.company,
    status: lead.status,
    ownerRepId: lead.ownerRepId,
    ownerName: null,
    revenueIdentityId: lead.revenueIdentityId ?? null,
    canonicalScore: lead.canonicalScore ?? null,
    updatedAt: lead.createdAt ?? null,
    lastOutboundAt: null,
  }))

  const catalog = await loadActivityCatalog(store.getSupabaseClient()).catch(() => ({
    channels: [],
    definitions: [],
    aliases: [],
  }))
  const activityLabels = catalogKeyLabels(catalog)
  const activityLabelMap = Object.fromEntries(
    Object.entries(activityLabels).map(([key, value]) => [key, value.label]),
  )
  // Registry-backed channel names: a configured channel renders its own name,
  // never the legacy "Other" fallback.
  const channelLabelMap = catalogChannelLabels(catalog)
  // V9 queue slice (dossiers + onboarding); a read failure must not take Today down.
  const v9Queue = await loadV9TodayQueue(
    store.getSupabaseClient(),
    user.organization.id,
    user.rep.id,
  ).catch(() => EMPTY_V9_QUEUE)

  // Completed activities with their origin (manual vs system) for the Rep
  // surface. Optional: a read failure must not take Today down.
  const dayRange = businessDateRange(workspace.businessDate, workspace.policy.timezone, workspace.policy.dailyResetTime)
  const completedActivities = await perfTrace('rep:completedActivities', () =>
    import('@/lib/rep-day/completed-activities').then((m) =>
      m.loadRepCompletedActivities(store.getSupabaseClient(), {
        orgId: user.organization.id,
        repId: user.rep.id,
        businessDate: workspace.businessDate,
        start: dayRange.start,
        end: dayRange.end,
      }).catch(() => []),
    ))

  const optimization = await perfTrace('rep:optimization', () =>
    import('@/lib/operations/profile-optimization').then((m) =>
      m.loadRepOptimization(store.getSupabaseClient(), user.organization.id, repId).catch(() => []),
    ))

  return {
    rep: workspace.rep,
    optimization,
    activeWorkspace: activeWorkspace
      ? {
          id: activeWorkspace.id,
          identityName: activeWorkspace.identityName,
          title: activeWorkspace.title,
          channel: activeWorkspace.channel,
        }
      : null,
    repDay,
    coverage,
    v9: v9Queue,
    isWorkingDay: workspace.isWorkingDay,
    hasAssignments: workspace.hasAssignments,
    identities: identityRows,
    profilesToday: buildProfilesToday(
      workspace.identities,
      identityRows,
      workspace.workdayProgress,
      workspace.policy.warningThresholds,
      profileTotalsByIdentity.byIdentity,
      profileTotalsByIdentity.byActivity,
      profileTotalsByIdentity.allocations,
      activityLabelMap,
      channelLabelMap,
    ),
    activityLabels: activityLabelMap,
    channelLabels: channelLabelMap,
    targetSummary: {
      ...workspace.targetSummary,
      totalTarget: scopedTargets.totalTarget,
      totalCompleted: scopedTargets.totalCompleted,
      totalRemaining: scopedTargets.totalRemaining,
      byIdentity: identityRows,
    },
    day: {
      ...workspace.day,
      repliesWaiting: inboxCounts.needsReply,
      waitingOnClient: inboxCounts.waitingOnClient,
      followUpsDue: inboxCounts.followups,
      totalRemaining: workspace.targetSummary.totalRemaining + inboxCounts.needsReply + inboxCounts.followups,
      isComplete: workspace.targetSummary.totalRemaining === 0 && inboxCounts.needsReply === 0 && inboxCounts.followups === 0,
    },
    allActions,
    unifiedTasks,
    outcomeEvents,
    nextAction: actions[0] ?? null,
    upNext: actions.slice(1),
    notifications: [],
    profilesPulled,
    referredLeads: referredLeads.map(l => ({
      id: l.id,
      company: l.company,
      score: l.score,
      canonicalScore: l.canonicalScore ?? null,
      displayQualification: l.displayQualification ?? null,
      displayIntelligenceVersion: l.displayIntelligenceVersion ?? null,
      referredAt: l.referralAt ?? null,
    })),
    recentLeads: recentLeads.map(l => ({
      id: l.id,
      company: l.company,
      score: l.score,
      canonicalScore: l.canonicalScore ?? null,
      displayQualification: l.displayQualification ?? null,
      displayIntelligenceVersion: l.displayIntelligenceVersion ?? null,
      createdAt: l.createdAt,
    })),
    upworkJobs,
    completion: { done: completionDone, remaining: totalRemaining },
    resumeWork: resumeWork.map(r => ({
      id: r.id,
      company: r.company,
      contactName: r.contactName,
      lastAction: r.lastAction,
      state: r.state,
    })),
    signalFeed: buildSignalFeedFromActionEvents(dash, recentLeads),
    activity: activityRows,
    completedActivities,
    activityDaily,
    tasksCompletedToday,
    targetWindows,
    trendPoints:
      activityDaily && tasksTrend
        ? buildActivityTrendPoints(activityDaily, tasksTrend, REP_TREND_SERIES)
        : null,
    pipelineLeads,
  }
}

/**
 * Today's executed events for this rep, counted with the same rule as Team
 * Performance, Admin Home and Reports (aggregateMetrics): drafts, generated
 * copy and failed sends never count; meetings / wins are outcome events.
 */
async function countOutcomeEventsToday(orgId: string, repId: string): Promise<RepWorkspaceData['outcomeEvents']> {
  try {
    const supabase = await createServerSupabase()
    const policy = await loadOperatingPolicy(orgId)
    const businessDate = orgDate(currentInstant(), policy.timezone, policy.dailyResetTime)
    const { start, end } = businessDateRange(businessDate, policy.timezone, policy.dailyResetTime)
    const { aggregateMetrics, PERFORMANCE_ACTION_TYPES } = await import('@/lib/operations/performance')
    const { data, error } = await supabase
      .from('action_events')
      .select('actor_id, action_type, execution_status, lead_id')
      .eq('organization_id', orgId)
      .eq('actor_id', repId)
      .in('action_type', PERFORMANCE_ACTION_TYPES)
      .gte('occurred_at', start)
      .lt('occurred_at', end)
      .limit(2000)
    if (error) return null
    const m = aggregateMetrics(data ?? [])
    return { meetings: m.meetings, wins: m.wins, connections: m.connections, repliesSent: m.repliesSent, proposals: m.proposals }
  } catch {
    return null
  }
}

async function countProfilesPulled(orgId: string, repId: string): Promise<number> {
  try {
    const supabase = await createServerSupabase()
    // Operating policy timezone is the only authority for the business day.
    const policy = await loadOperatingPolicy(orgId)
    const businessDate = orgDate(currentInstant(), policy.timezone, policy.dailyResetTime)
    const { start, end } = businessDateRange(businessDate, policy.timezone, policy.dailyResetTime)
    const { count } = await supabase
      .from('extraction_runs')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId)
      .eq('rep_id', repId)
      .gte('created_at', start)
      .lt('created_at', end)
    return count ?? 0
  } catch {
    return 0
  }
}

const ACTIVITY_WEEKS = 12
const ACTIVITY_DAYS = ACTIVITY_WEEKS * 7

/**
 * Twelve weeks of canonical daily activity for the Rep heatmap and trend.
 * One grouped aggregate per load; the day drilldown is never requested here.
 */
async function loadRepActivityDaily(
  orgId: string,
  repId: string,
  businessDate: string,
  timezone: string,
): Promise<DailyActivity[]> {
  const start = businessDateRange(addDays(businessDate, -(ACTIVITY_DAYS - 1)), timezone).start
  const end = businessDateRange(businessDate, timezone).end
  const supabase = await createServerSupabase()
  const result = await getRepDailyActivity({
    repId,
    orgId,
    startDate: new Date(start),
    endDate: new Date(end),
    timezone,
    supabase,
  })
  return result.daily
}

/** Assigned-task completions per day — one aggregate, reused by the trend. */
async function loadRepTasksTrend(
  orgId: string,
  repIds: string[],
  start: string,
  end: string,
  timezone: string,
): Promise<Map<string, number>> {
  const supabase = await createServerSupabase()
  if (supabase.provider !== 'neon' || !supabase.raw) return new Map()
  const { sql, params } = teamTasksTrendSql({ orgId, repIds, start, end, timezone })
  const res = await supabase.raw<{ day: string; tasks: number }[]>(sql, params)
  if (res.error || !Array.isArray(res.data)) return new Map()
  return new Map(res.data.map((row) => [String(row.day), Number(row.tasks)]))
}

/**
 * Target windows for the Rep progress visual. Only the daily goal is stored;
 * weekly and monthly goals are the daily target × elapsed working days and are
 * labelled as derived in the UI.
 */
async function loadRepTargetWindows(args: {
  orgId: string
  repId: string
  dailyDone: number
  dailyTarget: number
  businessDate: string
  policy: OperatingPolicy
}): Promise<NonNullable<RepWorkspaceData['targetWindows']>> {
  const weekStart = startOfBusinessWeek(args.businessDate)
  const monthStart = `${args.businessDate.slice(0, 8)}01`
  const supabase = await createServerSupabase()
  const { data } = await supabase
    .from('daily_accountability')
    .select('completed_count, target_date')
    .eq('organization_id', args.orgId)
    .eq('rep_id', args.repId)
    .gte('target_date', monthStart)
    .lte('target_date', args.businessDate)
    .limit(500)

  let weeklyDone: number | null = null
  let monthlyDone: number | null = null
  if (data && data.length > 0) {
    weeklyDone = 0
    monthlyDone = 0
    for (const row of data) {
      const n = Number((row.completed_count as number | null) ?? 0)
      monthlyDone += n
      if ((row.target_date as string) >= weekStart) weeklyDone += n
    }
  }

  return {
    dailyDone: args.dailyDone,
    dailyTarget: args.dailyTarget,
    weeklyDone,
    weeklyWorkingDays: workingDaysBetween(weekStart, args.businessDate, args.policy),
    monthlyDone,
    monthlyWorkingDays: workingDaysBetween(monthStart, args.businessDate, args.policy),
  }
}

function startOfBusinessWeek(date: string): string {
  const weekday = weekdayOfDate(date) // 0 = Sunday
  return addDays(date, weekday === 0 ? -6 : -(weekday - 1))
}

function workingDaysBetween(start: string, end: string, policy: OperatingPolicy): number {
  let count = 0
  for (let cursor = start; cursor <= end; cursor = addDays(cursor, 1)) {
    if (isOrgWorkingDay(policy, cursor)) count++
  }
  return count
}

/**
 * Maps canonical NextBestAction to RelayTaskKind for UI compatibility.
 * Preserves existing kind values that BdDailyDesk / DoThisNext / UpNext expect.
 */
function nbaToActionKind(action: NextBestAction['action']): RelayTaskKind {
  switch (action) {
    case 'REPLY_NOW': return 'reply_needed'
    case 'SEND_CONNECTION': return 'connection_dm_due'
    case 'SEND_FIRST_DM': return 'connection_dm_due'
    case 'SEND_FOLLOWUP': return 'followup_due'
    case 'RESEARCH': return 'high_fit_lead'
    case 'REVIEW_REFERRAL': return 'admin_review'
    case 'APPLY_UPWORK': return 'job_worth_apply'
    case 'RESUME_DRAFT': return 'proposal_ready'
    case 'MEETING_COORDINATION': return 'meeting_coordination'
    case 'OPPORTUNITY_ASSESSMENT': return 'opportunity_assessment'
    case 'WAIT': return 'lead_going_cold'
    default: return 'new_opportunity'
  }
}

/**
 * Maps a NextBestAction to the RelayTodayAction format consumed by BdDailyDesk.
 * No new state model — pure presentation mapping over canonical ranking.
 */
function nbaToRelayAction(
  toKind: typeof nbaToActionKind,
  workspace: { identities: Array<{ identityName: string; title: string | null; channel: string | null }> },
  activeWorkspace: { identityName: string; title: string | null; channel: string } | null,
) {
  return (nba: NextBestAction): RelayTodayAction => ({
    id: nba.leadId ?? nba.jobId ?? 'unknown',
    kind: toKind(nba.action),
    priority: nba.priority >= 80 ? 'urgent' as const : nba.priority >= 60 ? 'high' as const : nba.priority >= 40 ? 'medium' as const : 'low' as const,
    title: nba.title,
    subtitle: nba.subtitle,
    href: nba.leadId ? `/leads/${nba.leadId}` : nba.jobId ? `/upwork/${nba.jobId}` : '/dashboard',
    whatHappened: nba.reason,
    whyItMatters: nba.reason,
    whyLines: [nba.reason],
    prepared: null,
    humanAction: nba.action,
    createdAt: nba.dueAt ?? new Date().toISOString(),
    fitScore: null,
    identity: {
      id: null,
      name: activeWorkspace?.identityName ?? workspace.identities[0]?.identityName ?? '',
      title: activeWorkspace?.title ?? workspace.identities[0]?.title ?? null,
      channel: activeWorkspace?.channel ?? workspace.identities[0]?.channel ?? null,
    },
    proof: null,
    inbound: nba.channel === 'INBOUND',
  })
}

/**
 * Build signal feed items from recent leads with high scores.
 * Uses stored intelligence to surface meaningful changes.
 */
function buildSignalFeedFromActionEvents(
  dash: { followupsDue: { lead: { id: string; company: string; contactName?: string | null; canonicalScore?: number | null } }[] },
  recentLeads: Array<{ id: string; company: string; canonicalScore?: number | null; createdAt: string }>,
) {
  // The canonical band decides what "high-value" means; the label is the
  // band's own label, never a local threshold.
  const items = recentLeads
    .filter((l) => l.canonicalScore != null && ['STRONG', 'WORTH_PURSUING'].includes(qualifyCanonicalScore(l.canonicalScore).qualification))
    .slice(0, 3)
    .map((l, i) => {
      const band = qualifyCanonicalScore(l.canonicalScore ?? 0)
      return {
        id: `feed-${l.id}`,
        leadId: l.id,
        company: l.company,
        contactName: null,
        title: `${band.label} (${displayScoreForCanonical(l.canonicalScore ?? 0)}/10)`,
        detail: `Canonical ${l.canonicalScore}/100 — ${band.label.toLowerCase()}`,
        severity: 'notable' as const,
        type: 'OTHER_VERIFIED_EVENT' as const,
        createdAt: l.createdAt,
        rankScore: (l.canonicalScore ?? 0) * (1 - i * 0.1),
        cta: 'Review',
      }
    })
  return items
}

function DashboardShellSkeleton() {
  return (
    <div className="space-y-6 pb-8">
      <header className="space-y-2">
        <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-stone">Your Relay / Today</p>
        <div className="h-8 w-72 max-w-full rounded bg-bone" />
        <div className="h-3.5 w-64 max-w-full rounded bg-bone" />
      </header>
      <div className="srf-console srf-console-edge hero-console-pulse overflow-hidden p-5 sm:p-6">
        <div className="h-3 w-16 rounded bg-bone" />
        <div className="mt-4 h-7 w-80 max-w-full rounded bg-bone" />
        <div className="mt-2 h-3.5 w-64 max-w-full rounded bg-bone" />
        <div className="mt-4 h-24 w-full rounded bg-bone" />
      </div>
      <section className="space-y-3">
        <div className="h-3 w-24 rounded bg-bone" />
        <div className="overflow-hidden rounded border border-line bg-bone-raised">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3 border-b border-line/70 px-3 py-3 last:border-b-0">
              <span className="w-7 text-mono-medium text-[11px] text-stone">{String(i + 1).padStart(2, '0')}</span>
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-3.5 w-40 max-w-full rounded bg-bone" />
                <div className="h-3 w-56 max-w-full rounded bg-bone" />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
