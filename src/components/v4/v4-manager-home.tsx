'use client'

/**
 * Relay Owner Today — a business-operations command center.
 *
 * The first viewport answers six questions: how is the company performing, who
 * is working, what are they working on, what needs my attention, are we making
 * commercial progress, and is Relay operating. Every figure comes from the
 * canonical manager-home payload; the composition is deliberate (overview →
 * live operations → attention/commercial → activity), never a vertical stack of
 * identical panels. No second metric authority, no surveillance inference.
 */
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, Clock3 } from 'lucide-react'
import { cn } from 'cn'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import type { ManagerHomeTeamData } from '@/lib/team/manager-home-summary'
import type { AttentionSignal } from '@/lib/team/attention-policy'
import type { ManagerOverview, ManagerRepOverviewRow } from '@/lib/team/manager-overview'
import { OWNER_TODAY_RANGES, type OwnerTodayRange } from '@/lib/team/owner-today-range'
import {
  actionDeepLink,
  humanWhyNow,
  primaryCtaLabel,
  rankActions,
  relativeWait,
} from '@/lib/rep-home/action-presentation'
import {
  V4Avatar,
  V4Chip,
  V4Empty,
  V4Panel,
  V4PanelHeader,
  V4StatStrip,
} from '@/components/v4/primitives'
import { TeamTrendChart } from '@/components/operations/team-trend-chart'
import type { TeamTrendPoint } from '@/lib/operations/team-trend'
import { PageHeader } from '@/components/ui/page-header'
import { TeamFollowUp } from '@/components/team/team-follow-up'

// ── Work-state vocabulary ────────────────────────────────────────────────────

type WorkState = {
  label: string
  tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'
}

/**
 * State is derived only from canonical records. "No recent activity" is never
 * reported as "idle"; an open tab is never reported as "working".
 */
function workState(row: ManagerRepOverviewRow, isWorkingDay: boolean): WorkState {
  if (row.availability === 'UNAVAILABLE') return { label: 'On leave', tone: 'info' }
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
      return isWorkingDay
        ? { label: 'Not started', tone: 'neutral' }
        : { label: 'Not working', tone: 'neutral' }
    default:
      return { label: 'Unknown', tone: 'neutral' }
  }
}

const STATE_DOT: Record<WorkState['tone'], string> = {
  success: 'bg-status-success',
  warning: 'bg-status-warning',
  danger: 'bg-status-danger',
  info: 'bg-cobalt',
  neutral: 'bg-stone/50',
}

/** Money with currency when known; raw number when the currency is unknown. */
function formatMoney(value: number, currency: string | null): string {
  if (!currency) return String(value)
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(value)
  } catch {
    return `${currency} ${value}`
  }
}

/** Time-only in the org zone; "—" when the instant is missing or invalid. */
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

/** A 00:00–23:59 policy is "all day", not a literal shift to print. */
function isAllDayWorkday(start: string, end: string): boolean {
  return start.slice(0, 5) === '00:00' && end.slice(0, 5) >= '23:00'
}

function freshness(row: ManagerRepOverviewRow, now: number): string {
  if (!row.lastActivityAt) return 'No activity recorded'
  return relativeWait(row.lastActivityAt, now)
}

// ── Executive overview ───────────────────────────────────────────────────────

function ExecutiveOverview({
  overview,
  team,
  range,
  rangeTotals,
  organization,
  commercial,
}: {
  overview: ManagerOverview
  team: ManagerHomeTeamData
  range: OwnerTodayRange
  rangeTotals: { replies: number; meetings: number; tasks: number }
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
  const rows = overview.rows
  const onLeave = rows.filter((row) => row.availability === 'UNAVAILABLE').length
  const periodLabel =
    range === 'today'
      ? 'today'
      : range === 'yesterday'
        ? 'yesterday'
        : range === 'week'
          ? 'this week'
          : 'this month'
  const trendLabel = range === 'week' ? 'this week' : range === 'month' ? 'this month' : 'the last 14 days'
  const pct = overview.targetTotal > 0 ? Math.round((overview.targetCompleted / overview.targetTotal) * 100) : 0

  return (
    <section aria-label="Executive overview">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Executive overview"
          title="Company performance"
          hint={`Scope: managed team · business date ${overview.businessDate}`}
          action={
            <span className="inline-flex items-center gap-1.5 text-[11px] text-stone">
              <Clock3 className="size-3.5" aria-hidden />
              {team.workday
                ? team.workday.isWorkingDay
                  ? isAllDayWorkday(team.workday.start, team.workday.end)
                    ? `Working day · ${Math.round(team.workday.progress * 100)}% elapsed`
                    : `Workday ${team.workday.start.slice(0, 5)}–${team.workday.end.slice(0, 5)} · ${Math.round(team.workday.progress * 100)}% elapsed`
                  : 'Non-working day'
                : 'Operating calendar unavailable'}
            </span>
          }
        />
        <div className="mt-4 space-y-5">
          <div>
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">People</p>
            <V4StatStrip
              columns={5}
              items={[
                {
                  key: 'scheduled',
                  label: 'Scheduled today',
                  value: overview.headcount,
                  hint: 'managed team',
                  href: '/team',
                  definition: 'Reps on a managed team with a working day on the selected business date.',
                },
                {
                  key: 'profilesCovered',
                  label: 'Profiles covered',
                  value: `${overview.covered} / ${overview.profileCount}`,
                  hint: `${overview.missingCoverage} missing`,
                  href: '/team',
                  tone: overview.missingCoverage > 0 ? 'danger' : 'neutral',
                  definition: 'Profiles in the full coverage plan with a seated primary operator, for the selected date. A different count from the people on shift.',
                },
                {
                  key: 'working',
                  label: 'Working now',
                  value: `${overview.workingNow} / ${overview.headcount}`,
                  hint: 'checked in and on pace',
                  href: '/team',
                  definition: 'Reps whose rep-day state is ACTIVE or READY_TO_CLOSE at the selected date.',
                },
                {
                  key: 'attention',
                  label: 'Need attention',
                  value: overview.needsAttention,
                  hint: `${overview.critical} critical`,
                  href: '/team',
                  tone: overview.needsAttention > 0 ? 'danger' : 'neutral',
                  definition: 'Reps with at least one canonical attention signal (replies, follow-ups, overdue tasks, coverage).',
                },
                {
                  key: 'leave',
                  label: 'On leave',
                  value: onLeave,
                  hint: 'explicit availability',
                  definition: 'Reps marked UNAVAILABLE for the business date in the availability authority.',
                },
              ]}
            />
          </div>
          <div className="border-t border-line/70 pt-5">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Work</p>
            <V4StatStrip
              columns={5}
              items={[
                {
                  key: 'completed',
                  label: 'Completed today',
                  value: overview.targetCompleted,
                  hint: 'personal allocations',
                  href: '/tasks?source=ASSIGNED&view=all',
                  definition: 'Sum of completed daily-target units across managed reps for the selected date.',
                },
                {
                  key: 'remaining',
                  label: 'Remaining',
                  value: overview.targetRemaining,
                  hint: `${pct}% of personal target`,
                  href: '/tasks?source=ASSIGNED&view=all',
                  tone: overview.targetRemaining > 0 ? 'warning' : 'success',
                  definition: 'Sum of (personal daily target − completed), floored at zero. Personal allocations only.',
                },
                {
                  key: 'orgRequirement',
                  label: 'Organization requirement',
                  value: organization.available ? organization.remaining : '—',
                  hint: organization.available ? `of ${organization.requirement} required` : 'Unavailable',
                  href: '/admin/targets',
                  tone: organization.available && organization.remaining > 0 ? 'warning' : 'success',
                  definition: 'Targetable lanes across every account, from the canonical accountability ledger. A different population from personal allocations — the two are never summed.',
                },
                {
                  key: 'overdue',
                  label: 'Overdue tasks',
                  value: overview.overdueTasks,
                  href: '/tasks?view=overdue&source=ASSIGNED',
                  tone: overview.overdueTasks > 0 ? 'danger' : 'neutral',
                  definition: 'Open assigned tasks past their due date, as of the selected date close (past days) or now (today).',
                },
                {
                  key: 'blocked',
                  label: 'Blocked',
                  value: overview.waitingTasks,
                  href: '/tasks?source=ASSIGNED&view=all',
                  tone: overview.waitingTasks > 0 ? 'warning' : 'neutral',
                  definition: 'Open assigned tasks in the WAITING state.',
                },
              ]}
            />
          </div>
          <div className="border-t border-line/70 pt-5">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">
              Commercial · {periodLabel}
            </p>
            <V4StatStrip
              columns={4}
              items={[
                {
                  key: 'opportunities',
                  label: 'Opportunities',
                  value: overview.opportunities,
                  hint: 'qualified open leads',
                  href: '/opportunities',
                  definition: 'Open leads qualified STRONG or WORTH_PURSUING for the selected date.',
                },
                {
                  key: 'meetings',
                  label: 'Meetings',
                  value: overview.meetings,
                  hint: 'booked today',
                  href: '/reports/sales',
                  definition: 'MEETING_BOOKED outcome events for the selected date.',
                },
                {
                  key: 'wins',
                  label: 'Wins',
                  value: overview.wins,
                  hint: 'contracts won',
                  href: '/reports/revenue',
                  definition: 'CLIENT_WON outcome events for the selected date.',
                },
                {
                  key: 'proposals',
                  label: 'Proposals',
                  value: commercial.available ? commercial.proposals : '—',
                  hint: commercial.available ? periodLabel : 'Unavailable',
                  href: '/reports/activity',
                  definition: 'Proposal prepared / applied / submitted action events in the period, across the managed team.',
                },
              ]}
            />
          </div>
          <div className="border-t border-line/70 pt-5">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">
              Revenue · last {commercial.windowDays} {commercial.windowDays === 1 ? 'day' : 'days'} by recording date
            </p>
            <V4StatStrip
              columns={3}
              items={[
                {
                  key: 'agreed',
                  label: 'Agreed',
                  value: commercial.available ? formatMoney(commercial.agreed, commercial.currency) : '—',
                  hint: commercial.available ? 'contract value' : 'Unavailable',
                  href: '/reports/revenue',
                  definition: 'Sum of client_contracts.budget_earned for the managed team in the window. Never merged with collected.',
                },
                {
                  key: 'invoiced',
                  label: 'Invoiced',
                  value: commercial.available ? formatMoney(commercial.invoiced, commercial.currency) : '—',
                  hint: commercial.available ? 'invoiced amount' : 'Unavailable',
                  href: '/reports/revenue',
                  definition: 'Sum of client_contracts.invoiced_amount for the managed team in the window.',
                },
                {
                  key: 'collected',
                  label: 'Collected',
                  value: commercial.available ? formatMoney(commercial.collected, commercial.currency) : '—',
                  hint: commercial.available ? 'money collected' : 'Unavailable',
                  href: '/reports/revenue',
                  definition: 'Sum of client_contracts.collected_amount for the managed team in the window. Distinct from agreed.',
                },
              ]}
            />
          </div>
        </div>
      </V4Panel>
    </section>
  )
}

// ── Live team operations ─────────────────────────────────────────────────────

function TeamOperations({
  rows,
  isWorkingDay,
  now,
  timeZone,
}: {
  rows: ManagerRepOverviewRow[]
  isWorkingDay: boolean
  now: number
  timeZone: string
}) {
  return (
    <section aria-label="Live team operations">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Live operations"
          title="Who is working"
          hint="One row per person · state from canonical records, never an open tab"
          action={
            <Link
              href="/team"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
            >
              People directory <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        {rows.length === 0 ? (
          <div className="mt-4">
            <V4Empty compact title="No people on this team yet" body="Add people from Team → People to start." />
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-xl ring-1 ring-line" tabIndex={0} role="region" aria-label="Team operations, horizontally scrollable">
            <table className="w-full min-w-[1120px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line text-[10px] uppercase tracking-[0.14em] text-stone">
                  <th scope="col" className="px-3 py-2 font-medium">Person</th>
                  <th scope="col" className="px-3 py-2 font-medium">Work status</th>
                  <th scope="col" className="px-3 py-2 font-medium">Check-in</th>
                  <th scope="col" className="px-3 py-2 font-medium">Current work</th>
                  <th scope="col" className="px-3 py-2 font-medium">Profile</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Today</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Replies</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Overdue</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Quality</th>
                  <th scope="col" className="px-3 py-2 font-medium">Last activity</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const state = workState(row, isWorkingDay)
                  return (
                    <tr key={row.repId} className="border-b border-line/60 last:border-0 hover:bg-bone-raised/50">
                      <td className="px-3 py-2.5">
                        <Link href={`/team/${row.repId}`} className="flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40">
                          <V4Avatar name={row.repName} size="sm" />
                          <span className="min-w-0">
                            <span className="block truncate text-[13px] font-medium text-ink">{row.repName}</span>
                            <span className="block text-[10px] text-stone">{row.status}</span>
                          </span>
                        </Link>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-flex items-center gap-1.5 text-[12px] text-graphite">
                          <span className={cn('size-1.5 rounded-full', STATE_DOT[state.tone])} aria-hidden />
                          {state.label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-[12px] tabular-nums text-graphite">
                        {row.checkInAt ? formatTimeInTimezone(row.checkInAt, timeZone) : '—'}
                      </td>
                      <td className="max-w-[220px] px-3 py-2.5">
                        <span className="block truncate text-[12px] text-graphite" title={row.currentWork ?? undefined}>
                          {row.currentWork ?? '—'}
                        </span>
                      </td>
                      <td className="max-w-[220px] px-3 py-2.5">
                        <span className="block truncate text-[12px] text-graphite">
                          {row.primaryProfile ?? row.activeProfile ?? 'No profile assigned'}
                        </span>
                        {row.backupProfiles.length > 0 && (
                          <span className="block truncate text-[10px] text-stone">
                            Backup: {row.backupProfiles.join(', ')}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[12px] tabular-nums text-ink">
                        {row.target > 0 ? `${row.completed} / ${row.target}` : '—'}
                        {(row.requiredRemaining ?? 0) > 0 && row.target === 0 && (
                          <span className="block text-[10px] text-status-warning">{row.requiredRemaining} required</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[12px] tabular-nums text-graphite">
                        {row.repliesWaiting || '—'}
                      </td>
                      <td className={cn('px-3 py-2.5 text-right text-[12px] tabular-nums', row.overdue > 0 ? 'text-status-danger' : 'text-graphite')}>
                        {row.overdue || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[12px] tabular-nums">
                        {(row.qualityFlags ?? 0) > 0 ? (
                          <Link
                            href={`/team/${row.repId}`}
                            className="text-status-warning hover:underline"
                            title="Open communication-quality flags"
                          >
                            {row.qualityFlags}
                          </Link>
                        ) : (
                          <span className="text-stone">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-stone">{freshness(row, now)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </V4Panel>
    </section>
  )
}

// ── Attention grouped by person ──────────────────────────────────────────────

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
    const byRep = new Map<string, AttentionSignal[]>()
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
        const rank = (group: { signals: AttentionSignal[] }) =>
          Math.min(...group.signals.map((s) => (s.severity === 'critical' ? 0 : s.severity === 'attention' ? 1 : 2)))
        return rank(a) - rank(b) || b.signals.length - a.signals.length || a.repName.localeCompare(b.repName)
      })
  }, [team.attention])

  const overdue = useMemo(
    () => (team.metrics.followUpsOverdue ?? 0),
    [team.metrics.followUpsOverdue],
  )

  return (
    <section aria-label="Who needs attention">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Attention"
          title="What needs my attention"
          hint={`${grouped.length} ${grouped.length === 1 ? 'person' : 'people'} · one row per person, not per signal`}
          action={
            reps.length > 0 ? (
              <TeamFollowUp reps={reps} label="Add follow-up" onCreated={onCreated} />
            ) : undefined
          }
        />
        {grouped.length === 0 ? (
          <div className="mt-4">
            <V4Empty compact title="Team is on track" body="No overdue replies, follow-ups, tasks or coverage gaps need attention." />
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
            {grouped.map((group) => {
              const primary = group.signals[0]
              return (
                <li key={group.repId} className="flex items-start gap-3 px-4 py-3">
                  <V4Avatar name={group.repName} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Link
                        href={`/team/${group.repId}`}
                        className="text-[13px] font-medium text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                      >
                        {group.repName}
                      </Link>
                      <V4Chip tone={primary.severity === 'critical' ? 'danger' : 'warning'}>{primary.severity}</V4Chip>
                    </div>
                    <ul className="mt-1 space-y-0.5">
                      {group.signals.map((signal) => (
                        <li key={`${signal.category}-${signal.repId}`} className="text-[12px] text-graphite">
                          {signal.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <Link
                    href={primary.href}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-bone px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink"
                  >
                    {primary.category === 'FOLLOWUPS_OVERDUE' ? 'Follow up' : 'Open'}
                    <ChevronRight className="size-3" aria-hidden />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
        {overdue > 0 && (
          <p className="mt-3 text-[11px] text-stone">
            {overdue} overdue follow-up{overdue === 1 ? '' : 's'} across the team. Follow-ups are client commitments, not raw volume.
          </p>
        )}
      </V4Panel>
    </section>
  )
}

// ── Commercial health ────────────────────────────────────────────────────────

function CommercialHealth({
  overview,
  trend,
  rangeTotals,
  range,
}: {
  overview: ManagerOverview
  trend?: TeamTrendPoint[] | null
  rangeTotals: { replies: number; meetings: number; tasks: number }
  range: OwnerTodayRange
}) {
  const rangeLabel = range === 'week' ? 'this week' : range === 'month' ? 'this month' : 'last 14 days'
  return (
    <section aria-label="Commercial health">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Commercial"
          title="Commercial health"
          hint="Qualified opportunities, meetings and wins"
          action={
            <Link
              href="/opportunities"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
            >
              Opportunities <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="mt-4 grid grid-cols-3 gap-2">
          {[
            { label: 'Opportunities', value: overview.opportunities, href: '/opportunities' },
            { label: 'Meetings', value: overview.meetings, href: '/reports/sales' },
            { label: 'Wins', value: overview.wins, href: '/reports/revenue' },
          ].map((item) => (
            <Link
              key={item.label}
              href={item.href}
              className="rounded-lg bg-bone-raised px-3 py-2 ring-1 ring-line transition-colors hover:bg-bone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              <span className="block text-[11px] text-graphite">{item.label}</span>
              <span className="mt-0.5 block text-[18px] font-light tabular-nums text-ink">{item.value}</span>
            </Link>
          ))}
        </div>
        <div className="mt-4 border-t border-line/70 pt-4">
          <p className="mb-2 text-[11px] text-stone">Events per day · replies, meetings and completed tasks</p>
          {trend && trend.length > 0 ? (
            <TeamTrendChart data={trend} />
          ) : (
            <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[13px] text-graphite">
              No team activity recorded in this period.
            </p>
          )}
        </div>
        <p className="mt-3 text-[11px] text-stone">
          {rangeLabel}: {rangeTotals.replies} replies · {rangeTotals.meetings} meetings · {rangeTotals.tasks} tasks completed.
          Agreed and collected revenue are not tracked here — see Revenue.
        </p>
      </V4Panel>
    </section>
  )
}

// ── Activity stream ──────────────────────────────────────────────────────────

function ActivityStream({ team, now }: { team: ManagerHomeTeamData; now: number }) {
  const [actor, setActor] = useState('all')
  const [category, setCategory] = useState('all')

  const actors = useMemo(
    () => [...new Set(team.activity.map((item) => item.actorName).filter((name): name is string => Boolean(name)))].sort(),
    [team.activity],
  )
  const categories = useMemo(
    () => [...new Set(team.activity.map((item) => item.category).filter((value): value is string => Boolean(value)))].sort(),
    [team.activity],
  )
  const items = useMemo(
    () =>
      team.activity.filter((item) => {
        if (actor !== 'all' && item.actorName !== actor) return false
        if (category !== 'all' && item.category !== category) return false
        return true
      }),
    [team.activity, actor, category],
  )

  const select =
    'h-8 rounded-lg border border-line bg-bone px-2 text-[12px] text-ink disabled:opacity-50'

  return (
    <section aria-label="Organization activity">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Activity"
          title="What happened recently"
          hint="Canonical operational events · AI preparation and human execution are labelled by the record"
          action={
            <span className="text-[11px] text-stone">
              {items.length} of {team.activity.length} events
            </span>
          }
        />
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="activity-actor">Filter by employee</label>
          <select id="activity-actor" className={select} value={actor} onChange={(event) => setActor(event.target.value)}>
            <option value="all">All employees</option>
            {actors.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
          <label className="sr-only" htmlFor="activity-category">Filter by event type</label>
          <select id="activity-category" className={select} value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="all">All event types</option>
            {categories.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </div>
        {items.length === 0 ? (
          <div className="mt-4">
            <V4Empty compact title="No events match" body="Broaden the filters, or the team has not recorded operational activity yet." />
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
            {items.map((item) => {
              const body = (
                <>
                  <V4Avatar name={item.actorName ?? 'System'} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] text-ink">
                      <span className="font-medium">{item.actorName ?? 'System'}</span>
                      <span className="text-graphite"> {item.label.toLowerCase()}</span>
                    </p>
                    <p className="mt-0.5 truncate text-[12px] text-graphite">
                      {[item.company, item.profileName, item.channel].filter(Boolean).join(' · ') || item.detail}
                    </p>
                  </div>
                  <span suppressHydrationWarning className="shrink-0 text-[11px] tabular-nums text-stone">
                    {relativeWait(item.occurredAt, now)}
                  </span>
                </>
              )
              // A row with no record link is still an honest event, but it is not
              // a dead control: render it as text rather than a link to '#'.
              if (!item.href) {
                return (
                  <li key={item.id} className="flex items-start gap-3 px-4 py-3">
                    {body}
                  </li>
                )
              }
              return (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-bone-raised/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                  >
                    {body}
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </V4Panel>
    </section>
  )
}

// ── Personal next actions ────────────────────────────────────────────────────

function PersonalNextActions({ personal, now }: { personal: RepWorkspaceData; now: number }) {
  const ranked = useMemo(() => rankActions(personal.allActions ?? []), [personal.allActions])
  const doNext = ranked.slice(0, 3)
  return (
    <section aria-label="My next actions">
      <V4Panel>
        <V4PanelHeader
          eyebrow="My work"
          title="Your next actions"
          hint="Across your active profiles"
          action={
            <Link
              href="/chats?scope=me"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              My inbox <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {[
            { label: 'Replies waiting', value: personal.day?.repliesWaiting ?? 0, href: '/chats?view=waiting_me&scope=me' },
            { label: 'Waiting on clients', value: personal.day?.waitingOnClient ?? 0, href: '/chats?view=waiting_them&scope=me' },
            { label: 'Follow-ups due', value: personal.day?.followUpsDue ?? 0, href: '/chats?view=followups&scope=me' },
          ].map((metric) => (
            <Link
              key={metric.label}
              href={metric.href}
              className="flex items-baseline justify-between gap-2 rounded-lg bg-bone-raised px-3 py-2 ring-1 ring-line transition-colors hover:bg-bone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              <span className="text-[11px] text-graphite">{metric.label}</span>
              <span className="text-[18px] font-light tabular-nums text-ink">{metric.value}</span>
            </Link>
          ))}
        </div>
        {doNext.length > 0 ? (
          <ol className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
            {doNext.map((task, i) => (
              <li key={`${task.id}-${i}`}>
                <Link
                  href={actionDeepLink(task)}
                  className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-bone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                >
                  <span className="w-6 shrink-0 pt-0.5 text-[11px] font-medium tabular-nums text-stone">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink">{task.title}</p>
                    <p className="mt-0.5 truncate text-[12px] text-graphite">{humanWhyNow(task)}</p>
                    {task.createdAt && (
                      <p suppressHydrationWarning className="mt-0.5 text-[11px] text-stone">
                        {relativeWait(task.createdAt, now)}
                      </p>
                    )}
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-solid px-2 py-1 text-[11px] font-medium text-on-solid">
                    {primaryCtaLabel(task)}
                    <ChevronRight className="size-3" aria-hidden />
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        ) : (
          <div className="mt-4">
            <V4Empty compact title="You're clear personally" body="Team attention above is the priority." />
          </div>
        )}
      </V4Panel>
    </section>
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
  trend = null,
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
  now = 0,
}: {
  personal: RepWorkspaceData
  team: ManagerHomeTeamData
  error?: boolean
  /** Server-computed in the viewer's timezone so SSR and hydration agree. */
  greeting: string
  /** Org timezone — the one zone the server and client both render in. */
  timeZone?: string
  /** The 30-second team overview. Omitted on the QA harness. */
  overview?: ManagerOverview
  /** Assignable reps for reassign and follow-ups. */
  reps?: Array<{ id: string; name: string }>
  /** Selected business date (YYYY-MM-DD). */
  businessDate?: string
  /** Canonical team trend; null when the aggregate is unavailable. */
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
  /** Server render instant; keeps overdue classification stable across hydration. */
  now?: number
}) {
  const router = useRouter()
  const [lastRefresh, setLastRefresh] = useState<number | null>(null)

  // Bounded polling: refresh the server-rendered dashboard every 60s so new
  // recorded operations appear without a full page load. No websocket, no
  // invisible surveillance — only the same canonical reads the page already
  // performs. A failed refresh keeps the last good render.
  useEffect(() => {
    const id = setInterval(() => {
      router.refresh()
      setLastRefresh(Date.now())
    }, 60_000)
    return () => clearInterval(id)
  }, [router])

  function selectRange(value: string) {
    const params = new URLSearchParams()
    if (value !== 'today') params.set('range', value)
    if (businessDate) params.set('date', businessDate)
    const query = params.toString()
    router.push(query ? `/dashboard?${query}` : '/dashboard')
  }

  function changeDate(value: string) {
    const params = new URLSearchParams()
    if (value) params.set('date', value)
    if (range !== 'today') params.set('range', range)
    const query = params.toString()
    router.push(query ? `/dashboard?${query}` : '/dashboard')
  }

  const isWorkingDay = team.workday?.isWorkingDay ?? true

  return (
    <div className="space-y-8">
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
          <span className="inline-flex items-center gap-1.5 text-[12px] text-graphite">
            <span className="text-stone">Business date</span>
            <span className="font-medium text-ink">{businessDate || '—'}</span>
            {timeZone ? <span className="text-stone">· {timeZone}</span> : null}
            <span className="text-stone">
              · auto-refresh 60s
              {lastRefresh ? ` · updated ${formatTimeInTimezone(new Date(lastRefresh).toISOString(), timeZone ?? 'UTC')}` : ''}
            </span>
          </span>
        }
        action={
          <>
            <label className="inline-flex items-center gap-1.5 text-[12px] text-graphite">
              <span>Period</span>
              <select
                aria-label="Period"
                className="h-9 rounded-lg border border-line bg-bone-raised px-2 text-[12px] text-ink"
                value={range}
                onChange={(event) => selectRange(event.target.value)}
              >
                {OWNER_TODAY_RANGES.map((value) => (
                  <option key={value} value={value}>{RANGE_LABEL[value]}</option>
                ))}
              </select>
            </label>
            {businessDate && (
              <label className="inline-flex items-center gap-1.5 text-[12px] text-graphite">
                <span>Date</span>
                <input
                  type="date"
                  className="h-9 rounded-lg border border-line bg-bone-raised px-2 text-[12px] text-ink"
                  value={businessDate}
                  max={new Date(now).toISOString().slice(0, 10)}
                  onChange={(event) => changeDate(event.target.value)}
                />
              </label>
            )}
            {reps.length > 0 && <TeamFollowUp reps={reps} label="Add follow-up" onCreated={() => router.refresh()} />}
            <Link
              href="/tasks?assign=1"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bone-raised px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-bone"
            >
              Assign task
            </Link>
            <Link
              href="/admin/system"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bone-raised px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-bone"
            >
              System health
            </Link>
          </>
        }
      />

      {error && (
        <div role="alert" className="rounded-xl border border-status-warning/30 bg-status-warning/5 px-4 py-3 text-[12px] text-graphite">
          Could not load some team data. The sections below that depend on it are omitted rather than shown as zero.
        </div>
      )}

      {overview ? (
        <>
          <ExecutiveOverview
            overview={overview}
            team={team}
            range={range}
            rangeTotals={rangeTotals}
            organization={organization}
            commercial={commercial}
          />
          <TeamOperations
            rows={overview.rows}
            isWorkingDay={isWorkingDay}
            now={now}
            timeZone={timeZone ?? 'UTC'}
          />
          <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)] xl:items-start">
            <div className="min-w-0 space-y-8">
              <AttentionByPerson
                team={team}
                reps={reps}
                onCreated={() => router.refresh()}
              />
              <PersonalNextActions personal={personal} now={now} />
            </div>
            <div className="min-w-0 space-y-8">
              <CommercialHealth overview={overview} trend={trend} rangeTotals={rangeTotals} range={range} />
            </div>
          </div>
          <ActivityStream team={team} now={now} />
        </>
      ) : (
        <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)] xl:items-start">
          <PersonalNextActions personal={personal} now={now} />
          <div className="min-w-0">
            <V4Panel>
              <V4PanelHeader eyebrow="Team" title="Team data unavailable" hint="Your personal work is still available." />
              <div className="mt-4">
                <V4Empty compact title="Team overview could not be loaded" body="Nothing is shown as zero. Retry from the browser, or open Admin → System." />
              </div>
            </V4Panel>
          </div>
        </div>
      )}
    </div>
  )
}
