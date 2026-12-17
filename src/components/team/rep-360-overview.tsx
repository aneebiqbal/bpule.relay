/**
 * Employee 360 — Overview.
 *
 * One screen that answers: what did this person execute today, against what
 * target, with what left, and what needs attention. Every figure comes from a
 * canonical loader; nothing here computes a business number of its own.
 */
import Link from 'next/link'
import {
  OpsActivityChart,
  OpsAvatar,
  OpsBarRow,
  OpsChip,
  OpsDot,
  OpsEmpty,
  OpsPanel,
  OpsPanelHeader,
  OpsRing,
  OpsStages,
  OpsStatStrip,
} from '@/components/ops/kit'
import { NotesPanel } from '@/components/operations/notes-panel'
import { RepAvailabilityControl } from '@/components/team/rep-availability-control'
import { getPeopleDirectory, getPerformance, type OpsPageContext } from '@/lib/operations/page-context'
import { buildRepAttention, type RepBasics } from '@/lib/operations/rep-360'
import { loadConversationRows } from '@/lib/operations/conversations'
import { loadUnifiedTasks } from '@/lib/tasks/load-unified-tasks'
import { loadTimeline } from '@/lib/operations/activity'
import { isOverdue } from '@/lib/tasks/rank-unified-tasks'
import { rangeWindow } from '@/lib/operations/filters'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { getRepDailyActivity } from '@/lib/performance/activity-model'
import { createServerSupabase } from '@/lib/supabase/server'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { RepChannelTree, type RepChannelRow } from '@/components/team/rep-channel-tree'
import { availabilityLabel } from '@/lib/coverage/load'
import { formatRelativeTime } from '@/lib/ui/time'
import type { AvailabilityState } from '@/lib/coverage/engine'
import { currentInstant, orgDate } from '@/lib/org-clock'
import { loadRepOperatingPlan } from '@/lib/operations/rep-operating-plan'
import { loadDailyPlanProgress } from '@/lib/targets/load-plan-progress'
import { cn } from 'cn'

const ACTIVITY_SERIES = [
  { key: 'connections', name: 'Connections', color: 'var(--ops-accent)' },
  { key: 'dms', name: 'Messages', color: 'var(--ops-cobalt)' },
  { key: 'replies', name: 'Replies', color: 'var(--ops-success)' },
  { key: 'applications', name: 'Applications', color: 'var(--ops-warning)' },
] as const

export async function RepOverview({
  ctx,
  basics,
  canAssign,
}: {
  ctx: OpsPageContext
  basics: RepBasics
  canAssign: boolean
}) {
  const now = Date.now()
  const policy = await loadOperatingPolicy(ctx.auth.orgId)
  const today = rangeWindow('today', new Date(now), policy)
  const week = rangeWindow('7d', new Date(now), policy)
  const activityStart = new Date(now)
  activityStart.setDate(activityStart.getDate() - 6)
  activityStart.setHours(0, 0, 0, 0)

  const [directory, conversations, tasks, todayPerf, weekPerf, activity, timeline, plan, progress] = await Promise.all([
    getPeopleDirectory().catch(() => null),
    loadConversationRows(ctx.client, { orgId: ctx.auth.orgId, repIds: [basics.id] }, now).catch(() => []),
    loadUnifiedTasks({ auth: ctx.auth, derivedActions: [], forRepId: basics.id, includeCompleted: false }).catch(() => []),
    getPerformance(basics.id, today.start, today.end, null, null).catch(() => null),
    getPerformance(basics.id, week.start, week.end, null, null).catch(() => null),
    getRepDailyActivity({
      repId: basics.id,
      orgId: ctx.auth.orgId,
      startDate: activityStart,
      endDate: new Date(now),
      timezone: policy.timezone,
      supabase: await createServerSupabase(),
      includeEventsForDate: null,
    }).catch(() => null),
    loadTimeline(ctx.client, {
      orgId: ctx.auth.orgId,
      repIds: [basics.id],
      start: week.start,
      end: week.end,
      event: null,
      limit: 8,
    }).catch(() => null),
    // Canonical per-channel expectation + the exact ledger events behind it.
    loadRepOperatingPlan(ctx.client, { orgId: ctx.auth.orgId, repId: basics.id, repName: basics.name }).catch(() => null),
    loadDailyPlanProgress(ctx.client, {
      orgId: ctx.auth.orgId,
      businessDate: orgDate(new Date(now), policy.timezone, policy.dailyResetTime),
    }).catch(() => []),
  ])
  const row = directory?.rows.find((r) => r.repId === basics.id) ?? null
  const base = `/team/${basics.id}`
  const attention = buildRepAttention({ repId: basics.id, row, conversations, tasks, now })
  const t = todayPerf?.totals
  const w = weekPerf?.totals
  const completed = row?.completedToday ?? t?.connections ?? 0
  const target = row?.totalTarget ?? 0
  const hasTarget = row?.hasTarget ?? target > 0
  const pct = hasTarget && target > 0 ? Math.min(100, Math.round((completed / target) * 100)) : 0

  const chartData = (activity?.daily ?? []).slice(-7).map((day) => ({
    label: day.date.slice(5),
    connections: day.breakdown.connections,
    dms: day.breakdown.firstDMs,
    replies: day.breakdown.replies,
    applications: day.breakdown.upworkApplications,
  }))

  const people = basics.professionalIdentities
  const overdueTasks = tasks.filter((task) => isOverdue(task, now)).length

  // Identity → channel → records: the canonical operating plan supplies the
  // personal expectation, the plan projection supplies the lanes and the exact
  // ledger events behind this rep's contribution.
  const progressByIdentity = new Map(progress.map((row) => [row.identityId, row]))
  const sourceIds = [
    ...new Set(
      (plan?.responsibilities ?? []).flatMap((row) => {
        const contribution = progressByIdentity
          .get(row.identityId)
          ?.contributions.find((entry) => entry.repId === basics.id)
        return contribution?.sourceEventIds ?? []
      }),
    ),
  ]
  const actionsById = new Map<string, { id: string; label: string; occurredAt: string }>()
  if (sourceIds.length > 0) {
    const { data: eventRows, error } = await ctx.client
      .from('action_events')
      .select('id, action_type, occurred_at')
      .eq('organization_id', ctx.auth.orgId)
      .in('id', sourceIds.slice(0, 2000))
      .limit(2000)
    if (!error) {
      for (const row of (eventRows ?? []) as Array<{ id: string; action_type: string; occurred_at: string }>) {
        actionsById.set(row.id, {
          id: row.id,
          label: row.action_type.replace(/_/g, ' ').toLowerCase(),
          occurredAt: row.occurred_at,
        })
      }
    }
  }

  const channelRows: RepChannelRow[] = (plan?.responsibilities ?? []).map((row) => {
    const detail = progressByIdentity.get(row.identityId)
    const actions = (detail?.contributions.find((entry) => entry.repId === basics.id)?.sourceEventIds ?? [])
      .map((id) => actionsById.get(id))
      .filter((action): action is { id: string; label: string; occurredAt: string } => Boolean(action))
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    return {
      key: row.identityId,
      personKey: row.personKey,
      personName: row.personName,
      identityId: row.identityId,
      identityName: row.identityName,
      channel: row.channel,
      profileId: row.profileId,
      role: row.role,
      target: row.target,
      completed: row.completed,
      remaining: row.remaining,
      shared: row.contributorCount > 1,
      lanes: (detail?.lanes ?? []).map((lane) => ({
        activityType: lane.activityType,
        label: lane.label ?? lane.activityType,
        target: lane.targetCount,
        completed: lane.completedCount,
        remaining: lane.remaining,
        targetable: lane.targetable,
      })),
      actions,
      tasks: tasks
        .filter((task) => task.profileId === row.profileId && (task.channel ?? null) === row.channel)
        .map((task) => ({
          id: task.id,
          title: task.title,
          status: task.status,
          dueAt: task.dueAt ?? null,
          overdue: isOverdue(task, now),
        })),
    }
  })

  return (
    <div className="space-y-4">
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <OpsPanel className="lg:col-span-2">
          <OpsPanelHeader
            eyebrow="Today"
            title={hasTarget ? 'Daily target progress' : 'Recorded activity'}
            hint={
              hasTarget
                ? `${completed} of ${target} completed · ${Math.max(0, target - completed)} remaining`
                : `${completed} recorded today · no daily target allocated`
            }
            action={
              <Link
                href={`${base}?tab=performance&range=today`}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink"
              >
                Performance →
              </Link>
            }
          />
          <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="flex items-center gap-4">
              <OpsRing
                value={hasTarget ? pct : 0}
                size={104}
                stroke={9}
                tone={hasTarget ? (pct >= 100 ? 'success' : pct > 0 ? 'accent' : 'neutral') : 'cobalt'}
                label={hasTarget ? `${pct} percent of today's target` : 'No daily target'}
              >
                <span className="text-[22px] font-medium leading-none tabular-nums text-ops-ink">
                  {hasTarget ? `${pct}%` : '—'}
                </span>
                <span className="mt-1 text-[10px] uppercase tracking-[0.12em] text-ops-stone">
                  {hasTarget ? 'of target' : 'no target'}
                </span>
              </OpsRing>
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-ops-ink">
                  {hasTarget ? `${completed} / ${target}` : `${completed} recorded`}
                </p>
                <p className="mt-0.5 text-[12px] text-ops-stone">
                  {hasTarget ? 'Completed / allocated today' : 'Completion exists without a target; attainment is not inferred'}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <OpsChip tone={row?.availability === 'UNAVAILABLE' ? 'neutral' : 'success'}>
                    <OpsDot tone={row?.availability === 'UNAVAILABLE' ? 'neutral' : 'success'} />
                    {row?.availability ? availabilityLabel(row.availability as AvailabilityState) : 'Available'}
                  </OpsChip>
                  <OpsChip tone={row?.checkInAt ? 'cobalt' : 'neutral'}>{row?.checkInAt ? 'Checked in' : 'No check-in'}</OpsChip>
                </div>
              </div>
            </div>
            <div className="min-w-0 flex-1 space-y-1.5 sm:border-l sm:border-ops-line sm:pl-5">
              {[
                { label: 'Connections', value: t?.connections ?? 0, href: `${base}?tab=performance&range=today&event=CONNECTION_SENT` },
                { label: 'Messages', value: t?.messages ?? 0, href: `${base}?tab=performance&range=today&event=DM_SENT` },
                { label: 'Replies handled', value: t?.repliesSent ?? 0, href: `${base}?tab=performance&range=today&event=REPLY_SENT` },
                { label: 'Applications', value: t?.applications ?? 0, href: `${base}?tab=performance&range=today&event=UPWORK_APPLIED` },
              ].map((item) => (
                <OpsBarRow
                  key={item.label}
                  href={item.href}
                  label={item.label}
                  value={item.value}
                  max={Math.max(1, ...[t?.connections, t?.messages, t?.repliesSent, t?.applications].map((v) => v ?? 0))}
                  tone={item.value > 0 ? 'accent' : 'neutral'}
                  valueLabel={item.value}
                />
              ))}
            </div>
          </div>
        </OpsPanel>

        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Last 7 days"
            title="Activity trend"
            hint="Executed operations per day · drafts excluded"
          />
          <div className="mt-3">
            <OpsActivityChart
              data={chartData}
              series={ACTIVITY_SERIES.map((series) => ({ ...series }))}
              height={150}
              yLabel="Operations"
              empty="No recorded activity in the last 7 days."
            />
          </div>
        </OpsPanel>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Workload"
            title="What is left"
            hint="Assigned work, overdue items and untouched opportunities"
            action={
              <Link
                href={`${base}?tab=work`}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink"
              >
                Open work →
              </Link>
            }
          />
          <div className="mt-3">
            <OpsStatStrip
              columns={2}
              items={[
                { key: 'tasks', label: 'Assigned tasks', value: tasks.length, href: `${base}?tab=work` },
                { key: 'overdue', label: 'Tasks overdue', value: overdueTasks, tone: overdueTasks > 0 ? 'danger' : 'neutral', href: `${base}?tab=work&view=overdue` },
                { key: 'replies', label: 'Replies waiting', value: row?.repliesWaiting ?? 0, tone: (row?.repliesWaiting ?? 0) > 0 ? 'warning' : 'neutral', href: `/chats?rep=${basics.id}&view=waiting_me` },
                { key: 'followups', label: 'Follow-ups due', value: row?.followUpsOverdue ?? 0, href: `/chats?rep=${basics.id}&view=followups` },
              ]}
            />
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 text-[12px] text-ops-stone">
            <span>Capacity projection</span>
            <span className="tabular-nums text-ops-graphite">
              {row?.capacity?.configured && row.capacity.availableMinutes != null
                ? `${Math.round(row.capacity.availableMinutes / 60)}h available`
                : 'Not configured'}
            </span>
          </div>
          {canAssign ? (
            <div className="mt-3 border-t border-ops-line/70 pt-3">
              <RepAvailabilityControl repId={basics.id} initial={(row?.availability as AvailabilityState | null) ?? null} />
            </div>
          ) : null}
        </OpsPanel>

        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Attention"
            title="Needs a decision"
            hint="Oldest or at risk right now"
          />
          <div className="mt-3">
            {attention.length === 0 ? (
              <OpsEmpty title="Nothing needs attention" body="No overdue work, replies or target risk recorded." />
            ) : (
              <ul className="divide-y divide-ops-line/70">
                {attention.map((item) => {
                  const body = (
                    <>
                      <span className="text-[11px] text-ops-stone">{item.label}</span>
                      <span
                        className={cn(
                          'block text-[13px]',
                          item.tone === 'critical' ? 'text-ops-danger' : item.tone === 'attention' ? 'text-ops-warning' : 'text-ops-ink',
                        )}
                      >
                        {item.detail}
                      </span>
                    </>
                  )
                  return (
                    <li key={item.label} className="py-2 first:pt-0 last:pb-0">
                      {item.href ? (
                        <Link
                          href={item.href}
                          className="flex flex-col gap-0.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-ops-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40 sm:flex-row sm:items-center sm:justify-between"
                        >
                          {body}
                        </Link>
                      ) : (
                        <div className="flex flex-col gap-0.5 px-2 py-1.5 sm:flex-row sm:items-center sm:justify-between">{body}</div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </OpsPanel>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Identities"
            title="Professional profiles"
            hint={`${people.length} ${people.length === 1 ? 'person' : 'people'} · ${basics.identities.length} channel accounts`}
            action={
              <Link
                href={`${base}?tab=profiles`}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink"
              >
                Manage →
              </Link>
            }
          />
          <div className="mt-3">
            {people.length === 0 ? (
              <OpsEmpty title="No profile assigned" body="Work cannot be credited until a channel account is assigned." />
            ) : (
              <ul className="space-y-2">
                {people.map((person) => (
                  <li key={person.personKey} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ops-surface px-3 py-2 ring-1 ring-ops-line">
                    <div className="flex min-w-0 items-center gap-2">
                      <OpsAvatar name={person.name} size="xs" />
                      <span className="truncate text-[13px] font-medium text-ops-ink">{person.name}</span>
                    </div>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {person.channels.map((channel) => (
                        <span key={channel.id} className="inline-flex items-center gap-1 rounded-full bg-ops-muted px-2 py-0.5 text-[10px] text-ops-graphite ring-1 ring-ops-line">
                          <ChannelBadge channel={channel.channel} channelId={channel.channelId} />
                          {channel.channel ?? 'channel'}
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {channelRows.length > 0 ? (
            <div className="mt-4 border-t border-ops-line/70 pt-3">
              <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">
                Channel work · today
              </p>
              <RepChannelTree rows={channelRows} />
            </div>
          ) : null}
        </OpsPanel>

        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Commercial"
            title="Outcomes · last 7 days"
            hint="Meetings, proposals and wins from the canonical event ledger"
          />
          <div className="mt-3">
            <OpsStages
              label="Commercial outcomes in the last 7 days"
              stages={[
                { label: 'Meetings booked', value: w?.meetings ?? 0, tone: 'cobalt' },
                { label: 'Proposals prepared', value: w?.proposals ?? 0, tone: 'accent' },
                { label: 'Wins', value: w?.wins ?? 0, tone: 'success' },
              ]}
            />
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-ops-line/70 pt-3 text-[12px]">
            <span className="text-ops-stone">Open quality flags</span>
            <Link
              href={`${base}?tab=quality`}
              className={cn('font-medium tabular-nums', (row?.qualityFlags ?? 0) > 0 ? 'text-ops-danger' : 'text-ops-graphite')}
            >
              {row?.qualityFlags ?? 0}
            </Link>
          </div>
        </OpsPanel>
      </div>

      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Recent activity"
          title="Last recorded operations"
          hint="The events behind these totals · newest first"
        />
        <div className="mt-3">
          {timeline === null ? (
            <OpsEmpty title="Activity unavailable" body="The activity ledger could not be loaded. Nothing is shown as zero." />
          ) : timeline.length === 0 ? (
            <OpsEmpty title="No recent activity" body="Operations from the last 7 days will appear here." />
          ) : (
            <ul className="divide-y divide-ops-line/70">
              {timeline.map((event) => (
                <li key={event.id}>
                  {event.href ? (
                    <Link
                      href={event.href}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-ops-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                    >
                      <span className="min-w-0 text-[12px] text-ops-graphite">
                        <span className="font-medium text-ops-ink">{event.company ?? event.leadLabel ?? 'Record'}</span>
                        <span className="mx-1.5 text-ops-line">·</span>
                        {event.result ?? event.event.replaceAll('_', ' ').toLowerCase()}
                      </span>
                      <span suppressHydrationWarning className="shrink-0 text-[11px] text-ops-stone">
                        {formatRelativeTime(event.at, now)}
                      </span>
                    </Link>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5">
                      <span className="min-w-0 text-[12px] text-ops-graphite">
                        <span className="font-medium text-ops-ink">{event.company ?? event.leadLabel ?? 'Record'}</span>
                        <span className="mx-1.5 text-ops-line">·</span>
                        {event.result ?? event.event.replaceAll('_', ' ').toLowerCase()}
                      </span>
                      <span suppressHydrationWarning className="shrink-0 text-[11px] text-ops-stone">
                        {formatRelativeTime(event.at, now)}
                      </span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </OpsPanel>

      <div id="notes" className="scroll-mt-20">
        <NotesPanel subjectType="REP" subjectId={basics.id} title={`Notes about ${basics.name}`} />
      </div>
    </div>
  )
}