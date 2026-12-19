import Link from 'next/link'
import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { Skeleton } from '@/components/ui/skeleton'
import { InlineError, LinkTabs, RepStatusBadge } from '@/components/operations/ops-primitives'
import { OpsAvatar, OpsChip, OpsDot } from '@/components/ops/kit'
import { RepHeaderActions } from '@/components/team/rep-360-header-actions'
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
import { availabilityLabel } from '@/lib/coverage/load'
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

/** Four coherent primary views; the rest are contextual secondary views. */
const TABS = ['overview', 'work', 'profiles', 'performance'] as const
type Tab = (typeof TABS)[number] | 'messages' | 'quality' | 'schedule'
const TAB_LABEL: Record<Tab, string> = {
  overview: 'Overview',
  work: 'Work',
  profiles: 'Profiles',
  performance: 'Performance',
  messages: 'Messages',
  quality: 'Quality & feedback',
  schedule: 'Schedule & access',
}
const SECONDARY_TABS: Array<{ value: Tab; label: string }> = [
  { value: 'messages', label: TAB_LABEL.messages },
  { value: 'quality', label: TAB_LABEL.quality },
  { value: 'schedule', label: TAB_LABEL.schedule },
]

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
  // Secondary views stay deep-linkable but are not primary navigation.
  if ((SECONDARY_TABS as readonly { value: string }[]).some((item) => item.value === raw)) return raw as Tab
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
  const professionalIdentities = basics.professionalIdentities
  const workingAs = professionalIdentities[0]?.name ?? null
  const channelCount = basics.identities.length

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3.5">
          <Suspense fallback={<span className="size-10 rounded-full bg-ops-muted" />}>
            <HeaderFacts repId={repId} name={basics.name} />
          </Suspense>
          <div className="min-w-0">
            <nav aria-label="Breadcrumb" className="text-[11px] text-ops-stone">
              <Link href="/team" className="transition-colors hover:text-ops-ink">
                Team
              </Link>
              <span aria-hidden="true"> / </span>
              <span>{basics.name}</span>
            </nav>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className="text-[26px] font-medium leading-tight tracking-[-0.02em] text-ops-ink">{basics.name}</h1>
              <Suspense fallback={null}>
                <HeaderStatus repId={repId} />
              </Suspense>
            </div>
            <p className="mt-1 text-[13px] text-ops-graphite">
              {[basics.repRole ? roleLabel(basics.repRole) : null, basics.teams.map((t) => t.name).join(', ') || null]
                .filter(Boolean)
                .join(' · ') || 'No team'}
              <span className="mx-1.5 text-ops-line">|</span>
              Working as{' '}
              {workingAs ? (
                <span className="font-medium text-ops-ink">{workingAs}</span>
              ) : (
                <span className="text-ops-warning">No profile assigned</span>
              )}
              {professionalIdentities.length > 1 ? (
                <span className="text-ops-stone"> +{professionalIdentities.length - 1} more</span>
              ) : null}
              {channelCount > 1 ? <span className="text-ops-stone"> · {channelCount} channel accounts</span> : null}
            </p>
            <Suspense fallback={null}>
              <HeaderActivity orgId={ctx.auth.orgId} repId={repId} />
            </Suspense>
          </div>
        </div>
        <RepHeaderActions
          repId={repId}
          reps={reps}
          canAssign={canAssign}
          notesAnchor={tab === 'overview' ? '#notes' : `${base}?tab=overview#notes`}
        />
      </header>

      <LinkTabs
        label="Rep sections"
        active={tab}
        wrap
        tabs={TABS.map((t) => ({ value: t, label: TAB_LABEL[t], href: t === 'overview' ? base : `${base}?tab=${t}` }))}
      />

      {tab === 'overview' ? (
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-graphite">
          <span className="text-ops-stone">Contextual views</span>
          {SECONDARY_TABS.map((item) => (
            <Link
              key={item.value}
              href={`${base}?tab=${item.value}`}
              className="rounded-md bg-ops-surface px-2 py-1 font-medium text-ops-graphite ring-1 ring-ops-line transition-colors hover:text-ops-ink"
            >
              {item.label}
            </Link>
          ))}
        </div>
      ) : null}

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

function roleLabel(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1).toLowerCase()
}

async function HeaderFacts({ repId, name }: { repId: string; name: string }) {
  const directory = await getPeopleDirectory().catch(() => null)
  const row = directory?.rows.find((r) => r.repId === repId)
  const presence =
    row?.availability === 'UNAVAILABLE' || row?.availability === 'CHECKED_OUT'
      ? 'neutral'
      : row?.status === 'Critical'
        ? 'danger'
        : row?.status === 'Attention'
          ? 'warning'
          : 'success'
  return <OpsAvatar name={name} size="lg" presence={presence} className="mt-0.5" />
}

async function HeaderStatus({ repId }: { repId: string }) {
  const directory = await getPeopleDirectory().catch(() => null)
  const row = directory?.rows.find((r) => r.repId === repId)
  if (!row) return null
  const availabilityTone =
    row.availability === 'UNAVAILABLE' || row.availability === 'CHECKED_OUT' ? 'neutral' : row.availability === 'ON_LEAVE' ? 'cobalt' : 'success'
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <RepStatusBadge status={row.status} />
      <OpsChip tone={availabilityTone}>
        <OpsDot tone={availabilityTone} />
        {row.availability ? availabilityLabel(row.availability as AvailabilityState) : 'Available'}
      </OpsChip>
      <OpsChip tone={row.checkInAt ? 'cobalt' : 'neutral'}>{row.checkInAt ? 'Checked in' : 'No check-in'}</OpsChip>
      <span className="text-[12px] tabular-nums text-ops-graphite">
        {row.hasTarget ? `${row.completedToday} / ${row.totalTarget} today` : `${row.completedToday} recorded · no target`}
      </span>
    </span>
  )
}

/** Last rep-attributable action and the explicitly-started task, if any. */
async function HeaderActivity({ orgId, repId }: { orgId: string; repId: string }) {
  const client = await createServerSupabase()
  const [{ data }, directory] = await Promise.all([
    client
      .from('action_events')
      .select('action_type, occurred_at')
      .eq('organization_id', orgId)
      .eq('actor_id', repId)
      .in('action_type', EXECUTION_EVENT_TYPES)
      .order('occurred_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    getPeopleDirectory().catch(() => null),
  ])
  const row = directory?.rows.find((r) => r.repId === repId)
  const label = data ? String(data.action_type).replace(/_/g, ' ').toLowerCase() : null
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ops-graphite">
      {label && data ? (
        <span>
          Last activity <span className="text-ops-ink">{label}</span>{' '}
          <span suppressHydrationWarning>{formatRelativeTime(String(data.occurred_at), Date.now())}</span>
        </span>
      ) : (
        <span>No recorded activity</span>
      )}
      {row?.currentWork ? (
        <span className="truncate">
          Current work <span className="text-ops-ink">{row.currentWork}</span>
        </span>
      ) : null}
      {row?.lastActivityAt && !data ? (
        <span>
          Last recorded <span suppressHydrationWarning>{formatRelativeTime(row.lastActivityAt, Date.now())}</span>
        </span>
      ) : null}
    </p>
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
          title: null,
          channel: row.channel,
          profileId: row.profileId,
          personKey: row.personKey,
          personName: row.personName,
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
      window={windowPerf}
      timeline={timeline}
      heatmap={activity}
      timezone={policy.timezone}
      target={
        row
          ? {
              completedToday: row.completedToday,
              totalTarget: row.totalTarget ?? 0,
              targetPct: row.targetPct,
              hasTarget: row.hasTarget ?? (row.totalTarget ?? 0) > 0,
            }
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
