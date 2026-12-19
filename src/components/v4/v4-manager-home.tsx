'use client'

/**
 * Relay Owner Today — a high-density executive operations workspace.
 *
 * The first viewport answers: what is happening, how much work is done, who is
 * active, who needs attention, are we progressing commercially, and what do I
 * do next. Every figure comes from the canonical manager-home payload; the
 * composition is deliberate (executive strip → roster → activity → attention →
 * commercial → feed), never a vertical stack of identical panels. Presence and
 * operational state are shown as two distinct dimensions, and presence is never
 * inferred from an open tab.
 */
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Inbox,
  UserPlus,
} from 'lucide-react'
import { cn } from 'cn'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import type { ManagerHomeTeamData } from '@/lib/team/manager-home-summary'
import { managerPresence } from '@/lib/team/manager-presence'
import type { ManagerOverview, ManagerRepOverviewRow } from '@/lib/team/manager-overview'
import type { ManagerActivityTimeline } from '@/lib/team/load-manager-home'
import { OWNER_TODAY_RANGES, type OwnerTodayRange } from '@/lib/team/owner-today-range'
import {
  actionDeepLink,
  humanWhyNow,
  primaryCtaLabel,
  rankActions,
  relativeWait,
} from '@/lib/rep-home/action-presentation'
import { channelLabel } from '@/lib/profiles/channel'
import { PageHeader } from '@/components/ui/page-header'
import { TeamFollowUp } from '@/components/team/team-follow-up'
import type { TeamTrendPoint } from '@/lib/operations/team-trend'
import type { InboxCommitmentRow } from '@/lib/operations/inbox-counts'
import { V4Drawer } from '@/components/v4/primitives'
import {
  OpsActivityChart,
  OpsAvatar,
  OpsChip,
  OpsDot,
  OpsEmpty,
  OpsEyebrow,
  OpsMeter,
  OpsPanel,
  OpsPanelHeader,
  OpsSegmented,
  OpsStatStrip,
  OpsStages,
  type OpsTone,
} from '@/components/ops/kit'

// ── Vocabulary ───────────────────────────────────────────────────────────────

const MS_PER_DAY = 86_400_000

/** Operational state — the canonical rep-day machine, independent of presence. */
function operationalState(row: ManagerRepOverviewRow, isWorkingDay: boolean): { label: string; tone: OpsTone } {
  if (row.availability === 'UNAVAILABLE') return { label: 'On leave', tone: 'cobalt' }
  switch (row.dayState) {
    case 'CLOSED':
      return { label: 'Closed', tone: 'neutral' }
    case 'MISSED':
      return { label: 'Missed', tone: 'danger' }
    case 'READY_TO_CLOSE':
      return { label: 'Ready to close', tone: 'success' }
    case 'ACTIVE':
      return { label: 'Working', tone: 'success' }
    case 'AT_RISK':
      return { label: 'At risk', tone: 'warning' }
    case 'CRITICAL':
      return { label: 'Critical', tone: 'danger' }
    case 'NOT_STARTED':
      return { label: isWorkingDay ? 'Not started' : 'Not working', tone: 'neutral' }
    default:
      return { label: 'Unknown', tone: 'neutral' }
  }
}

const CHANNEL_COLORS: Record<string, string> = {
  linkedin: 'var(--ops-cobalt)',
  upwork: 'var(--ops-success)',
  email: 'var(--ops-warning)',
  direct_apply: 'var(--ops-accent)',
  easy_apply: 'var(--ops-danger)',
  other: 'var(--ops-stone)',
}

const CATEGORY_ICON: Record<string, string> = {
  outreach: 'bg-ops-accent/10 text-ops-accent-ink',
  conversation: 'bg-ops-cobalt/10 text-ops-cobalt',
  pipeline: 'bg-ops-success/10 text-ops-success',
  outcome: 'bg-ops-success/10 text-ops-success',
  task: 'bg-ops-warning/10 text-ops-warning',
  note: 'bg-ops-muted text-ops-graphite',
}

function formatMoney(value: number, currency: string | null): string {
  if (!currency) return String(value)
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(value)
  } catch {
    return `${currency} ${value}`
  }
}

function formatTimeInTimezone(iso: string, timeZone: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(ms))
  } catch {
    return '—'
  }
}

function isAllDayWorkday(start: string, end: string): boolean {
  return start.slice(0, 5) === '00:00' && end.slice(0, 5) >= '23:00'
}

function hourLabel(hour: number): string {
  if (hour === 0) return '12a'
  if (hour < 12) return `${hour}a`
  if (hour === 12) return '12p'
  return `${hour - 12}p`
}

function localHourOf(iso: string, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(iso))
    return Number(parts.find((part) => part.type === 'hour')?.value ?? 0) % 24
  } catch {
    return 0
  }
}

/** Organization-local calendar date for an instant. Never the browser's zone. */
function orgDateInZone(instantMs: number, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(instantMs))
    const map: Record<string, string> = {}
    for (const part of parts) {
      if (part.type !== 'literal') map[part.type] = part.value
    }
    return `${map.year}-${map.month}-${map.day}`
  } catch {
    return ''
  }
}

/** True when an event instant falls on the selected business date. */
function isOnBusinessDate(iso: string, timeZone: string, businessDate: string): boolean {
  if (!businessDate) return true
  return orgDateInZone(Date.parse(iso), timeZone) === businessDate
}

// ── Executive strip ──────────────────────────────────────────────────────────

function ExecutiveStrip({
  overview,
  team,
  timeline,
  trend,
  range,
  organization,
  commercial,
  onOpenCommitments,
}: {
  overview: ManagerOverview
  team: ManagerHomeTeamData
  timeline: ManagerActivityTimeline | null
  trend?: TeamTrendPoint[] | null
  range: OwnerTodayRange
  onOpenCommitments: () => void
  organization: { requirement: number; completed: number; remaining: number; available: boolean }
  commercial: {
    proposals: number
    agreed: number
    invoiced: number
    collected: number
    currency: string | null
    windowDays: number
    available: boolean
  }
}) {
  // Comparable comparison only: a 14-day window can be split into the most
  // recent 7 days versus the 7 before. A 7- or 30-day window has no prior
  // period, so no delta is invented.
  const replyDelta = useMemo(() => {
    if (!trend || trend.length < 14) return null
    const recent = trend.slice(-7).reduce((sum, point) => sum + point.replies, 0)
    const prior = trend.slice(-14, -7).reduce((sum, point) => sum + point.replies, 0)
    if (prior === 0) return null
    const diff = recent - prior
    return `${diff >= 0 ? '▲' : '▼'} ${Math.abs(diff)} replies vs prior week`
  }, [trend])
  const pct = overview.targetTotal > 0 ? Math.round((overview.targetCompleted / overview.targetTotal) * 100) : 0
  const periodLabel =
    range === 'today' ? 'today' : range === 'yesterday' ? 'yesterday' : range === 'week' ? 'this week' : 'this month'
  const recent = timeline?.recent ?? { last60: team.activity.length, prev60: 0 }
  const recentDelta =
    timeline && recent.prev60 > 0
      ? `${recent.last60 >= recent.prev60 ? '▲' : '▼'} ${Math.abs(recent.last60 - recent.prev60)} vs prior hour`
      : undefined

  return (
    <section aria-label="Executive overview">
      <OpsPanel padded={false} className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ops-line/70 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <OpsEyebrow>Executive overview</OpsEyebrow>
            <span className="hidden text-[11px] text-ops-stone sm:inline">
              · {team.workday?.isWorkingDay ? 'working day' : 'non-working day'} · {overview.businessDate}
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-ops-stone">
            <Clock3 className="size-3.5" aria-hidden />
            {team.workday
              ? team.workday.isWorkingDay
                ? isAllDayWorkday(team.workday.start, team.workday.end)
                  ? `${Math.round(team.workday.progress * 100)}% of day elapsed`
                  : `${team.workday.start.slice(0, 5)}–${team.workday.end.slice(0, 5)} · ${Math.round(team.workday.progress * 100)}% elapsed`
                : 'Non-working day'
              : 'Calendar unavailable'}
          </span>
        </div>
        <div className="px-4 py-4 sm:px-5">
          <OpsStatStrip
            columns={6}
            items={[
              {
                key: 'completion',
                label: 'Daily completion',
                value: `${pct}%`,
                hint: `${overview.targetCompleted} of ${overview.targetTotal} personal allocations`,
                href: '/tasks?source=ASSIGNED&view=all',
                definition: 'Completed daily-target units versus personal allocations across the managed team.',
              },
              {
                key: 'activity',
                label: 'Recent activity',
                value: recent.last60,
                delta: recentDelta,
                hint: 'operations, last hour',
                href: '/team?tab=people',
                tone: recent.last60 > 0 ? 'success' : 'neutral',
                definition: 'Recorded operations in the last 60 minutes versus the hour before.',
              },
              {
                key: 'coverage',
                label: 'Profile coverage',
                value: `${overview.covered} / ${overview.profileCount}`,
                hint: `${overview.missingCoverage} missing`,
                href: '/team?tab=profiles',
                tone: overview.missingCoverage > 0 ? 'danger' : 'success',
                definition: 'Denominator is the full coverage plan, not the team-filtered list: profiles in the plan with a seated primary operator.',
              },
              {
                key: 'replies',
                label: 'Client replies',
                value: overview.rows.reduce((sum, row) => sum + row.repliesWaiting, 0),
                hint: `${overview.waitingOnClient} waiting on clients`,
                href: '/chats?view=waiting_all',
                tone: overview.rows.reduce((sum, row) => sum + row.repliesWaiting, 0) > 0 ? 'warning' : 'neutral',
                definition: 'Inbound client messages awaiting a reply across the managed team.',
              },
              {
                key: 'followups',
                label: 'Follow-ups due',
                value: overview.commitments,
                hint: `${overview.actionableFollowUps} recent · ${overview.staleFollowUps} historical`,
                onClick: onOpenCommitments,
                tone: overview.commitments > 0 ? 'warning' : 'neutral',
                definition:
                  'Leads whose follow-up cadence has elapsed with no client reply. Historical means the last outbound is older than 14 days; those are a backlog, not same-day work.',
              },
              {
                key: 'overdue',
                label: 'Overdue work',
                value: overview.overdueTasks,
                hint: `${overview.waitingTasks} blocked`,
                href: '/tasks?view=overdue&source=ASSIGNED',
                tone: overview.overdueTasks > 0 ? 'danger' : 'neutral',
                definition: 'Open assigned tasks past due, plus tasks waiting on someone else.',
              },
              {
                key: 'commercial',
                label: 'Commercial progress',
                value: overview.opportunities,
                hint: `${overview.meetings} meetings · ${overview.wins} wins${replyDelta ? ` · ${replyDelta}` : ''}`,
                href: '/opportunities',
                definition: `Qualified open opportunities; commercial outcomes for ${periodLabel}.`,
              },
            ]}
          />
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] text-ops-stone">
            <span title="Organization lanes are counted once no matter how many reps contribute; personal allocations above count each rep's share.">
              Organization requirement{' '}
              <span className="font-medium tabular-nums text-ops-ink">
                {organization.available ? `${organization.completed} / ${organization.requirement}` : '—'}
              </span>
              {organization.available && <span> · {organization.remaining} remaining</span>}
            </span>
            {commercial.available && (
              <span>
                Agreed <span className="font-medium tabular-nums text-ops-ink">{formatMoney(commercial.agreed, commercial.currency)}</span>
                {' · '}Collected <span className="font-medium tabular-nums text-ops-ink">{formatMoney(commercial.collected, commercial.currency)}</span>
              </span>
            )}
          </div>
        </div>
      </OpsPanel>
    </section>
  )
}

// ── Team roster ──────────────────────────────────────────────────────────────

function TeamRoster({
  rows,
  isWorkingDay,
  now,
}: {
  rows: ManagerRepOverviewRow[]
  isWorkingDay: boolean
  now: number
}) {
  const [filter, setFilter] = useState<'all' | 'attention' | 'inactive'>('all')
  const visible = useMemo(() => {
    if (filter === 'attention') return rows.filter((row) => row.overdue > 0 || row.repliesWaiting > 0 || row.commitments > 0)
    if (filter === 'inactive') return rows.filter((row) => managerPresence(row, now, isWorkingDay).tone === 'neutral')
    return rows
  }, [rows, filter, now, isWorkingDay])

  return (
    <section aria-label="Team operations">
      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Live operations"
          title="Who is working"
          hint={`${rows.length} people · presence and operational state are separate dimensions`}
          action={
            <div className="flex items-center gap-3">
              <OpsSegmented
                size="sm"
                label="Roster filter"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'attention', label: 'Needs attention' },
                  { value: 'inactive', label: 'No recent activity' },
                ]}
              />
              <Link
                href="/team"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink"
              >
                People directory <ChevronRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          }
        />
        {rows.length === 0 ? (
          <div className="mt-4">
            <OpsEmpty title="No people on this team yet" body="Add people from Team → People to start.">
              <Link href="/team" className="inline-flex items-center gap-1.5 rounded-lg bg-ops-ink px-3 py-1.5 text-[12px] font-medium text-ops-canvas">
                Open team <ChevronRight className="size-3.5" aria-hidden />
              </Link>
            </OpsEmpty>
          </div>
        ) : (
          <>
            <ul className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
              {visible.map((row) => {
                const presence = managerPresence(row, now, isWorkingDay)
                const state = operationalState(row, isWorkingDay)
                const attention: Array<{ label: string; tone: OpsTone }> = []
                if (row.repliesWaiting > 0) attention.push({ label: `${row.repliesWaiting} replies`, tone: 'warning' })
                if (row.commitments > 0) attention.push({ label: `${row.commitments} follow-ups`, tone: 'warning' })
                if (row.overdue > 0) attention.push({ label: `${row.overdue} overdue`, tone: 'danger' })
                if ((row.qualityFlags ?? 0) > 0) attention.push({ label: `${row.qualityFlags} quality`, tone: 'warning' })
                return (
                  <li key={row.repId}>
                    <Link
                      href={`/team/${row.repId}`}
                      className="group flex h-full flex-col rounded-xl bg-ops-surface p-3 ring-1 ring-ops-line transition-all hover:-translate-y-0.5 hover:ring-ops-ink/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/50"
                    >
                      <div className="flex items-start gap-2.5">
                        <OpsAvatar name={row.repName} size="md" presence={presence.tone === 'neutral' ? null : presence.tone} />
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-medium leading-tight text-ops-ink">{row.repName}</p>
                          <p className="mt-0.5 text-[11px] leading-tight text-ops-stone">
                            {row.primaryProfile ?? row.activeProfile ?? 'No profile'}
                            {row.backupProfiles.length > 0 ? ` · +${row.backupProfiles.length} backup` : ''}
                          </p>
                        </div>
                        <OpsChip tone={state.tone}>{state.label}</OpsChip>
                      </div>

                      <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-ops-graphite">
                        <OpsDot tone={presence.tone} />
                        <span className="font-medium text-ops-ink">{presence.label}</span>
                        <span className="truncate text-ops-stone">· {presence.detail}</span>
                      </div>

                      <div className="mt-2.5">
                        <div className="flex items-baseline justify-between text-[11px]">
                          <span className="text-ops-stone">Today</span>
                          <span className="tabular-nums text-ops-graphite">
                            {row.target > 0 ? `${row.completed} / ${row.target}` : `${row.completed} done`}
                          </span>
                        </div>
                        <OpsMeter
                          className="mt-1"
                          value={row.completed}
                          max={row.target > 0 ? row.target : Math.max(1, row.completed)}
                          tone={row.target > 0 ? (row.completed >= row.target ? 'success' : row.completed > 0 ? 'accent' : 'neutral') : 'cobalt'}
                          label={`${row.repName} today`}
                        />
                      </div>

                      {row.currentWork ? (
                        <p className="mt-2 truncate text-[11px] text-ops-graphite" title={row.currentWork}>
                          <span className="text-ops-stone">Now:</span> {row.currentWork}
                        </p>
                      ) : null}

                      <div className="mt-auto flex items-center justify-between gap-2 pt-2.5">
                        {attention.length > 0 ? (
                          <span className="flex flex-wrap gap-1">
                            {attention.slice(0, 3).map((item) => (
                              <OpsChip key={item.label} tone={item.tone}>
                                {item.label}
                              </OpsChip>
                            ))}
                          </span>
                        ) : (
                          <span className="text-[11px] text-ops-stone">Nothing outstanding</span>
                        )}
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-ops-graphite transition-colors group-hover:text-ops-ink">
                          Manage <ChevronRight className="size-3" aria-hidden />
                        </span>
                      </div>
                    </Link>
                  </li>
                )
              })}
            </ul>
            {visible.length === 0 ? (
              <p className="mt-3 text-[12px] text-ops-stone">No one matches this filter.</p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-ops-line/70 pt-3 text-[10px] text-ops-stone">
              <span className="inline-flex items-center gap-1.5"><OpsDot tone="success" /> Checked in</span>
              <span className="inline-flex items-center gap-1.5"><OpsDot tone="accent" /> Working · active now</span>
              <span className="inline-flex items-center gap-1.5"><OpsDot tone="cobalt" /> Recently active · leave</span>
              <span className="inline-flex items-center gap-1.5"><OpsDot tone="neutral" /> No activity recorded · not scheduled</span>
            </div>
          </>
        )}
      </OpsPanel>
    </section>
  )
}

// ── Activity timeline ────────────────────────────────────────────────────────

function ActivityTimelinePanel({
  team,
  timeline,
  timeZone,
  now,
  businessDate,
}: {
  team: ManagerHomeTeamData
  timeline: ManagerActivityTimeline | null
  timeZone: string
  now: number
  businessDate: string
}) {
  const [mode, setMode] = useState<'channel' | 'prep'>('channel')
  const [repId, setRepId] = useState('all')
  const [channel, setChannel] = useState('all')
  const [op, setOp] = useState<'all' | 'preparation' | 'execution'>('all')
  const [selectedHour, setSelectedHour] = useState<number | null>(null)

  const reps = useMemo(
    () => [...new Set(team.activity.map((item) => item.actorName).filter((name): name is string => Boolean(name)))].sort(),
    [team.activity],
  )

  const data = useMemo(() => {
    if (!timeline) return []
    // Per-rep channel attribution is not part of the hourly aggregate; filtering
    // by a person therefore shows their total operations, honestly labelled,
    // rather than inventing a channel split.
    if (repId !== 'all') {
      return timeline.hours.map((hour) => {
        const value = hour.byRep[repId] ?? 0
        return { label: hourLabel(hour.hour), hour: hour.hour, operations: value, total: value }
      })
    }
    return timeline.hours.map((hour) => {
      const point: Record<string, string | number> = { label: hourLabel(hour.hour), hour: hour.hour }
      let total = 0
      if (mode === 'channel') {
        const channels = channel === 'all' ? timeline.channels : [channel]
        for (const name of channels) {
          point[name] = hour.byChannel[name] ?? 0
          total += hour.byChannel[name] ?? 0
        }
      } else {
        const prep = op === 'execution' ? 0 : hour.preparation
        const exec = op === 'preparation' ? 0 : hour.execution
        point.preparation = prep
        point.execution = exec
        total = prep + exec
      }
      point.total = total
      return point
    })
  }, [timeline, mode, channel, repId, op])

  const series = useMemo(() => {
    if (repId !== 'all') {
      return [{ key: 'operations', name: 'Operations', color: 'var(--ops-accent)' }]
    }
    if (mode === 'channel') {
      const channels = channel === 'all' ? timeline?.channels ?? [] : [channel]
      return channels.map((name) => ({
        key: name,
        name: channelLabel(name),
        color: CHANNEL_COLORS[name] ?? 'var(--ops-stone)',
      }))
    }
    return [
      { key: 'preparation', name: 'Preparation', color: 'var(--ops-cobalt)' },
      { key: 'execution', name: 'Human execution', color: 'var(--ops-accent)' },
    ]
  }, [mode, channel, timeline, repId])

  const records = useMemo(() => {
    if (selectedHour === null) return []
    return team.activity.filter((item) => {
      if (!isOnBusinessDate(item.occurredAt, timeZone, businessDate)) return false
      if (localHourOf(item.occurredAt, timeZone) !== selectedHour) return false
      if (repId !== 'all' && item.actorName !== repId) return false
      if (channel !== 'all' && item.channel !== channel) return false
      return true
    })
  }, [team.activity, selectedHour, repId, channel, timeZone, businessDate])

  const total = data.reduce((sum, point) => sum + (Number(point.total) || 0), 0)

  return (
    <section aria-label="Activity throughout the day">
      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Activity"
          title="When work happened"
          hint="Recorded operations by hour · real event timestamps, never inferred working time"
          action={
            <OpsSegmented
              size="sm"
              label="Group activity by"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'channel', label: 'Channel' },
                { value: 'prep', label: 'Preparation vs execution' },
              ]}
            />
          }
        />
        {!timeline ? (
          <div className="mt-4">
            <OpsEmpty title="Activity timeline unavailable" body="The hourly aggregate could not be loaded. Nothing is shown as zero." />
          </div>
        ) : (
          <>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="tl-employee">Filter by employee</label>
              <select
                id="tl-employee"
                value={repId}
                onChange={(event) => setRepId(event.target.value)}
                className="h-8 rounded-lg bg-ops-surface px-2 text-[12px] text-ops-ink ring-1 ring-ops-line"
              >
                <option value="all">All employees</option>
                {reps.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
              <label className="sr-only" htmlFor="tl-channel">Filter by channel</label>
              <select
                id="tl-channel"
                value={channel}
                onChange={(event) => setChannel(event.target.value)}
                className="h-8 rounded-lg bg-ops-surface px-2 text-[12px] text-ops-ink ring-1 ring-ops-line"
              >
                <option value="all">All channels</option>
                {(timeline.channels.length ? timeline.channels : ['linkedin', 'upwork', 'email', 'other']).map((name) => (
                  <option key={name} value={name}>{channelLabel(name)}</option>
                ))}
              </select>
              {mode === 'prep' ? (
                <label className="sr-only" htmlFor="tl-op">Filter by operation type</label>
              ) : null}
              {mode === 'prep' ? (
                <select
                  id="tl-op"
                  value={op}
                  onChange={(event) => setOp(event.target.value as 'all' | 'preparation' | 'execution')}
                  className="h-8 rounded-lg bg-ops-surface px-2 text-[12px] text-ops-ink ring-1 ring-ops-line"
                >
                  <option value="all">All operation types</option>
                  <option value="preparation">Preparation</option>
                  <option value="execution">Human execution</option>
                </select>
              ) : null}
              <label className="inline-flex items-center gap-1.5 text-[11px] text-ops-stone">
                Inspect hour
                <select
                  aria-label="Inspect records for an hour"
                  value={selectedHour === null ? '' : String(selectedHour)}
                  onChange={(event) => setSelectedHour(event.target.value === '' ? null : Number(event.target.value))}
                  className="h-8 rounded-lg bg-ops-surface px-2 text-[12px] text-ops-ink ring-1 ring-ops-line"
                >
                  <option value="">None</option>
                  {timeline.hours.map((hour) => (
                    <option key={hour.hour} value={hour.hour}>
                      {hourLabel(hour.hour)}–{hourLabel((hour.hour + 1) % 24)}
                    </option>
                  ))}
                </select>
              </label>
              <span className="ml-auto text-[11px] tabular-nums text-ops-stone">
                {total} operation{total === 1 ? '' : 's'} recorded
              </span>
            </div>

            <div className="mt-4">
              <OpsActivityChart
                data={data}
                series={series}
                height={200}
                yLabel="Operations"
                empty="No operations match these filters for this business day."
                onSelect={(hour) => setSelectedHour(hour)}
              />
            </div>
            <p className="mt-2 text-[11px] text-ops-stone">
              Select an hour to inspect the records behind it.{' '}
              {timeline.recent.lastActivityAt
                ? `Last recorded ${relativeWait(timeline.recent.lastActivityAt, now)}.`
                : 'No operations recorded yet.'}
            </p>

            {selectedHour !== null ? (
              <div className="mt-3 rounded-xl bg-ops-surface p-3 ring-1 ring-ops-line">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[12px] font-medium text-ops-ink">
                    {hourLabel(selectedHour)}–{hourLabel((selectedHour + 1) % 24)} · {records.length} record{records.length === 1 ? '' : 's'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setSelectedHour(null)}
                    className="text-[11px] font-medium text-ops-stone transition-colors hover:text-ops-ink"
                  >
                    Clear
                  </button>
                </div>
                {records.length === 0 ? (
                  <p className="mt-2 text-[12px] text-ops-stone">No individual records retained for this hour.</p>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {records.slice(0, 6).map((item) => (
                      <li key={item.id} className="flex items-center gap-2 text-[12px]">
                        <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-md', CATEGORY_ICON[item.category ?? 'note'])}>
                          <Inbox className="size-3" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-ops-graphite">
                          <span className="font-medium text-ops-ink">{item.actorName ?? 'System'}</span> {item.label.toLowerCase()}
                          {[item.company, item.profileName].filter(Boolean).join(' · ')}
                        </span>
                        <span className="shrink-0 text-[11px] tabular-nums text-ops-stone">
                          {formatTimeInTimezone(item.occurredAt, timeZone)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </>
        )}
      </OpsPanel>
    </section>
  )
}

// ── Attention center ─────────────────────────────────────────────────────────

const ATTENTION_BUCKETS: Array<{ key: string; label: string; categories: string[] }> = [
  { key: 'client', label: 'Client replies', categories: ['REPLIES_WAITING'] },
  { key: 'overdue', label: 'Overdue work', categories: ['TASKS_OVERDUE', 'FOLLOWUPS_OVERDUE'] },
  { key: 'coverage', label: 'Profile coverage', categories: ['NO_PROFILE_ASSIGNMENT', 'PROFILE_BEHIND', 'PROFILE_NOT_STARTED'] },
  { key: 'commercial', label: 'Commercial opportunities', categories: ['HIGH_PRIORITY_UNTOUCHED'] },
  { key: 'pace', label: 'Pace & activity', categories: ['TARGET_AT_RISK', 'NO_ACTIVITY', 'UNASSIGNED_TASKS'] },
]

function AttentionCenter({
  team,
  reps = [],
  onCreated,
}: {
  team: ManagerHomeTeamData
  reps?: Array<{ id: string; name: string }>
  onCreated?: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const buckets = useMemo(() => {
    return ATTENTION_BUCKETS.map((bucket) => ({
      ...bucket,
      signals: team.attention.filter((signal) => bucket.categories.includes(signal.category)),
    })).filter((bucket) => bucket.signals.length > 0)
  }, [team.attention])
  const total = buckets.reduce((sum, bucket) => sum + bucket.signals.length, 0)
  const shown = expanded ? buckets : buckets.slice(0, 4)
  const hidden = total - shown.reduce((sum, bucket) => sum + bucket.signals.length, 0)

  return (
    <section aria-label="Attention center">
      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Attention"
          title="What needs my attention"
          hint={`${total} issue${total === 1 ? '' : 's'} grouped by business consequence`}
          action={
            reps.length > 0 ? <TeamFollowUp reps={reps} label="Add follow-up" onCreated={onCreated} /> : undefined
          }
        />
        {total === 0 ? (
          <div className="mt-4">
            <OpsEmpty title="Team is on track" body="No overdue replies, follow-ups, tasks, coverage gaps or stalled opportunities." />
          </div>
        ) : (
          <>
            <ul className="mt-4 space-y-2.5">
              {shown.map((bucket) => {
                const worst = bucket.signals.some((signal) => signal.severity === 'critical') ? 'danger' : 'warning'
                return (
                  <li key={bucket.key} className="rounded-xl bg-ops-surface p-3 ring-1 ring-ops-line">
                    <div className="flex items-center justify-between gap-3">
                      <p className="inline-flex items-center gap-2 text-[12px] font-medium text-ops-ink">
                        <OpsDot tone={worst} />
                        {bucket.label}
                      </p>
                      <span className="text-[11px] tabular-nums text-ops-stone">
                        {bucket.signals.length} item{bucket.signals.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {bucket.signals.slice(0, expanded ? undefined : 2).map((signal) => (
                        <li key={`${signal.category}-${signal.repId}`}>
                          <Link
                            href={signal.href}
                            className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-[12px] transition-colors hover:bg-ops-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                          >
                            <span className="min-w-0">
                              <span className="font-medium text-ops-ink">{signal.repName}</span>
                              <span className="text-ops-graphite"> · {signal.reason}</span>
                            </span>
                            <ChevronRight className="size-3.5 shrink-0 text-ops-stone" aria-hidden />
                          </Link>
                        </li>
                      ))}
                    </ul>
                    {bucket.signals.length > 2 && !expanded ? (
                      <p className="mt-1 px-2 text-[11px] text-ops-stone">
                        +{bucket.signals.length - 2} more in this group
                      </p>
                    ) : null}
                  </li>
                )
              })}
            </ul>
            {total > 2 ? (
              <button
                type="button"
                onClick={() => setExpanded((value) => !value)}
                className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink"
              >
                {expanded ? 'Show less' : `Show all ${total} issues`}
                <ChevronRight className={cn('size-3.5 transition-transform', expanded && 'rotate-90')} aria-hidden />
              </button>
            ) : null}
            {hidden > 0 && !expanded ? null : null}
          </>
        )}
      </OpsPanel>
    </section>
  )
}

// ── Attention grouped by person (canonical person-first brief) ───────────────

/**
 * Person-first attention brief. The owner dashboard uses the consequence-grouped
 * `AttentionCenter`; this export keeps the canonical per-person view available
 * for callers that need one row per person with a single direct action.
 */
export function AttentionByPerson({
  team,
  reps = [],
  onCreated,
}: {
  team: ManagerHomeTeamData
  reps?: Array<{ id: string; name: string }>
  onCreated?: () => void
}) {
  const grouped = useMemo(() => {
    const byRep = new Map<string, typeof team.attention>()
    for (const signal of team.attention) {
      const list = byRep.get(signal.repId) ?? []
      list.push(signal)
      byRep.set(signal.repId, list)
    }
    return [...byRep.entries()]
      .map(([repId, signals]) => ({
        repId,
        repName: signals[0]?.repName ?? 'Unknown',
        signals: [...signals].sort((a, b) => {
          const rank = { critical: 0, attention: 1, normal: 2 }
          return rank[a.severity] - rank[b.severity]
        }),
      }))
      .sort((a, b) => {
        const rank = (group: { signals: typeof team.attention }) =>
          Math.min(...group.signals.map((s) => (s.severity === 'critical' ? 0 : s.severity === 'attention' ? 1 : 2)))
        return rank(a) - rank(b) || b.signals.length - a.signals.length || a.repName.localeCompare(b.repName)
      })
  }, [team.attention])

  return (
    <section aria-label="Who needs attention">
      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Attention"
          title="What needs my attention"
          hint={`${grouped.length} ${grouped.length === 1 ? 'person' : 'people'} · one row per person, not per signal`}
          action={reps.length > 0 ? <TeamFollowUp reps={reps} label="Add follow-up" onCreated={onCreated} /> : undefined}
        />
        {grouped.length === 0 ? (
          <div className="mt-4">
            <OpsEmpty title="Team is on track" body="No overdue replies, follow-ups, tasks or coverage gaps need attention." />
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-ops-line/70 overflow-hidden rounded-xl bg-ops-surface ring-1 ring-ops-line">
            {grouped.map((group) => {
              const primary = group.signals[0]
              return (
                <li key={group.repId} className="flex items-start gap-3 px-4 py-3">
                  <OpsAvatar name={group.repName} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Link
                        href={`/team/${group.repId}`}
                        className="text-[13px] font-medium text-ops-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                      >
                        {group.repName}
                      </Link>
                      <OpsChip tone={primary.severity === 'critical' ? 'danger' : 'warning'}>{primary.severity}</OpsChip>
                    </div>
                    <ul className="mt-1 space-y-0.5">
                      {group.signals.map((signal) => (
                        <li key={`${signal.category}-${signal.repId}`} className="text-[12px] text-ops-graphite">
                          {signal.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <Link
                    href={primary.href}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-ops-surface px-2 py-1 text-[11px] font-medium text-ops-graphite ring-1 ring-ops-line transition-colors hover:text-ops-ink"
                  >
                    {primary.category === 'FOLLOWUPS_OVERDUE' ? 'Follow up' : 'Open'}
                    <ChevronRight className="size-3" aria-hidden />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </OpsPanel>
    </section>
  )
}

// ── Commercial ───────────────────────────────────────────────────────────────

function CommercialPanel({
  overview,
  range,
  rangeTotals,
  commercial,
}: {
  overview: ManagerOverview
  range: OwnerTodayRange
  rangeTotals: { replies: number; meetings: number; tasks: number }
  commercial: {
    proposals: number
    agreed: number
    invoiced: number
    collected: number
    currency: string | null
    windowDays: number
    available: boolean
  }
}) {
  const periodLabel = range === 'week' ? 'this week' : range === 'month' ? 'this month' : range === 'yesterday' ? 'yesterday' : 'today'
  const hasOutcome =
    overview.opportunities > 0 || overview.meetings > 0 || overview.wins > 0 || (commercial.available && commercial.proposals > 0)
  return (
    <section aria-label="Commercial progress">
      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Commercial"
          title="Commercial progress"
          hint={`Qualified opportunities and outcomes · ${periodLabel}`}
          action={
            <Link href="/opportunities" className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink">
              Opportunities <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        {hasOutcome ? (
          <>
            <div className="mt-4">
              <OpsStages
                label="Commercial stages"
                stages={[
                  { label: 'Opportunities', value: overview.opportunities, tone: 'cobalt' },
                  { label: 'Proposals', value: commercial.available ? commercial.proposals : 0, tone: 'accent' },
                  { label: 'Meetings', value: overview.meetings, tone: 'cobalt' },
                  { label: 'Wins', value: overview.wins, tone: 'success' },
                ]}
              />
            </div>
            {commercial.available ? (
              <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-ops-line/70 pt-4">
                {[
                  { label: 'Agreed', value: formatMoney(commercial.agreed, commercial.currency) },
                  { label: 'Invoiced', value: formatMoney(commercial.invoiced, commercial.currency) },
                  { label: 'Collected', value: formatMoney(commercial.collected, commercial.currency) },
                ].map((item) => (
                  <div key={item.label}>
                    <dt className="text-[11px] text-ops-stone">{item.label}</dt>
                    <dd className="mt-0.5 text-[15px] font-medium tabular-nums text-ops-ink">{item.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <p className="mt-3 text-[11px] text-ops-stone">
              {periodLabel}: {rangeTotals.replies} replies · {rangeTotals.meetings} meetings · {rangeTotals.tasks} tasks completed.
            </p>
          </>
        ) : (
          <div className="mt-4">
            <OpsEmpty
              title="No commercial outcomes in this period"
              body="Qualified opportunities, submitted proposals, booked meetings and wins will appear here as they are recorded."
            >
              <Link href="/opportunities" className="inline-flex items-center gap-1 rounded-lg bg-ops-ink px-2.5 py-1.5 text-[11px] font-medium text-ops-canvas">
                Review opportunities <ChevronRight className="size-3" aria-hidden />
              </Link>
            </OpsEmpty>
          </div>
        )}
      </OpsPanel>
    </section>
  )
}

// ── Activity feed ────────────────────────────────────────────────────────────

function ActivityFeed({ team, now, timeZone, businessDate }: { team: ManagerHomeTeamData; now: number; timeZone: string; businessDate: string }) {
  const [actor, setActor] = useState('all')
  const [channel, setChannel] = useState('all')
  const [category, setCategory] = useState('all')
  const actors = useMemo(() => [...new Set(team.activity.map((item) => item.actorName).filter((name): name is string => Boolean(name)))].sort(), [team.activity])
  const channels = useMemo(() => [...new Set(team.activity.map((item) => item.channel).filter((value): value is string => Boolean(value)))].sort(), [team.activity])
  const categories = useMemo(() => [...new Set(team.activity.map((item) => item.category).filter((value): value is string => Boolean(value)))].sort(), [team.activity])

  const items = useMemo(() => team.activity.filter((item) => {
    // The payload spans the trend window; a selected business date must show
    // only that day's events, never the last seven days.
    if (!isOnBusinessDate(item.occurredAt, timeZone, businessDate)) return false
    if (actor !== 'all' && item.actorName !== actor) return false
    if (channel !== 'all' && item.channel !== channel) return false
    if (category !== 'all' && item.category !== category) return false
    return true
  }), [team.activity, actor, channel, category, timeZone, businessDate])

  const grouped = useMemo(() => {
    // Related sequence: same actor and same company within 10 minutes.
    const out: Array<{ key: string; items: typeof items }> = []
    for (const item of items) {
      const last = out[out.length - 1]
      const prev = last?.items[last.items.length - 1]
      if (
        prev &&
        prev.actorId && prev.actorId === item.actorId &&
        prev.company && prev.company === item.company &&
        Math.abs(Date.parse(prev.occurredAt) - Date.parse(item.occurredAt)) <= 10 * 60_000
      ) {
        last.items.push(item)
      } else {
        out.push({ key: item.id, items: [item] })
      }
    }
    return out.slice(0, 8)
  }, [items])

  const select = 'h-8 rounded-lg bg-ops-surface px-2 text-[12px] text-ops-ink ring-1 ring-ops-line'

  return (
    <section aria-label="Recent activity">
      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Activity"
          title="What happened recently"
          hint="Canonical operational events · AI preparation and human execution are labelled by the record"
          action={
            <Link href="/team?tab=people" className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink">
              Full history <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="feed-actor">Filter by employee</label>
          <select id="feed-actor" className={select} value={actor} onChange={(event) => setActor(event.target.value)}>
            <option value="all">All employees</option>
            {actors.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          <label className="sr-only" htmlFor="feed-channel">Filter by channel</label>
          <select id="feed-channel" className={select} value={channel} onChange={(event) => setChannel(event.target.value)}>
            <option value="all">All channels</option>
            {channels.map((name) => <option key={name} value={name}>{channelLabel(name)}</option>)}
          </select>
          <label className="sr-only" htmlFor="feed-category">Filter by operation</label>
          <select id="feed-category" className={select} value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="all">All operations</option>
            {categories.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          <span className="ml-auto text-[11px] tabular-nums text-ops-stone">{items.length} events</span>
        </div>
        {grouped.length === 0 ? (
          <div className="mt-4">
            <OpsEmpty title="No events match" body="Broaden the filters, or the team has not recorded operational activity yet." />
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-ops-line/70 overflow-hidden rounded-xl bg-ops-surface ring-1 ring-ops-line">
            {grouped.map((group) => {
              const primary = group.items[0]
              const body = (
                <>
                  <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', CATEGORY_ICON[primary.category ?? 'note'])}>
                    <Inbox className="size-3.5" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-ops-ink">
                      <span className="font-medium">{primary.actorName ?? 'System'}</span>{' '}
                      <span className="text-ops-graphite">{primary.label.toLowerCase()}</span>
                      {group.items.length > 1 ? (
                        <OpsChip tone="accent" className="ml-2">{group.items.length} related</OpsChip>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] text-ops-graphite">
                      {[primary.company, primary.profileName, primary.channel ? channelLabel(primary.channel) : null].filter(Boolean).join(' · ') || primary.detail}
                    </span>
                  </span>
                  <span suppressHydrationWarning className="shrink-0 text-[11px] tabular-nums text-ops-stone">
                    {relativeWait(primary.occurredAt, now)}
                  </span>
                </>
              )
              if (!primary.href) {
                return <li key={group.key} className="flex items-start gap-3 px-4 py-3">{body}</li>
              }
              return (
                <li key={group.key}>
                  <Link href={primary.href} className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-ops-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40">
                    {body}
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </OpsPanel>
    </section>
  )
}

// ── Personal next actions (compact) ──────────────────────────────────────────

function PersonalNextActions({ personal }: { personal: RepWorkspaceData }) {
  const ranked = useMemo(() => rankActions(personal.allActions ?? []), [personal.allActions])
  const doNext = ranked.slice(0, 3)
  return (
    <section aria-label="My next actions">
      <OpsPanel>
        <OpsPanelHeader
          eyebrow="My work"
          title="Your next actions"
          hint="Secondary to the organization"
          action={
            <Link href="/chats?scope=me" className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink">
              My inbox <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="mt-3 grid grid-cols-3 gap-2">
          {[
            { label: 'Replies waiting', value: personal.day?.repliesWaiting ?? 0, href: '/chats?view=waiting_me&scope=me' },
            { label: 'Waiting on clients', value: personal.day?.waitingOnClient ?? 0, href: '/chats?view=waiting_them&scope=me' },
            { label: 'Follow-ups due', value: personal.day?.followUpsDue ?? 0, href: '/chats?view=followups&scope=me' },
          ].map((metric) => (
            <Link
              key={metric.label}
              href={metric.href}
              className="flex items-baseline justify-between gap-2 rounded-lg bg-ops-surface px-3 py-2 ring-1 ring-ops-line transition-colors hover:bg-ops-muted"
            >
              <span className="truncate text-[11px] text-ops-graphite">{metric.label}</span>
              <span className="text-[16px] font-medium tabular-nums text-ops-ink">{metric.value}</span>
            </Link>
          ))}
        </div>
        {doNext.length > 0 ? (
          <ol className="mt-3 space-y-1.5">
            {doNext.map((task, index) => (
              <li key={`${task.id}-${index}`}>
                <Link
                  href={actionDeepLink(task)}
                  className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-ops-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                >
                  <span className="w-5 shrink-0 text-[11px] font-medium tabular-nums text-ops-stone">{String(index + 1).padStart(2, '0')}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-ops-ink">{task.title}</span>
                    <span className="block truncate text-[11px] text-ops-stone">{humanWhyNow(task)}</span>
                  </span>
                  <OpsChip tone="accent">{primaryCtaLabel(task)}</OpsChip>
                </Link>
              </li>
            ))}
          </ol>
        ) : (
          <div className="mt-3">
            <OpsEmpty title="You're clear personally" body="Team attention is the priority." />
          </div>
        )}
      </OpsPanel>
    </section>
  )
}

// ── Commitments drill-down ───────────────────────────────────────────────────

function CommitmentsDrawer({
  open,
  onClose,
  rows,
  total,
  stale,
  actionable,
}: {
  open: boolean
  onClose: () => void
  rows: InboxCommitmentRow[] | null
  total: number
  stale: number
  actionable: number
}) {
  const [filter, setFilter] = useState<'all' | 'recent' | 'historical'>('all')
  const [repId, setRepId] = useState('all')

  const reps = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of rows ?? []) if (row.repId && row.repName) map.set(row.repId, row.repName)
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [rows])

  const visible = useMemo(() => {
    return (rows ?? []).filter((row) => {
      if (filter === 'recent' && row.stale) return false
      if (filter === 'historical' && !row.stale) return false
      if (repId !== 'all' && row.repId !== repId) return false
      return true
    })
  }, [rows, filter, repId])

  return (
    <V4Drawer
      open={open}
      onClose={onClose}
      width="max-w-2xl"
      title={
        <div>
          <p className="text-[15px] font-medium text-ink">Follow-up commitments</p>
          <p className="mt-0.5 text-[12px] text-stone">
            {total} due · {actionable} recently due · {stale} historical (&gt;14 days since the last outbound)
          </p>
        </div>
      }
    >
      <div className="px-5 py-4">
        {!rows ? (
          <OpsEmpty title="Records unavailable" body="The follow-up records could not be loaded. The count above is unchanged." />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <OpsSegmented
                size="sm"
                label="Filter commitments"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: `All ${rows.length}` },
                  { value: 'recent', label: 'Recently due' },
                  { value: 'historical', label: 'Historical' },
                ]}
              />
              <label className="inline-flex items-center gap-1.5 text-[11px] text-stone">
                Person
                <select
                  value={repId}
                  onChange={(event) => setRepId(event.target.value)}
                  className="h-8 rounded-lg border border-line bg-bone px-2 text-[12px] text-ink"
                >
                  <option value="all">Everyone</option>
                  {reps.map(([id, name]) => (
                    <option key={id} value={id}>{name}</option>
                  ))}
                </select>
              </label>
              <span className="ml-auto text-[11px] tabular-nums text-stone">
                Showing {visible.length} of {total}
              </span>
            </div>
            {visible.length === 0 ? (
              <div className="mt-4">
                <OpsEmpty title="No records match" body="Broaden the filter." />
              </div>
            ) : (
              <ul className="mt-4 space-y-1.5">
                {visible.map((row) => (
                  <li key={row.leadId}>
                    <Link
                      href={row.href}
                      className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-bone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                    >
                      <OpsAvatar name={row.repName ?? 'Unassigned'} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-ink">{row.company}</span>
                        <span className="block truncate text-[11px] text-stone">
                          {row.repName ?? 'Unassigned'}
                          {row.followUpLabel ? ` · ${row.followUpLabel}` : ''}
                          {row.ageDays != null ? ` · last outbound ${row.ageDays}d ago` : ' · no outbound recorded'}
                        </span>
                      </span>
                      <OpsChip tone={row.stale ? 'neutral' : 'warning'}>
                        {row.ageDays == null ? 'No outbound' : `${row.ageDays}d old`}
                      </OpsChip>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-[11px] text-stone">
              Follow-ups are the canonical Inbox authority: a lead is due when its cadence has elapsed and the client has not
              replied. Historical records are a backlog, not same-day work.
            </p>
          </>
        )}
      </div>
    </V4Drawer>
  )
}

// ── Owner home ───────────────────────────────────────────────────────────────

const RANGE_LABEL: Record<OwnerTodayRange, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'This week',
  month: 'This month',
}

export function V4ManagerHome({
  personal,
  team,
  error,
  greeting,
  timeZone,
  overview,
  reps = [],
  businessDate,
  trend,
  range = 'today',
  rangeTotals = { replies: 0, meetings: 0, tasks: 0 },
  organization = { requirement: 0, completed: 0, remaining: 0, available: false },
  commercial = {
    proposals: 0,
    agreed: 0,
    invoiced: 0,
    collected: 0,
    currency: null,
    windowDays: 1,
    available: false,
  },
  activityTimeline = null,
  commitmentRows = null,
  now = 0,
}: {
  personal: RepWorkspaceData
  team: ManagerHomeTeamData
  error?: boolean
  greeting: string
  timeZone?: string
  overview?: ManagerOverview
  reps?: Array<{ id: string; name: string }>
  businessDate?: string
  trend?: TeamTrendPoint[] | null
  range?: OwnerTodayRange
  rangeTotals?: { replies: number; meetings: number; tasks: number }
  organization?: { requirement: number; completed: number; remaining: number; available: boolean }
  commercial?: {
    proposals: number
    agreed: number
    invoiced: number
    collected: number
    currency: string | null
    windowDays: number
    available: boolean
  }
  activityTimeline?: ManagerActivityTimeline | null
  commitmentRows?: InboxCommitmentRow[] | null
  now?: number
}) {
  const router = useRouter()
  const [lastRefresh, setLastRefresh] = useState<number | null>(null)
  const [commitmentsOpen, setCommitmentsOpen] = useState(false)

  useEffect(() => {
    const id = setInterval(() => {
      router.refresh()
      setLastRefresh(Date.now())
    }, 60_000)
    return () => clearInterval(id)
  }, [router])

  // The snapshot date is the single authority: a range selection resolves its
  // own date server-side, and a calendar selection replaces the range. Sending
  // the current date along with "yesterday" made the selector label a date it
  // never showed.
  function selectRange(value: string) {
    const params = new URLSearchParams()
    if (value !== 'today') params.set('range', value)
    const query = params.toString()
    router.push(query ? `/dashboard?${query}` : '/dashboard')
  }

  function changeDate(value: string) {
    const params = new URLSearchParams()
    if (value) params.set('date', value)
    const query = params.toString()
    router.push(query ? `/dashboard?${query}` : '/dashboard')
  }

  function shiftDate(delta: number) {
    if (!businessDate) return
    const [year, month, day] = businessDate.split('-').map(Number)
    const next = new Date(Date.UTC(year, month - 1, day) + delta * MS_PER_DAY)
    changeDate(
      `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`,
    )
  }

  const isWorkingDay = team.workday?.isWorkingDay ?? true
  const zone = timeZone ?? 'UTC'
  // Organization-local "today", never the browser's UTC date: in Asia/Karachi a
  // UTC ceiling blocked selecting the current business date late in the evening.
  const todayOrgDate = orgDateInZone(now, zone)

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Today"
        title={`Good ${greeting}, ${personal.rep.name.split(' ')[0]}`}
        description={
          <>
            {team.teamName} · {team.memberCount} {team.memberCount === 1 ? 'person' : 'people'}
            {team.needsAttentionCount > 0 ? ` · ${team.needsAttentionCount} need attention` : ' · on track'}
          </>
        }
        meta={
          <span className="inline-flex flex-wrap items-center gap-1.5 text-[12px] text-ops-graphite">
            <span className="text-ops-stone">Business date</span>
            <span className="font-medium text-ops-ink" data-testid="business-date">{businessDate || '—'}</span>
            <span className="text-ops-stone">· {zone}</span>
            <span className="text-ops-stone">
              · auto-refresh 60s
              {lastRefresh ? ` · updated ${formatTimeInTimezone(new Date(lastRefresh).toISOString(), zone)}` : ''}
            </span>
          </span>
        }
        action={
          <>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                aria-label="Previous day"
                onClick={() => shiftDate(-1)}
                className="flex size-9 items-center justify-center rounded-lg bg-ops-surface text-ops-graphite ring-1 ring-ops-line transition-colors hover:text-ops-ink active:scale-[0.98]"
              >
                <ChevronLeft className="size-4" aria-hidden />
              </button>
              <label className="inline-flex items-center gap-1.5 text-[12px] text-ops-graphite">
                <span>Period</span>
                <select
                  aria-label="Period"
                  className="h-9 rounded-lg bg-ops-surface px-2 text-[12px] text-ops-ink ring-1 ring-ops-line"
                  value={range}
                  onChange={(event) => selectRange(event.target.value)}
                >
                  {OWNER_TODAY_RANGES.map((value) => (
                    <option key={value} value={value}>{RANGE_LABEL[value]}</option>
                  ))}
                </select>
              </label>
              {businessDate ? (
                <label className="inline-flex items-center gap-1.5 text-[12px] text-ops-graphite">
                  <span>Date</span>
                  <input
                    type="date"
                    className="h-9 rounded-lg bg-ops-surface px-2 text-[12px] text-ops-ink ring-1 ring-ops-line"
                    value={businessDate}
                    max={todayOrgDate || undefined}
                    onChange={(event) => changeDate(event.target.value)}
                  />
                </label>
              ) : null}
              <button
                type="button"
                aria-label="Next day"
                onClick={() => shiftDate(1)}
                disabled={!businessDate || !todayOrgDate || businessDate >= todayOrgDate}
                className="flex size-9 items-center justify-center rounded-lg bg-ops-surface text-ops-graphite ring-1 ring-ops-line transition-colors hover:text-ops-ink active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronRight className="size-4" aria-hidden />
              </button>
            </div>
            {reps.length > 0 ? <TeamFollowUp reps={reps} label="Add follow-up" onCreated={() => router.refresh()} /> : null}
            <Link
              href="/tasks?assign=1"
              className="inline-flex items-center gap-1.5 rounded-lg bg-ops-ink px-3 py-2 text-[13px] font-medium text-ops-canvas transition-transform active:scale-[0.98]"
            >
              <UserPlus className="size-3.5" aria-hidden />
              Assign task
            </Link>
          </>
        }
      />

      {error ? (
        <div role="alert" className="flex items-center gap-2 rounded-xl bg-ops-warning/10 px-4 py-3 text-[12px] text-ops-ink ring-1 ring-ops-warning/25">
          <AlertTriangle className="size-4 shrink-0 text-ops-warning" aria-hidden />
          Could not load some team data. Sections that depend on it are omitted rather than shown as zero.
        </div>
      ) : null}

      {overview ? (
        <>
          <ExecutiveStrip
            overview={overview}
            team={team}
            timeline={activityTimeline}
            trend={trend}
            range={range}
            organization={organization}
            commercial={commercial}
            onOpenCommitments={() => setCommitmentsOpen(true)}
          />
          <TeamRoster rows={overview.rows} isWorkingDay={isWorkingDay} now={now} />
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)] xl:items-start">
            <div className="min-w-0 space-y-5">
              <AttentionCenter team={team} reps={reps} onCreated={() => router.refresh()} />
              <ActivityFeed team={team} now={now} timeZone={zone} businessDate={businessDate ?? ''} />
            </div>
            <div className="min-w-0 space-y-5">
              <ActivityTimelinePanel team={team} timeline={activityTimeline} timeZone={zone} now={now} businessDate={businessDate ?? ''} />
              <CommercialPanel overview={overview} range={range} rangeTotals={rangeTotals} commercial={commercial} />
              <PersonalNextActions personal={personal} />
            </div>
          </div>
          <CommitmentsDrawer
            open={commitmentsOpen}
            onClose={() => setCommitmentsOpen(false)}
            rows={commitmentRows}
            total={overview.commitments}
            stale={overview.staleFollowUps}
            actionable={overview.actionableFollowUps}
          />
        </>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)] xl:items-start">
          <PersonalNextActions personal={personal} />
          <div className="min-w-0">
            <OpsPanel>
              <OpsPanelHeader eyebrow="Team" title="Team data unavailable" hint="Your personal work is still available." />
              <div className="mt-4">
                <OpsEmpty title="Team overview could not be loaded" body="Nothing is shown as zero. Retry from the browser, or open Admin → System." />
              </div>
            </OpsPanel>
          </div>
        </div>
      )}
    </div>
  )
}
