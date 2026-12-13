'use client'

/**
 * Relay V16 — Owner Today: one attention-first screen.
 *
 * The owner must see who needs attention, what is overdue and what is blocked,
 * and act without walking another analytics dashboard. The nine-tile volume
 * strip is gone: the screen opens on the canonical attention signals, then the
 * overdue/blocked work queue with direct actions, then the roster with honest
 * primary/backup labels and attention counts only.
 *
 * Every figure still comes from the canonical payloads (`ManagerHomeTeamData`,
 * `ManagerOverview`, `UnifiedTask[]`); every mutation goes to the canonical
 * task API. No second store, no raw-volume reward metrics.
 */
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { cn } from 'cn'
import { formatDateInTimezone } from '@/lib/ui/time'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import type { ManagerHomeTeamData } from '@/lib/team/manager-home-summary'
import { TeamFollowUp } from '@/components/team/team-follow-up'
import {
  actionDeepLink,
  humanWhyNow,
  primaryCtaLabel,
  rankActions,
  relativeWait,
} from '@/lib/rep-home/action-presentation'
import type { AttentionSeverity, AttentionSignal } from '@/lib/team/attention-policy'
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
import {
  MANAGER_OVERVIEW_FILTER_DEFAULT,
  filterManagerTasks,
  type ManagerOverview,
  type ManagerRepOverviewRow,
} from '@/lib/team/manager-overview'
import { assignedTaskIdFromUnified } from '@/lib/tasks/map-unified-task'
import { classifyUnifiedTaskTab } from '@/lib/tasks/rank-unified-tasks'
import type { UnifiedTask } from '@/lib/tasks/types'

function severityClass(severity: AttentionSeverity | string) {
  if (severity === 'critical' || severity === 'Critical') return 'bg-status-danger/10 text-status-danger'
  if (severity === 'attention' || severity === 'Attention') return 'bg-status-warning/10 text-status-warning'
  return 'bg-status-success/10 text-status-success'
}

const linkButton =
  'inline-flex items-center gap-1 rounded-md border border-line bg-bone px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink'

/** One direct action per canonical attention category. */
function signalActionLabel(category: AttentionSignal['category']): string {
  switch (category) {
    case 'FOLLOWUPS_OVERDUE':
      return 'Follow up'
    case 'TASKS_OVERDUE':
      return 'Reassign'
    case 'REPLIES_WAITING':
      return 'Open inbox'
    case 'HIGH_PRIORITY_UNTOUCHED':
      return 'Review'
    default:
      return 'Open'
  }
}

// ── Attention brief ─────────────────────────────────────────────────────────

/**
 * The first thing the owner reads: who needs attention, what is overdue, what
 * is blocked — each with one direct action. Replaces the nine-tile strip.
 */
export function AttentionBrief({
  team,
  tasks = [],
  reps = [],
  now = 0,
  onCreated,
}: {
  team: ManagerHomeTeamData
  tasks?: UnifiedTask[]
  reps?: Array<{ id: string; name: string }>
  now?: number
  onCreated?: () => void
}) {
  const overdue = useMemo(
    () => tasks.filter((task) => classifyUnifiedTaskTab(task, now) === 'overdue').length,
    [tasks, now],
  )
  const blocked = useMemo(() => tasks.filter((task) => task.status === 'WAITING').length, [tasks])
  const signals = team.attention.slice(0, 6)
  const summary =
    team.needsAttentionCount > 0
      ? `${team.needsAttentionCount} of ${team.memberCount} need attention · ${overdue} overdue · ${blocked} blocked`
      : `${team.memberCount} on track · ${overdue} overdue · ${blocked} blocked`

  return (
    <section aria-label="Who needs attention">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Today"
          title="Who needs attention"
          hint={summary}
          action={
            reps.length > 0 ? (
              <TeamFollowUp reps={reps} label="Add follow-up" onCreated={onCreated} />
            ) : undefined
          }
        />
        {signals.length === 0 ? (
          <div className="mt-4">
            <V4Empty
              compact
              title="Team is on track"
              body="No overdue replies, follow-ups, tasks or coverage gaps need attention."
            />
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
            {signals.map((signal) => (
              <li key={`${signal.repId}-${signal.category}`} className="flex items-start gap-3 px-4 py-3">
                <V4Avatar name={signal.repName} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="text-[13px] font-medium text-ink">{signal.repName}</p>
                    <V4Chip tone={signal.severity === 'critical' ? 'danger' : signal.severity === 'attention' ? 'warning' : 'success'}>
                      {signal.severity}
                    </V4Chip>
                  </div>
                  <p className="mt-0.5 text-[12px] text-graphite">{signal.reason}</p>
                </div>
                {signal.category === 'FOLLOWUPS_OVERDUE' && reps.length > 0 ? (
                  <TeamFollowUp
                    reps={reps}
                    defaultAssigneeId={signal.repId}
                    label={signalActionLabel(signal.category)}
                    onCreated={onCreated}
                  />
                ) : (
                  <Link href={signal.href} className={cn(linkButton, 'shrink-0')}>
                    {signalActionLabel(signal.category)}
                    <ChevronRight className="size-3" aria-hidden />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </V4Panel>
    </section>
  )
}

// ── Direct-action queue ──────────────────────────────────────────────────────

const TAB_RANK: Record<string, number> = {
  overdue: 0,
  waiting: 1,
  today: 2,
  upcoming: 3,
  completed: 4,
}

const PRIORITY_RANK: Record<string, number> = {
  CRITICAL: 0,
  HIGH: 1,
  NORMAL: 2,
  LOW: 3,
}

function toDateInput(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  // Explicit zone: the server and the hydration pass must derive the same
  // calendar date or React raises #418.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

function TaskActionRow({
  task,
  reps,
  now,
  timeZone,
  onChanged,
}: {
  task: UnifiedTask
  reps: Array<{ id: string; name: string }>
  now: number
  timeZone: string
  onChanged: () => void
}) {
  const rawId = assignedTaskIdFromUnified(task.id)
  const [assignee, setAssignee] = useState(task.assigneeRepId)
  const [due, setDue] = useState(toDateInput(task.dueAt, timeZone))
  const [waitingOn, setWaitingOn] = useState('ADMIN')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const assigneeName = reps.find((rep) => rep.id === task.assigneeRepId)?.name ?? 'Unknown'
  const tab = classifyUnifiedTaskTab(task, now)

  async function act(body: Record<string, unknown>) {
    if (!rawId) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/tasks/${rawId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'Action failed')
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  const button =
    'h-7 rounded-md border border-line bg-bone px-2 text-[11px] font-medium text-ink transition-colors hover:bg-bone-raised disabled:opacity-50'

  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-ink">{task.title}</p>
          <p className="mt-0.5 text-[11px] text-stone">
            {assigneeName} · {task.status === 'WAITING' ? 'Blocked' : tab}
            {task.dueAt ? ` · due ${formatDateInTimezone(task.dueAt, timeZone)}` : ''}
          </p>
        </div>
        <V4Chip
          tone={
            tab === 'overdue' ? 'danger' : tab === 'waiting' ? 'warning' : task.priority === 'CRITICAL' ? 'danger' : 'neutral'
          }
        >
          {tab === 'overdue' ? 'Overdue' : tab === 'waiting' ? 'Blocked' : task.priority.toLowerCase()}
        </V4Chip>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <select
          aria-label={`Reassign ${task.title}`}
          className="h-7 rounded-md border border-line bg-bone px-1.5 text-[11px] text-ink"
          value={assignee}
          onChange={(event) => setAssignee(event.target.value)}
        >
          {reps.map((rep) => (
            <option key={rep.id} value={rep.id}>
              {rep.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={button}
          disabled={busy || assignee === task.assigneeRepId}
          onClick={() => act({ action: 'reassign', assigneeRepId: assignee })}
        >
          Reassign
        </button>
        <input
          type="date"
          aria-label={`Due date for ${task.title}`}
          className="h-7 rounded-md border border-line bg-bone px-1.5 text-[11px] text-ink"
          value={due}
          onChange={(event) => setDue(event.target.value)}
        />
        <button
          type="button"
          className={button}
          disabled={busy || !due || due === toDateInput(task.dueAt, timeZone)}
          onClick={() => act({ action: 'reschedule', dueAt: new Date(due).toISOString() })}
        >
          Change due
        </button>
        {task.status === 'WAITING' ? (
          <button type="button" className={button} disabled={busy} onClick={() => act({ action: 'resume' })}>
            Resume
          </button>
        ) : (
          <>
            <select
              aria-label={`Blocked on for ${task.title}`}
              className="h-7 rounded-md border border-line bg-bone px-1.5 text-[11px] text-ink"
              value={waitingOn}
              onChange={(event) => setWaitingOn(event.target.value)}
            >
              <option value="ADMIN">Admin</option>
              <option value="REP">Another rep</option>
              <option value="CLIENT">Client</option>
              <option value="EXTERNAL">External</option>
            </select>
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => act({ action: 'waiting', waitingOn, note: null })}
            >
              Mark blocked
            </button>
          </>
        )}
        {task.status === 'OPEN' && (
          <button type="button" className={button} disabled={busy} onClick={() => act({ action: 'start' })}>
            Review
          </button>
        )}
        <button type="button" className={button} disabled={busy} onClick={() => act({ action: 'complete' })}>
          Complete
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-[11px] text-status-danger">
          {error}
        </p>
      )}
    </li>
  )
}

function ManagerActionQueue({
  tasks,
  reps,
  now,
  timeZone,
}: {
  tasks: UnifiedTask[]
  reps: Array<{ id: string; name: string }>
  now: number
  timeZone: string
}) {
  const router = useRouter()
  const visible = useMemo(() => {
    const rows = filterManagerTasks(tasks, MANAGER_OVERVIEW_FILTER_DEFAULT, { now })
    return [...rows].sort((a, b) => {
      const byTab = TAB_RANK[classifyUnifiedTaskTab(a, now)] - TAB_RANK[classifyUnifiedTaskTab(b, now)]
      if (byTab !== 0) return byTab
      const byPriority = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
      if (byPriority !== 0) return byPriority
      const aDue = a.dueAt ? new Date(a.dueAt).getTime() : Number.POSITIVE_INFINITY
      const bDue = b.dueAt ? new Date(b.dueAt).getTime() : Number.POSITIVE_INFINITY
      return aDue - bDue
    })
  }, [tasks, now])

  return (
    <section aria-label="Work needing action">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Work"
          title="Needs action"
          hint={`${visible.length} open · overdue first, then blocked · act here`}
          action={
            <Link
              href="/tasks?source=ASSIGNED&view=all"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
            >
              View all work <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        {visible.length === 0 ? (
          <div className="mt-4">
            <V4Empty compact title="Nothing overdue or blocked" body="New work lands here the moment it needs you." />
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
            {visible.slice(0, 6).map((task) => (
              <TaskActionRow
                key={task.id}
                task={task}
                reps={reps}
                now={now}
                timeZone={timeZone ?? 'UTC'}
                onChanged={() => router.refresh()}
              />
            ))}
          </ul>
        )}
      </V4Panel>
    </section>
  )
}

// ── Roster ───────────────────────────────────────────────────────────────────

function ManagerRoster({ rows }: { rows: ManagerRepOverviewRow[] }) {
  return (
    <section aria-label="Who works what">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Team"
          title="Who works what"
          hint="Primary and backup coverage, and what is waiting on each person"
          action={
            <Link
              href="/team"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
            >
              Manage team <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        {rows.length === 0 ? (
          <div className="mt-4">
            <V4Empty compact title="No people on this team yet" body="Add people from Team → People to start." />
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
            {rows.map((row) => (
              <li key={row.repId} className="px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <V4Avatar name={row.repName} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-ink">{row.repName}</p>
                      <p className="text-[11px] text-stone">
                        {row.primaryProfile
                          ? `Primary: ${row.primaryProfile}`
                          : row.activeProfile ?? 'No profile'}
                        {row.backupProfiles.length > 0 ? ` · Backup: ${row.backupProfiles.join(', ')}` : ''}
                      </p>
                    </div>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium',
                      severityClass(row.status),
                    )}
                  >
                    {row.status}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-graphite">
                  <span>
                    <span className="font-medium text-ink">{row.repliesWaiting}</span> replies waiting
                  </span>
                  <span>
                    <span className="font-medium text-ink">{row.overdue}</span> overdue
                  </span>
                  <span>
                    <span className="font-medium text-ink">{row.blocked}</span> blocked
                  </span>
                </div>
                {row.coverageGapProfiles.length > 0 && (
                  <p className="mt-1 text-[11px] text-status-warning">
                    Coverage gap: {row.coverageGapProfiles.join(', ')}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </V4Panel>
    </section>
  )
}

// ── Performance pulse ────────────────────────────────────────────────────────

/**
 * The executive read: one dense metric strip for the whole business, then the
 * canonical 14-day trend. Every figure is a derivation already computed by
 * `deriveManagerOverview` / `loadTeamTrend`; nothing is re-derived or invented
 * here. Attention stays above this — analytics is context, not the headline.
 */
function TeamPulse({
  overview,
  trend,
}: {
  overview?: ManagerOverview
  trend?: TeamTrendPoint[] | null
}) {
  if (!overview) return null
  const pct = overview.targetTotal > 0 ? Math.round((overview.targetCompleted / overview.targetTotal) * 100) : 0
  return (
    <section aria-label="Team performance">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Performance"
          title="Team pulse"
          hint="Last 14 days across the managed team"
          action={
            <Link
              href="/team/performance"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
            >
              Open performance <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="mt-4">
          <V4StatStrip
            columns={3}
            items={[
              {
                key: 'active',
                label: 'Active now',
                value: `${overview.workingNow} / ${overview.headcount}`,
                hint: 'working today',
              },
              {
                key: 'covered',
                label: 'Profiles covered',
                value: `${overview.covered} / ${overview.profileCount}`,
                hint: `${overview.missingCoverage} missing`,
                tone: overview.missingCoverage ? 'danger' : 'neutral',
              },
              {
                key: 'target',
                label: 'Target today',
                value: `${overview.targetCompleted} / ${overview.targetTotal}`,
                hint: `${pct}%`,
                tone: overview.targetRemaining > 0 ? 'warning' : 'success',
              },
              {
                key: 'overdue',
                label: 'Overdue',
                value: overview.overdueTasks,
                tone: overview.overdueTasks ? 'danger' : 'neutral',
              },
              { key: 'opportunities', label: 'Opportunities', value: overview.opportunities, hint: 'open dossiers' },
              { key: 'meetings', label: 'Meetings', value: overview.meetings, hint: 'booked today' },
              {
                key: 'commitments',
                label: 'Commitments',
                value: overview.commitments,
                hint: 'follow-ups due',
                tone: overview.commitments ? 'warning' : 'neutral',
              },
              { key: 'wins', label: 'Wins', value: overview.wins, hint: 'contracts won' },
              { key: 'revenue', label: 'Revenue', value: '—', hint: 'Not tracked' },
            ]}
          />
        </div>
        <div className="mt-5 border-t border-line/70 pt-4">
          <p className="mb-2 text-[11px] text-stone">Events per day · replies, meetings and completed tasks</p>
          {trend && trend.length > 0 ? (
            <TeamTrendChart data={trend} />
          ) : (
            <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[13px] text-graphite">
              No team activity recorded in the last 14 days.
            </p>
          )}
        </div>
      </V4Panel>
    </section>
  )
}

// ── Manager home ─────────────────────────────────────────────────────────────

export function V4ManagerHome({
  personal,
  team,
  error,
  greeting,
  timeZone,
  overview,
  tasks = [],
  reps = [],
  businessDate,
  trend = null,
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
  /** Fourteen days of canonical team trend; null when the aggregate is unavailable. */
  trend?: TeamTrendPoint[] | null
  /** Canonical assigned tasks for the direct-action queue. */
  tasks?: UnifiedTask[]
  /** Assignable reps for reassign and follow-ups. */
  reps?: Array<{ id: string; name: string }>
  /** Selected business date (YYYY-MM-DD). */
  businessDate?: string
  /** Server render instant; keeps overdue classification stable across hydration. */
  now?: number
}) {
  const router = useRouter()
  const ranked = useMemo(() => rankActions(personal.allActions ?? []), [personal.allActions])
  const doNext = ranked.slice(0, 3)

  const overviewRows = useMemo(() => overview?.rows ?? [], [overview])

  function changeDate(value: string) {
    router.push(value ? `/dashboard?date=${value}` : '/dashboard')
  }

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
          personal.activeWorkspace && (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-graphite">
              <span className="text-stone">Working as</span>
              <span className="font-medium text-ink">{personal.activeWorkspace.identityName}</span>
              <span className="text-stone">· all your active profiles</span>
            </span>
          )
        }
        action={
          <>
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
              href="/team"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bone-raised px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-bone"
            >
              Team overview
            </Link>
          </>
        }
      />

      {error && (
        <div role="alert" className="rounded-xl border border-status-warning/30 bg-status-warning/5 px-4 py-3 text-[12px] text-graphite">
          Could not load some team data. Your personal work below is still available.
        </div>
      )}

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)] xl:items-start">
        <div className="min-w-0 space-y-8">
          <AttentionBrief
            team={team}
            tasks={tasks}
            reps={reps}
            now={now}
            onCreated={() => router.refresh()}
          />
          <ManagerActionQueue tasks={tasks} reps={reps} now={now} timeZone={timeZone ?? 'UTC'} />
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
              {
                label: 'Replies waiting',
                value: personal.day?.repliesWaiting ?? 0,
                href: '/chats?view=waiting_me&scope=me',
              },
              {
                label: 'Waiting on clients',
                value: personal.day?.waitingOnClient ?? 0,
                href: '/chats?view=waiting_them&scope=me',
              },
              {
                label: 'Follow-ups due',
                value: personal.day?.followUpsDue ?? 0,
                href: '/chats?view=followups&scope=me',
              },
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
        </div>
        <div className="v4-rail min-w-0 space-y-8">
          <TeamPulse overview={overview} trend={trend} />
          <ManagerRoster rows={overviewRows} />
        </div>
      </div>
    </div>
  )
}
