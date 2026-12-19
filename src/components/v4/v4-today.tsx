'use client'

/**
 * Relay Today — the five-second organization brief.
 *
 * First viewport answers four questions only: who is working, what is done,
 * which clients are waiting, and what needs a decision. Everything else
 * (commercial analytics, hourly distribution, historical follow-up statistics)
 * lives in Reports or a contextual view.
 */
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight, Clock3 } from 'lucide-react'
import { cn } from 'cn'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import type { ManagerHomeTeamData } from '@/lib/team/manager-home-summary'
import type { ManagerOverview } from '@/lib/team/manager-overview'
import { OWNER_TODAY_RANGES, type OwnerTodayRange } from '@/lib/team/owner-today-range'
import { managerPresence } from '@/lib/team/manager-presence'
import { isOverdue } from '@/lib/tasks/rank-unified-tasks'
import type { UnifiedTask } from '@/lib/tasks/types'
import type { InboxCommitmentRow } from '@/lib/operations/inbox-counts'
import { channelLabel } from '@/lib/profiles/channel'
import { PageHeader } from '@/components/ui/page-header'
import {
  OpsAvatar,
  OpsChip,
  OpsDot,
  OpsEmpty,
  OpsPanel,
  OpsPanelHeader,
  type OpsTone,
} from '@/components/ops/kit'

const MS_PER_DAY = 86_400_000

const RANGE_LABEL: Record<OwnerTodayRange, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'This week',
  month: 'This month',
}

interface AttentionItem {
  id: string
  severity: 'critical' | 'attention'
  title: string
  detail: string
  href: string
  action: string
}

function orgDateInZone(instantMs: number, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(instantMs))
    const map: Record<string, string> = {}
    for (const part of parts) if (part.type !== 'literal') map[part.type] = part.value
    return `${map.year}-${map.month}-${map.day}`
  } catch {
    return ''
  }
}

function isOnBusinessDate(iso: string, timeZone: string, businessDate: string): boolean {
  if (!businessDate) return true
  return orgDateInZone(Date.parse(iso), timeZone) === businessDate
}

function relative(iso: string | null | undefined, now: number): string {
  if (!iso) return '—'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  const minutes = Math.max(0, Math.round((now - ms) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function operationalTone(state: string | null | undefined, isWorkingDay: boolean): { label: string; tone: OpsTone } {
  switch (state) {
    case 'CLOSED': return { label: 'Closed', tone: 'neutral' }
    case 'MISSED': return { label: 'Missed', tone: 'danger' }
    case 'READY_TO_CLOSE': return { label: 'Ready to close', tone: 'success' }
    case 'ACTIVE': return { label: 'Working', tone: 'success' }
    case 'AT_RISK': return { label: 'At risk', tone: 'warning' }
    case 'CRITICAL': return { label: 'Critical', tone: 'danger' }
    case 'NOT_STARTED': return { label: isWorkingDay ? 'Not started' : 'Not working', tone: 'neutral' }
    default: return { label: 'Unknown', tone: 'neutral' }
  }
}

export interface V4TodayProps {
  personal: RepWorkspaceData
  team: ManagerHomeTeamData
  overview: ManagerOverview
  businessDate: string
  range: OwnerTodayRange
  timeZone: string
  greeting: string
  /** Assigned tasks, used to link attention straight to the exact task. */
  tasks?: UnifiedTask[]
  /** Canonical follow-up commitments; actionable vs stale split. */
  commitments?: InboxCommitmentRow[] | null
  now: number
}

export function V4Today({
  personal,
  team,
  overview,
  businessDate,
  range,
  timeZone,
  greeting,
  tasks = [],
  commitments = null,
  now,
}: V4TodayProps) {
  const router = useRouter()
  const [lastRefresh, setLastRefresh] = useState<number | null>(null)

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

  const zone = timeZone || 'UTC'
  const todayOrgDate = orgDateInZone(now, zone)
  const isWorkingDay = team.workday?.isWorkingDay ?? true

  // Actionable obligations only. Historical backlog is separated, never shown
  // as if it were same-day work.
  const attention = useMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = []
    for (const row of overview.rows) {
      if (row.repliesWaiting > 0) {
        items.push({
          id: `replies-${row.repId}`,
          severity: 'critical',
          title: `${row.repName} — ${row.repliesWaiting} client repl${row.repliesWaiting === 1 ? 'y' : 'ies'}`,
          detail: 'Waiting on an answer',
          href: `/chats?rep=${row.repId}&view=waiting_me`,
          action: 'Open inbox',
        })
      }
    }
    for (const task of tasks) {
      if (task.status === 'DONE' || task.status === 'CANCELLED') continue
      const overdue = isOverdue(task, now)
      if (task.status === 'WAITING') {
        items.push({
          id: `blocked-${task.id}`,
          severity: 'attention',
          title: `Blocked: ${task.title}`,
          detail: `Waiting on ${task.waitingOn ?? 'someone'} · ${task.assigneeRepId ? 'assigned' : 'open'}`,
          href: `/tasks?task=${task.id}`,
          action: 'Open task',
        })
      } else if (overdue) {
        items.push({
          id: `overdue-${task.id}`,
          severity: 'attention',
          title: `Overdue: ${task.title}`,
          detail: task.dueAt ? `Was due ${relative(task.dueAt, now)}` : 'Past due',
          href: `/tasks?task=${task.id}`,
          action: 'Resolve task',
        })
      }
    }
    for (const row of commitments ?? []) {
      if (row.stale) continue
      items.push({
        id: `commit-${row.leadId}`,
        severity: 'attention',
        title: `${row.company ?? 'Client'} — follow-up due`,
        detail: `${row.followUpLabel ?? 'Commitment elapsed'}${row.repName ? ` · ${row.repName}` : ''}`,
        href: row.href,
        action: 'Open lead',
      })
    }
    if (overview.missingCoverage > 0) {
      items.push({
        id: 'coverage',
        severity: 'attention',
        title: `${overview.missingCoverage} profile${overview.missingCoverage === 1 ? '' : 's'} without coverage`,
        detail: 'Responsibility gap',
        href: '/team/profiles',
        action: 'Assign coverage',
      })
    }
    return items.slice(0, 12)
  }, [overview.rows, overview.missingCoverage, tasks, commitments, now])

  const backlog = useMemo(() => {
    const stale = (commitments ?? []).filter((row) => row.stale)
    return stale.slice(0, 6)
  }, [commitments])

  // Recent activity is scoped to the selected business date; a historical date
  // never presents today's operations as its own.
  const recentActivity = useMemo(
    () => team.activity.filter((item) => isOnBusinessDate(item.occurredAt, zone, businessDate)).slice(0, 8),
    [team.activity, zone, businessDate],
  )

  const metrics = team.metrics
  const workingNow = overview.workingNow

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Today"
        title={`Good ${greeting}, ${personal.rep.name.split(' ')[0]}`}
        description={
          <>
            {team.teamName} · {team.memberCount} {team.memberCount === 1 ? 'person' : 'people'}
            {isWorkingDay ? '' : ' · non-working day'}
          </>
        }
        meta={
          <span className="inline-flex flex-wrap items-center gap-1.5 text-[12px] text-graphite">
            <span className="text-ops-stone">Business date</span>
            <span className="font-medium text-ops-ink" data-testid="business-date">{businessDate || '—'}</span>
            <span className="text-ops-stone">· {zone}</span>
            <span className="text-ops-stone">
              · auto-refresh 60s
              {lastRefresh ? ` · updated ${new Date(lastRefresh).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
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
            <Link
              href="/tasks?assign=1"
              className="inline-flex items-center gap-1.5 rounded-lg bg-ops-ink px-3 py-2 text-[13px] font-medium text-ops-canvas transition-transform active:scale-[0.98]"
            >
              Assign task
            </Link>
          </>
        }
      />

      {!isWorkingDay ? (
        <div className="flex items-start gap-2 rounded-xl bg-ops-cobalt/10 px-4 py-3 text-[12px] text-ops-ink ring-1 ring-ops-cobalt/25">
          <Clock3 className="mt-0.5 size-3.5 shrink-0 text-ops-cobalt" aria-hidden />
          <p>
            Non-working day. Attendance and availability are not expected; the view shows recorded
            activity and scheduled requirements only, never inferred presence.
          </p>
        </div>
      ) : null}

      {/* Four signals: the whole organization in one strip. */}
      <section aria-label="Organization signals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Signal label="Working team" value={`${workingNow} / ${overview.headcount}`} hint="explicitly active now" tone={workingNow > 0 ? 'success' : 'neutral'} href="/team" />
        <Signal
          label="Completed work"
          value={String(overview.targetCompleted)}
          hint={`of ${overview.targetTotal} assigned · ${overview.targetPct}%`}
          tone={overview.targetPct >= 100 ? 'success' : 'accent'}
          href="/tasks?source=ASSIGNED&view=completed"
        />
        <Signal
          label="Client replies"
          value={String(metrics.repliesWaiting)}
          hint={`${metrics.followUpsOverdue} follow-ups due`}
          tone={metrics.repliesWaiting > 0 ? 'warning' : 'neutral'}
          href="/chats?view=waiting_all"
        />
        <Signal
          label="Needs decision"
          value={String(attention.length)}
          hint="actionable now"
          tone={attention.length > 0 ? 'danger' : 'success'}
          href="#today-attention"
        />
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,0.9fr)] xl:items-start">
        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Live"
            title="Working team"
            hint="Presence and operational state are separate dimensions"
            action={<Link href="/team" className="text-[12px] font-medium text-ops-graphite hover:text-ops-ink">People directory</Link>}
          />
          {overview.rows.length === 0 ? (
            <div className="mt-4">
              <OpsEmpty title="No people on this team yet" body="Add people from Team → People to start." />
            </div>
          ) : (
            <ul className="mt-2 divide-y divide-ops-line/70">
              {overview.rows.map((row) => {
                const presence = managerPresence(row, now, isWorkingDay)
                const state = operationalTone(row.dayState, isWorkingDay)
                return (
                  <li key={row.repId}>
                    <Link href={`/team/${row.repId}`} className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-ops-surface">
                      <OpsAvatar name={row.repName} size="sm" presence={presence.tone === 'neutral' ? null : presence.tone} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-ink">
                          {row.repName}
                          <span className="ml-2 text-[11px] font-normal text-stone">
                            {row.primaryProfile ?? row.activeProfile ?? 'No profile'}
                            {row.channel ? ` · ${channelLabel(row.channel)}` : ''}
                          </span>
                        </p>
                        <p className="truncate text-[11px] text-graphite">
                          {row.currentWork ?? presence.detail}
                        </p>
                      </div>
                      <div className="hidden shrink-0 text-right sm:block">
                        <OpsChip tone={state.tone}>{state.label}</OpsChip>
                        <p className="mt-0.5 text-[10px] text-stone">
                          {row.lastActivityAt ? relative(row.lastActivityAt, now) : 'no recorded activity'}
                        </p>
                      </div>
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </OpsPanel>

        <OpsPanel id="today-attention">
          <OpsPanelHeader
            eyebrow="Decisions"
            title="Needs your attention"
            hint="Actionable now · historical backlog separated"
          />
          {attention.length === 0 ? (
            <div className="mt-4">
              <OpsEmpty title="Nothing needs a decision" body="Replies, overdue tasks, blocked work and coverage gaps will appear here." />
            </div>
          ) : (
            <ul className="mt-2 divide-y divide-ops-line/70">
              {attention.map((item) => (
                <li key={item.id} className="flex items-center gap-3 px-3 py-2.5">
                  <OpsDot tone={item.severity === 'critical' ? 'danger' : 'warning'} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink">{item.title}</p>
                    <p className="truncate text-[11px] text-graphite">{item.detail}</p>
                  </div>
                  <Link
                    href={item.href}
                    className="shrink-0 rounded-md bg-ops-surface px-2 py-1 text-[11px] font-medium text-ops-graphite ring-1 ring-ops-line transition-colors hover:text-ops-ink"
                  >
                    {item.action}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {backlog.length > 0 ? (
            <div className="border-t border-ops-line/70 px-3 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">
                Historical backlog · not same-day work
              </p>
              <ul className="mt-1 space-y-1">
                {backlog.map((row) => (
                  <li key={row.leadId} className="flex items-center justify-between gap-2 text-[12px] text-graphite">
                    <span className="truncate">{row.company ?? 'Client'} · {row.followUpLabel ?? 'follow-up'}</span>
                    <Link href={row.href} className="shrink-0 text-ink underline-offset-2 hover:underline">Review</Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </OpsPanel>
      </div>

      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Activity"
          title="Recent activity"
          hint="Recorded operations for the selected business date"
        />
        {recentActivity.length === 0 ? (
          <div className="mt-4">
            <OpsEmpty
              title="No recorded activity on this date"
              body="Operations appear here as they are recorded. Pick another date to inspect historical work."
            />
          </div>
        ) : (
          <ul className="mt-2 divide-y divide-ops-line/70">
            {recentActivity.map((item) => (
              <li key={item.id} className="flex items-start gap-3 px-3 py-2.5">
                <OpsDot tone="accent" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-ink">
                    {item.actorName ? <span className="font-medium">{item.actorName}</span> : null}
                    {item.actorName ? ' — ' : ''}{item.label}
                  </p>
                  {item.detail ? <p className="truncate text-[11px] text-graphite">{item.detail}</p> : null}
                </div>
                <span className="shrink-0 text-[11px] text-stone">{relative(item.occurredAt, now)}</span>
              </li>
            ))}
          </ul>
        )}
      </OpsPanel>
    </div>
  )
}

function Signal({ label, value, hint, tone, href }: { label: string; value: string; hint: string; tone: OpsTone; href: string }) {
  return (
    <Link href={href} className="rounded-xl bg-ops-surface px-4 py-3 ring-1 ring-ops-line transition-colors hover:bg-ops-surface/70">
      <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">{label}</p>
      <p className={cn('mt-1 text-2xl font-semibold tabular-nums', tone === 'danger' ? 'text-ops-danger' : tone === 'warning' ? 'text-ops-warning' : tone === 'success' ? 'text-ops-success' : 'text-ops-ink')}>
        {value}
      </p>
      <p className="mt-0.5 truncate text-[11px] text-graphite">{hint}</p>
    </Link>
  )
}
