import Link from 'next/link'
import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { Skeleton } from '@/components/ui/skeleton'
import { InlineError, LinkTabs, MetricStrip, RepStatusBadge } from '@/components/operations/ops-primitives'
import { InterventionMenu } from '@/components/operations/intervention-menu'
import { AssignTaskButton } from '@/components/operations/assign-task-button'
import { RequestUpdateButton } from '@/components/operations/request-update-button'
import { WorkflowActions } from '@/components/execution/workflow-actions'
import { assignableReps, getPeopleDirectory, getPerformance, requireTeamContext, type OpsPageContext } from '@/lib/operations/page-context'
import { canInterveneOnRep, repInScope } from '@/lib/operations/scope'
import { parseOpsFilters, rangeWindow, type OpsFilters as Filters } from '@/lib/operations/filters'
import { loadRepBasics, type RepBasics } from '@/lib/operations/rep-360'
import { currentInstant, orgDate } from '@/lib/org-clock'
import { loadTimeline } from '@/lib/operations/activity'
import { EXECUTION_EVENT_TYPES } from '@/lib/analytics/aggregates'
import { formatRelativeTime } from '@/lib/ui/time'
import { createServerSupabase } from '@/lib/supabase/server'
import { getRepDailyActivity } from '@/lib/performance/activity-model'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { canPerformTeamAction } from '@/lib/team/command-center'
import { loadRepCapacity, type RepCapacityProjection } from '@/lib/execution/capacity-projection'
import type { AvailabilityState } from '@/lib/coverage/engine'
import { listManagerFeedback, FEEDBACK_CATEGORY_LABELS } from '@/lib/relay/feedback'
import { retrieveCommunicationPreferences } from '@/lib/relay/learning'
import { listTrainingProgress } from '@/lib/training/service'
import { normalizeChannel } from '@/lib/profiles/channel'
import { RepOverview } from '@/components/team/rep-360-overview'
import { RepWork } from '@/components/team/rep-360-work'
import { RepProfiles } from '@/components/team/rep-360-profiles'
import { RepPerformance } from '@/components/team/rep-360-performance'
import { RepMessages, type RepMessageRow } from '@/components/team/rep-360-messages'
import { RepQuality } from '@/components/team/rep-360-quality'
import { RepScheduleAccess } from '@/components/team/rep-360-schedule-access'
import { loadRepOperatingPlan } from '@/lib/operations/rep-operating-plan'
import { personNameFromProfile } from '@/lib/profiles/person-name'

export const dynamic = 'force-dynamic'

const TABS = ['overview', 'work', 'profiles', 'performance', 'messages', 'quality', 'schedule'] as const
type Tab = (typeof TABS)[number]
const TAB_LABEL: Record<Tab, string> = {
  overview: 'Overview',
  work: 'Work',
  profiles: 'Profiles',
  performance: 'Performance',
  messages: 'Messages',
  quality: 'Quality & feedback',
  schedule: 'Schedule & access',
}

/** Retired sections resolve to their canonical replacement. */
const LEGACY_TAB: Record<string, Tab> = {
  activity: 'performance',
  management: 'profiles',
  leads: 'work',
  targets: 'performance',
  profiles_old: 'profiles',
}

function resolveRepTab(raw: string | null | undefined): Tab {
  if (!raw) return 'overview'
  if (LEGACY_TAB[raw]) return LEGACY_TAB[raw]
  if ((TABS as readonly string[]).includes(raw)) return raw as Tab
  return 'overview'
}

/**
 * Rep 360 — one employee's whole operational picture: overview, work, profiles,
 * performance, messages, quality & feedback, and schedule & access. Data loads
 * per section; every figure comes from a canonical loader.
 */
export default async function Rep360Page({
  params,
  searchParams,
}: {
  params: Promise<{ repId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const [{ repId }, sp] = await Promise.all([params, searchParams])
  const ctx = await requireTeamContext()
  // Out-of-scope rep ids are indistinguishable from unknown ones.
  if (!repInScope(ctx.scope, repId)) notFound()
  const basics = await loadRepBasics(ctx.client, ctx.auth, repId)
  if (!basics) notFound()

  const filters = parseOpsFilters(sp)
  const tab = resolveRepTab(filters.tab)
  const canAssign = canInterveneOnRep(ctx.scope, repId)
  const reps = canAssign ? await assignableReps(ctx) : []
  const base = `/team/${repId}`
  const activeProfile = basics.identities[0] ?? null

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="text-[12px] text-stone">
            <Link href="/team" className="hover:text-ink">
              Team
            </Link>
            <span aria-hidden="true"> / </span>
            <span>{basics.name}</span>
          </nav>
          <h1 className="mt-1 text-[24px] font-medium tracking-[-0.01em] text-ink">{basics.name}</h1>
          <p className="mt-0.5 text-[13px] text-graphite">
            {[activeProfile?.title, basics.teams.map((t) => t.name).join(', ') || null].filter(Boolean).join(' · ') || 'No team'}
          </p>
          <p className="mt-1 text-[13px] text-graphite">
            Working as{' '}
            {activeProfile ? (
              <span className="text-ink">{activeProfile.name}</span>
            ) : (
              <span className="text-status-warning">No profile assigned</span>
            )}
            <Suspense fallback={null}>
              <HeaderStatus repId={repId} />
              <Suspense fallback={null}>
                <LastActivity orgId={ctx.auth.orgId} repId={repId} />
              </Suspense>
            </Suspense>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canAssign && <AssignTaskButton reps={reps} defaultAssigneeId={repId} />}
          <Link
            href={`${base}?tab=profiles`}
            className="inline-flex h-8 items-center rounded-lg border border-line bg-bone px-2.5 text-[13px] text-ink transition-colors hover:bg-bone-raised"
          >
            Profiles
          </Link>
          <Link
            href={ctx.auth.isAdmin || ctx.auth.isOwner ? '/admin/targets' : '/team/performance?view=targets'}
            className="inline-flex h-8 items-center rounded-lg border border-line bg-bone px-2.5 text-[13px] text-ink transition-colors hover:bg-bone-raised"
          >
            Edit targets
          </Link>
          <Link
            href={`/chats?rep=${repId}`}
            className="inline-flex h-8 items-center rounded-lg border border-line bg-bone px-2.5 text-[13px] text-ink transition-colors hover:bg-bone-raised"
          >
            Open Inbox
          </Link>
          <Link
            href={`${base}?tab=work`}
            className="inline-flex h-8 items-center rounded-lg border border-line bg-bone px-2.5 text-[13px] text-ink transition-colors hover:bg-bone-raised"
          >
            Open work
          </Link>
          {canAssign && <WorkflowActions repId={repId} only={['coaching']} />}
          {canAssign && <RequestUpdateButton reps={reps} defaultAssigneeId={repId} />}
          <InterventionMenu repId={repId} reps={reps} canAssign={canAssign} notesAnchor={tab === 'overview' ? '#notes' : `${base}?tab=overview#notes`} />
        </div>
      </header>

      <Suspense fallback={<Skeleton className="h-[62px] w-full rounded-lg" />}>
        <RepMetrics repId={repId} />
      </Suspense>

      <LinkTabs
        label="Rep sections"
        active={tab}
        wrap
        tabs={TABS.map((t) => ({ value: t, label: TAB_LABEL[t], href: t === 'overview' ? base : `${base}?tab=${t}` }))}
      />

      <Suspense key={`${tab}:${JSON.stringify(sp)}`} fallback={<TabSkeleton />}>
        {tab === 'overview' && <RepOverview ctx={ctx} basics={basics} canAssign={canAssign} />}
        {tab === 'work' && (
          <RepWork
            ctx={ctx}
            repId={repId}
            reps={reps}
            canAssign={canAssign}
            view={typeof sp.view === 'string' ? sp.view : null}
            sp={sp}
            leadScope={ctx.leadScope}
          />
        )}
        {tab === 'profiles' && <RepProfilesSection ctx={ctx} basics={basics} />}
        {tab === 'performance' && <RepPerformanceSection ctx={ctx} repId={repId} filters={filters} />}
        {tab === 'messages' && <RepMessagesSection ctx={ctx} repId={repId} repName={basics.name} />}
        {tab === 'quality' && <RepQualitySection ctx={ctx} repId={repId} repName={basics.name} />}
        {tab === 'schedule' && <RepScheduleSection ctx={ctx} basics={basics} />}
      </Suspense>
    </div>
  )
}

function TabSkeleton() {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-9 w-full rounded-lg" />
      <Skeleton className="h-40 w-full rounded-lg" />
    </div>
  )
}

async function HeaderStatus({ repId }: { repId: string }) {
  const directory = await getPeopleDirectory().catch(() => null)
  const row = directory?.rows.find((r) => r.repId === repId)
  if (!row) return null
  return (
    <span className="ml-2 inline-flex flex-wrap align-middle items-center gap-2">
      <span className="text-[12px] text-graphite">
        Working today · {row.completedToday} / {row.totalTarget ?? 0} completed
        {row.totalTarget ? ` · ${Math.max(0, row.totalTarget - row.completedToday)} remaining` : ''}
      </span>
      <span className="sr-only">Status:</span>
      <RepStatusBadge status={row.status} />
    </span>
  )
}

async function RepMetrics({ repId }: { repId: string }) {
  const week = rangeWindow('7d')
  const [directory, perf] = await Promise.all([
    getPeopleDirectory().catch(() => null),
    getPerformance(repId, week.start, week.end, null, null).catch(() => null),
  ])
  const row = directory?.rows.find((r) => r.repId === repId) ?? null
  if (!row && !perf) return <InlineError>Metrics could not be loaded.</InlineError>
  const base = `/team/${repId}`
  return (
    <MetricStrip
      metrics={[
        { label: 'Completed today', value: row?.completedToday ?? '—', href: `${base}?tab=performance&range=today` },
        { label: 'Replies waiting', value: row?.repliesWaiting ?? '—', href: `/chats?rep=${repId}`, tone: row?.repliesWaiting ? 'attention' : 'default' },
        { label: 'Follow-ups due', value: row?.followUpsOverdue ?? '—', href: `/chats?rep=${repId}` },
        { label: 'Tasks overdue', value: row?.overdueTasks ?? '—', href: `${base}?tab=work&view=overdue`, tone: row?.overdueTasks ? 'critical' : 'default' },
        { label: 'Meetings · 7d', value: perf?.totals.meetings ?? '—', href: `${base}?tab=performance&event=MEETING_BOOKED&range=7d` },
        { label: 'Proposals · 7d', value: perf?.totals.proposals ?? '—', href: `${base}?tab=performance&event=UPWORK_PROPOSAL_PREPARED&range=7d` },
        { label: 'Wins · 7d', value: perf?.totals.wins ?? '—', href: `${base}?tab=performance&event=CLIENT_WON&range=7d` },
        { label: 'Target today', value: row ? `${Math.round(row.targetPct)}%` : '—', href: `/admin/command/${repId}` },
      ]}
    />
  )
}

/** Last rep-attributable action, so "when did they last do something" is visible. */
async function LastActivity({ orgId, repId }: { orgId: string; repId: string }) {
  const client = await createServerSupabase()
  const { data } = await client
    .from('action_events')
    .select('action_type, occurred_at')
    .eq('organization_id', orgId)
    .eq('actor_id', repId)
    .in('action_type', EXECUTION_EVENT_TYPES)
    .order('occurred_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!data) return null
  const label = String(data.action_type).replace(/_/g, ' ').toLowerCase()
  return (
    <span className="ml-2 inline-flex align-middle items-center gap-1 text-[12px] text-graphite">
      · Last activity <span className="text-ink">{label}</span>
      <span suppressHydrationWarning>{formatRelativeTime(String(data.occurred_at), Date.now())}</span>
    </span>
  )
}

async function loadAssignableIdentities(ctx: OpsPageContext) {
  const identityRows = await ctx.client
    .from('revenue_identities')
    .select('id, profile_id, identity_name, channel, person_key, status')
    .eq('organization_id', ctx.auth.orgId)
    .eq('status', 'active')
    .limit(500)
  if (identityRows.error) return []
  const rows = (identityRows.data ?? []) as Array<Record<string, unknown>>
  const personKeys = [
    ...new Set(
      rows
        .map((row) => (row.person_key as string | null) ?? (row.profile_id as string | null))
        .filter((id): id is string => Boolean(id)),
    ),
  ]
  const personRows = personKeys.length
    ? await ctx.client
        .from('profiles')
        .select('id, display_name, full_name, label')
        .eq('organization_id', ctx.auth.orgId)
        .in('id', personKeys)
        .limit(200)
    : { data: [] as Array<Record<string, unknown>>, error: null }
  const personNameById = new Map(
    (personRows.data ?? []).map((row) => [row.id as string, personNameFromProfile(row)]),
  )
  return rows.map((row) => {
    const profileId = (row.profile_id as string | null) ?? null
    const personKey = (row.person_key as string | null) ?? profileId ?? (row.id as string)
    return {
      id: row.id as string,
      identityName: (row.identity_name as string) ?? 'Unnamed',
      channel: normalizeChannel(row.channel as string | null),
      profileId,
      personKey,
      personName: personNameById.get(personKey) ?? (row.identity_name as string) ?? 'Unnamed',
      primaryRepId: null,
      primaryRepName: null,
    }
  })
}

async function RepProfilesSection({ ctx, basics }: { ctx: OpsPageContext; basics: RepBasics }) {
  const canManage = canPerformTeamAction(
    { isOwner: ctx.auth.isOwner, isAdmin: ctx.auth.isAdmin, isManager: ctx.auth.isManager, capabilities: ctx.auth.capabilities },
    'profile.assign',
  )
  const [plan, assignable] = await Promise.all([
    loadRepOperatingPlan(ctx.client, { orgId: ctx.auth.orgId, repId: basics.id, repName: basics.name }).catch(() => null),
    loadAssignableIdentities(ctx).catch(() => []),
  ])
  // The operating plan is canonical for who works which channel; fall back to it
  // when the legacy identity_assignment read shows nothing (and vice-versa).
  const identities =
    basics.identities.length > 0
      ? basics.identities
      : (plan?.responsibilities ?? []).map((row) => ({
          id: row.identityId,
          name: row.identityName,
          channel: row.channel,
          profileId: row.profileId,
        }))
  return (
    <RepProfiles
      repId={basics.id}
      identities={identities}
      plan={plan}
      assignable={assignable}
      canManage={canManage}
    />
  )
}

async function RepPerformanceSection({ ctx, repId, filters }: { ctx: OpsPageContext; repId: string; filters: Filters }) {
  const policy = await loadOperatingPolicy(ctx.auth.orgId)
  const today = rangeWindow('today', new Date(), policy)
  const week = rangeWindow('7d', new Date(), policy)
  const selected = filters.range === 'today' ? today : rangeWindow(filters.range, new Date(), policy)
  const directory = await getPeopleDirectory().catch(() => null)
  const row = directory?.rows.find((r) => r.repId === repId) ?? null
  const heatmapEnd = new Date()
  heatmapEnd.setHours(23, 59, 59, 999)
  const heatmapStart = new Date()
  heatmapStart.setDate(heatmapStart.getDate() - 84)
  heatmapStart.setHours(0, 0, 0, 0)
  const [todayPerf, weekPerf, windowPerf, timeline, activity] = await Promise.all([
    getPerformance(repId, today.start, today.end, null, null).catch(() => null),
    getPerformance(repId, week.start, week.end, null, null).catch(() => null),
    getPerformance(repId, selected.start, selected.end, null, null).catch(() => null),
    loadTimeline(ctx.client, {
      orgId: ctx.auth.orgId,
      repIds: [repId],
      start: selected.start,
      end: selected.end,
      event: filters.event,
      limit: 200,
    }).catch(() => null),
    getRepDailyActivity({
      repId,
      orgId: ctx.auth.orgId,
      startDate: heatmapStart,
      endDate: heatmapEnd,
      timezone: policy.timezone,
      supabase: await createServerSupabase(),
      includeEventsForDate: null,
    }).catch(() => null),
  ])
  if (!todayPerf || !weekPerf || !windowPerf) return <InlineError>Performance could not be loaded.</InlineError>
  return (
    <RepPerformance
      repId={repId}
      filters={filters}
      today={todayPerf}
      week={weekPerf}
      window={windowPerf}
      timeline={timeline}
      heatmap={activity}
      timezone={policy.timezone}
      target={
        row
          ? { completedToday: row.completedToday, totalTarget: row.totalTarget ?? 0, targetPct: row.targetPct }
          : null
      }
    />
  )
}

async function RepMessagesSection({ ctx, repId, repName }: { ctx: OpsPageContext; repId: string; repName: string }) {
  const res = await ctx.client
    .from('messages')
    .select('id, lead_id, type, draft_text, sent_text, sent_at, created_at, send_disposition, sender_profile_id')
    .eq('organization_id', ctx.auth.orgId)
    .eq('rep_id', repId)
    .eq('direction', 'outbound')
    .order('created_at', { ascending: false })
    .limit(200)
  if (res.error) return <InlineError>Messages could not be loaded.</InlineError>
  const rows = (res.data ?? []) as Array<Record<string, unknown>>
  const leadIds = [...new Set(rows.map((row) => String(row.lead_id)))]
  const profileIds = [...new Set(rows.map((row) => (row.sender_profile_id as string | null)).filter((id): id is string => Boolean(id)))]
  const [leads, profiles] = await Promise.all([
    leadIds.length
      ? ctx.client.from('leads').select('id, company').eq('organization_id', ctx.auth.orgId).in('id', leadIds).limit(200)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    profileIds.length
      ? ctx.client.from('profiles').select('id, platform').eq('organization_id', ctx.auth.orgId).in('id', profileIds).limit(200)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
  ])
  const leadById = new Map((leads.data ?? []).map((row) => [String(row.id), String(row.company ?? 'Unknown lead')]))
  const platformById = new Map((profiles.data ?? []).map((row) => [String(row.id), String(row.platform ?? '')]))
  const messages: RepMessageRow[] = rows.map((row) => {
    const type = String(row.type ?? 'message')
    const platform = platformById.get(String(row.sender_profile_id ?? '')) ?? ''
    const channel =
      type === 'upwork' ? 'upwork' : type === 'email' || platform === 'email' ? 'email' : type === 'dm' || type === 'connection' || type === 'reply' ? 'linkedin' : null
    return {
      id: String(row.id),
      leadId: String(row.lead_id),
      leadCompany: leadById.get(String(row.lead_id)) ?? 'Unknown lead',
      type,
      channel,
      state: row.sent_text ? ('sent' as const) : ('draft' as const),
      body: String(row.sent_text ?? row.draft_text ?? ''),
      sentAt: (row.sent_at as string | null) ?? null,
      createdAt: String(row.created_at ?? ''),
      sendDisposition: (row.send_disposition as string | null) ?? null,
    }
  })
  return <RepMessages rows={messages} repName={repName} />
}

async function RepQualitySection({ ctx, repId, repName }: { ctx: OpsPageContext; repId: string; repName: string }) {
  const [feedbackItems, preferences, training] = await Promise.all([
    listManagerFeedback(ctx.client, ctx.auth).catch(() => []),
    retrieveCommunicationPreferences(ctx.client, ctx.auth, {}).catch(() => []),
    listTrainingProgress(ctx.client, ctx.auth.orgId, repId).catch(() => []),
  ])
  return (
    <RepQuality
      repName={repName}
      feedback={feedbackItems.filter((item) => item.repId === repId)}
      corrections={preferences.map((row) => ({
        id: row.id,
        categoryLabel: FEEDBACK_CATEGORY_LABELS[row.category] ?? row.category,
        preference: row.preference,
      }))}
      training={training}
    />
  )
}

async function RepScheduleSection({ ctx, basics }: { ctx: OpsPageContext; basics: RepBasics }) {
  const policy = await loadOperatingPolicy(ctx.auth.orgId)
  const [capacityMap, roleRes, repRes, directory] = await Promise.all([
    loadRepCapacity(ctx.client, {
      orgId: ctx.auth.orgId,
      businessDate: orgDate(currentInstant(), policy.timezone, policy.dailyResetTime),
    }).catch(() => ({} as Record<string, RepCapacityProjection>)),
    ctx.client.from('organization_roles').select('person_id, role').eq('organization_id', ctx.auth.orgId).eq('person_id', basics.id).maybeSingle(),
    ctx.client.from('reps').select('id, active, role').eq('organization_id', ctx.auth.orgId).eq('id', basics.id).maybeSingle(),
    getPeopleDirectory().catch(() => null),
  ])
  const row = directory?.rows.find((r) => r.repId === basics.id) ?? null
  const canManagePeople = canPerformTeamAction(
    { isOwner: ctx.auth.isOwner, isAdmin: ctx.auth.isAdmin, isManager: ctx.auth.isManager, capabilities: ctx.auth.capabilities },
    'person.invite',
  )
  return (
    <RepScheduleAccess
      repId={basics.id}
      repName={basics.name}
      policy={{
        timezone: policy.timezone,
        workdayStart: policy.workdayStart,
        workdayEnd: policy.workdayEnd,
        workingDays: policy.workingDays,
        dailyResetTime: policy.dailyResetTime,
        holidays: policy.holidays,
      }}
      capacity={(capacityMap as Record<string, RepCapacityProjection>)[basics.id] ?? null}
      availability={(row?.availability as AvailabilityState | null) ?? null}
      orgRole={((roleRes.data as { role?: string } | null)?.role as string | null) ?? null}
      repRole={((repRes.data as { role?: string | null } | null)?.role as string | null) ?? null}
      isActive={((repRes.data as { active?: boolean | null } | null)?.active ?? true) !== false}
      isOwner={ctx.auth.isOwner}
      canManage={canManagePeople}
      isSelf={ctx.auth.repId === basics.id}
    />
  )
}
