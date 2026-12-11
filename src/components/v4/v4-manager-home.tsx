'use client'

/**
 * Relay V15 — Manager Home: the 30-second team operation, then personal queue.
 *
 * The overview strip, filter bar, direct-action queue and roster all read one
 * canonical payload (`ManagerOverview` + `UnifiedTask[]`). Every mutation goes
 * to the canonical task API; nothing here opens a second store or a second page.
 * Counts come from ManagerHomeTeamData and RepWorkspaceData only.
 */
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { cn } from 'cn'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import type { ManagerHomeTeamData } from '@/lib/team/manager-home-summary'
import { RepCoveragePanel } from '@/components/coverage/rep-coverage-panel'
import { RepProfilesToday } from '@/components/coverage/rep-profiles-today'
import { TeamFollowUp } from '@/components/team/team-follow-up'
import {
  actionDeepLink,
  humanWhyNow,
  isHighPriorityOpportunity,
  primaryCtaLabel,
  rankActions,
  relativeWait,
} from '@/lib/rep-home/action-presentation'
import type { AttentionSeverity } from '@/lib/team/attention-policy'
import {
  V4Avatar,
  V4Chip,
  V4Empty,
  V4Panel,
  V4PanelHeader,
  V4StatStrip,
} from '@/components/v4/primitives'
import { PageHeader } from '@/components/ui/page-header'
import {
  MANAGER_OVERVIEW_FILTER_DEFAULT,
  filterManagerOverview,
  filterManagerTasks,
  type ManagerOverview,
  type ManagerOverviewFilter,
  type ManagerOverviewFocus,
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

const FOCUS_LABELS: Array<{ value: ManagerOverviewFocus; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'commitments', label: 'Commitments' },
  { value: 'opportunities', label: 'Opportunities' },
  { value: 'coverage', label: 'Coverage gaps' },
  { value: 'unassigned', label: 'Unassigned' },
]

// ── Team overview strip ──────────────────────────────────────────────────────

export interface TeamOverviewStripProps {
  /** The derived 30-second overview. */
  overview: ManagerOverview
  /** Business date label (YYYY-MM-DD). */
  businessDate?: string
  /** Current filter, when the strip drives a filter. */
  filter?: ManagerOverviewFilter
  /** Called with the filter patched by the tapped tile. */
  onFilterChange?: (filter: ManagerOverviewFilter) => void
  /** Compact mode for embedding in /team: one dense row, no hints. */
  compact?: boolean
}

function OverviewTile({
  label,
  value,
  hint,
  tone = 'neutral',
  active,
  onClick,
  compact,
}: {
  label: string
  value: string | number
  hint?: string
  tone?: 'neutral' | 'danger' | 'warning' | 'success'
  active?: boolean
  onClick?: () => void
  compact?: boolean
}) {
  const body = (
    <>
      <span className="truncate text-[11px] text-graphite">{label}</span>
      <span
        className={cn(
          'mt-1 text-[22px] font-medium leading-none tabular-nums',
          tone === 'danger' && 'text-status-danger',
          tone === 'warning' && 'text-status-warning',
          tone === 'success' && 'text-status-success',
          tone === 'neutral' && 'text-ink',
        )}
      >
        {value}
      </span>
      {hint && !compact && <span className="mt-1 truncate text-[11px] text-stone">{hint}</span>}
    </>
  )
  const shell = cn(
    'min-w-0 rounded-lg bg-bone-raised px-3 py-2.5 text-left ring-1 transition-colors',
    active ? 'ring-orange/60' : 'ring-line',
    onClick && 'hover:bg-bone cursor-pointer',
  )
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={active} className={shell}>
        {body}
      </button>
    )
  }
  return <div className={shell}>{body}</div>
}

/**
 * The 30-second brief. Embeddable in any team surface:
 *
 * ```tsx
 * <TeamOverviewStrip overview={overview} businessDate={overview.businessDate} compact />
 * ```
 *
 * `filter` + `onFilterChange` are optional; without them the strip is a
 * read-only summary. `compact` drops the hint line for the /team strip.
 */
export function TeamOverviewStrip({
  overview,
  businessDate,
  filter,
  onFilterChange,
  compact = false,
}: TeamOverviewStripProps) {
  const focus = (next: ManagerOverviewFocus) =>
    onFilterChange?.({ ...(filter ?? MANAGER_OVERVIEW_FILTER_DEFAULT), focus: next })
  const isActive = (focusValue: ManagerOverviewFocus) =>
    (filter?.focus ?? 'all') === focusValue

  return (
    <section
      aria-label="Team overview"
      className="rounded-2xl bg-bone p-1.5 shadow-[0_1px_2px_rgba(28,28,26,0.04),0_8px_24px_-12px_rgba(28,28,26,0.12)] ring-1 ring-line"
    >
      <div className="rounded-xl bg-bone-raised px-4 py-3.5 ring-1 ring-line/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-stone">
            Team brief {businessDate ? `· ${businessDate}` : ''}
          </p>
          <p className="text-[11px] text-stone">
            {overview.needsAttention > 0
              ? `${overview.needsAttention} of ${overview.headcount} need attention`
              : `${overview.headcount} on track`}
          </p>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <OverviewTile
            label="People"
            value={overview.headcount}
            hint={`${overview.workingNow} working now`}
            active={isActive('all')}
            onClick={() => focus('all')}
            compact={compact}
          />
          <OverviewTile
            label="Target"
            value={`${overview.targetCompleted}/${overview.targetTotal}`}
            hint={`${overview.targetPct}% complete`}
            tone={overview.targetPct >= 80 ? 'success' : 'neutral'}
            compact={compact}
          />
          <OverviewTile
            label="Commitments"
            value={overview.commitments}
            hint="follow-ups due"
            tone={overview.commitments > 0 ? 'warning' : 'neutral'}
            active={isActive('commitments')}
            onClick={() => focus('commitments')}
            compact={compact}
          />
          <OverviewTile
            label="Overdue"
            value={overview.overdueTasks}
            hint="assigned tasks"
            tone={overview.overdueTasks > 0 ? 'danger' : 'neutral'}
            active={isActive('overdue')}
            onClick={() => focus('overdue')}
            compact={compact}
          />
          <OverviewTile
            label="Blocked"
            value={overview.waitingTasks}
            hint="waiting on someone"
            tone={overview.waitingTasks > 0 ? 'warning' : 'neutral'}
            active={isActive('blocked')}
            onClick={() => focus('blocked')}
            compact={compact}
          />
          <OverviewTile
            label="Opportunities"
            value={overview.opportunities}
            hint="high-priority leads"
            active={isActive('opportunities')}
            onClick={() => focus('opportunities')}
            compact={compact}
          />
          <OverviewTile
            label="Coverage"
            value={`${overview.covered + overview.backupActive}/${overview.profileCount}`}
            hint={overview.missingCoverage > 0 ? `${overview.missingCoverage} gaps` : 'profiles covered'}
            tone={overview.missingCoverage > 0 ? 'warning' : 'success'}
            active={isActive('coverage')}
            onClick={() => focus('coverage')}
            compact={compact}
          />
          <OverviewTile
            label="Unassigned"
            value={overview.unassigned}
            hint="no active assignee"
            tone={overview.unassigned > 0 ? 'warning' : 'neutral'}
            active={isActive('unassigned')}
            onClick={() => focus('unassigned')}
            compact={compact}
          />
          <OverviewTile
            label="Outcomes"
            value={`${overview.meetings}/${overview.wins}`}
            hint="meetings / wins"
            compact={compact}
          />
        </div>
      </div>
    </section>
  )
}

// ── Filter bar ───────────────────────────────────────────────────────────────

function ManagerFilterBar({
  overview,
  filter,
  onChange,
  date,
  today,
  onDateChange,
}: {
  overview: ManagerOverview
  filter: ManagerOverviewFilter
  onChange: (filter: ManagerOverviewFilter) => void
  date?: string
  /** Server render date (YYYY-MM-DD); the guard against future picks. */
  today: string
  onDateChange?: (date: string) => void
}) {
  const channels = useMemo(() => {
    const set = new Set<string>()
    for (const profile of overview.profiles) if (profile.channel) set.add(profile.channel)
    for (const row of overview.rows) if (row.channel) set.add(row.channel)
    return [...set].sort()
  }, [overview])

  const select =
    'h-8 min-w-0 flex-1 rounded-md border border-line bg-bone px-2 text-[12px] text-ink'

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex min-w-[8rem] flex-1 items-center gap-1.5 sm:flex-none">
        <span className="sr-only">Employee</span>
        <select
          className={select}
          value={filter.repId}
          onChange={(event) => onChange({ ...filter, repId: event.target.value })}
        >
          <option value="all">All people</option>
          {overview.rows.map((row) => (
            <option key={row.repId} value={row.repId}>
              {row.repName}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-[8rem] flex-1 items-center gap-1.5 sm:flex-none">
        <span className="sr-only">Profile</span>
        <select
          className={select}
          value={filter.profileId}
          onChange={(event) => onChange({ ...filter, profileId: event.target.value })}
        >
          <option value="all">All profiles</option>
          {overview.profiles.map((profile) => (
            <option key={profile.profileId} value={profile.profileId}>
              {profile.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-[7rem] flex-1 items-center gap-1.5 sm:flex-none">
        <span className="sr-only">Channel</span>
        <select
          className={select}
          value={filter.channel}
          onChange={(event) => onChange({ ...filter, channel: event.target.value })}
        >
          <option value="all">All channels</option>
          {channels.map((channel) => (
            <option key={channel} value={channel}>
              {channel}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-[7rem] flex-1 items-center gap-1.5 sm:flex-none">
        <span className="sr-only">Status</span>
        <select
          className={select}
          value={filter.status}
          onChange={(event) => onChange({ ...filter, status: event.target.value as ManagerOverviewFilter['status'] })}
        >
          <option value="ALL">Any status</option>
          <option value="On track">On track</option>
          <option value="Attention">Attention</option>
          <option value="Critical">Critical</option>
        </select>
      </label>
      {date && onDateChange && (
        <label className="flex items-center gap-1.5">
          <span className="text-[11px] text-stone">Date</span>
          <input
            type="date"
            className={select}
            value={date}
            max={today}
            onChange={(event) => onDateChange(event.target.value)}
          />
        </label>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {FOCUS_LABELS.map((item) => (
          <button
            key={item.value}
            type="button"
            onClick={() => onChange({ ...filter, focus: item.value })}
            aria-pressed={filter.focus === item.value}
            className={cn(
              'rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors',
              filter.focus === item.value
                ? 'bg-bone text-ink ring-1 ring-line'
                : 'text-stone hover:text-ink',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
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

function toDateInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function TaskActionRow({
  task,
  reps,
  now,
  onChanged,
}: {
  task: UnifiedTask
  reps: Array<{ id: string; name: string }>
  now: number
  onChanged: () => void
}) {
  const rawId = assignedTaskIdFromUnified(task.id)
  const [assignee, setAssignee] = useState(task.assigneeRepId)
  const [due, setDue] = useState(toDateInput(task.dueAt))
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
            {task.dueAt ? ` · due ${new Date(task.dueAt).toLocaleDateString()}` : ''}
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
          disabled={busy || !due || due === toDateInput(task.dueAt)}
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
  filter,
  gapProfileIds,
  now,
}: {
  tasks: UnifiedTask[]
  reps: Array<{ id: string; name: string }>
  filter: ManagerOverviewFilter
  gapProfileIds: Set<string>
  now: number
}) {
  const router = useRouter()
  const visible = useMemo(() => {
    const rows = filterManagerTasks(tasks, filter, { now, gapProfileIds })
    return [...rows].sort((a, b) => {
      const byTab = TAB_RANK[classifyUnifiedTaskTab(a, now)] - TAB_RANK[classifyUnifiedTaskTab(b, now)]
      if (byTab !== 0) return byTab
      const byPriority = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
      if (byPriority !== 0) return byPriority
      const aDue = a.dueAt ? new Date(a.dueAt).getTime() : Number.POSITIVE_INFINITY
      const bDue = b.dueAt ? new Date(b.dueAt).getTime() : Number.POSITIVE_INFINITY
      return aDue - bDue
    })
  }, [tasks, filter, gapProfileIds, now])

  return (
    <section aria-label="Direct actions">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Work"
          title="Needs action"
          hint={`${visible.length} open ${visible.length === 1 ? 'task' : 'tasks'} · act here, no navigation`}
          action={<TeamFollowUp reps={reps} label="Add follow-up" onCreated={() => router.refresh()} />}
        />
        {visible.length === 0 ? (
          <div className="mt-4">
            <V4Empty title="Nothing needs action" body="Adjust the filters to see more work." />
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
            {visible.slice(0, 20).map((task) => (
              <TaskActionRow
                key={task.id}
                task={task}
                reps={reps}
                now={now}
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
          hint="Primary and backup coverage, targets, commitments and gaps"
          action={
            <div className="flex items-center gap-3">
              <Link
                href="/team"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
              >
                Edit targets <ChevronRight className="size-3.5" aria-hidden />
              </Link>
              <Link
                href="/team"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
              >
                Assign coverage <ChevronRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          }
        />
        {rows.length === 0 ? (
          <div className="mt-4">
            <V4Empty title="No people match this filter" body="Clear the filter to see the whole team." />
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
                    <span className="font-medium text-ink">{row.completed}</span>/{row.target} target ·{' '}
                    {row.targetPct}%
                  </span>
                  <span>
                    <span className="font-medium text-ink">{row.repliesWaiting}</span> replies
                  </span>
                  <span>
                    <span className="font-medium text-ink">{row.commitments}</span> commitments
                  </span>
                  <span>
                    <span className="font-medium text-ink">{row.blocked}</span> blocked
                  </span>
                  <span>
                    <span className="font-medium text-ink">{row.overdue}</span> overdue
                  </span>
                  <span>
                    <span className="font-medium text-ink">{row.opportunities}</span> opportunities
                  </span>
                </div>
                {row.channelTargets.length > 0 && (
                  <p className="mt-1 text-[11px] text-stone">
                    {row.channelTargets
                      .map((lane) => `${lane.channel} ${lane.completed}/${lane.target} ${lane.activity}`)
                      .join(' · ')}
                  </p>
                )}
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

// ── Manager home ─────────────────────────────────────────────────────────────

export function V4ManagerHome({
  personal,
  team,
  error,
  greeting,
  timeZone = 'UTC',
  overview,
  tasks = [],
  reps = [],
  businessDate,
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
  const [filter, setFilter] = useState<ManagerOverviewFilter>(MANAGER_OVERVIEW_FILTER_DEFAULT)

  const ranked = useMemo(() => rankActions(personal.allActions ?? []), [personal.allActions])
  // Canonical Inbox counts over the manager's executable profiles — the same
  // authority Rep Home and /chats read.
  const myReplies = personal.day?.repliesWaiting ?? 0
  const myWaitingOnClients = personal.day?.waitingOnClient ?? 0
  const myFollowUps = personal.day?.followUpsDue ?? 0
  const highPriority = useMemo(() => ranked.filter(isHighPriorityOpportunity), [ranked])
  const doNext = ranked.slice(0, 5)
  const completedToday = personal.targetSummary?.totalCompleted ?? 0
  const myTargetTotal = personal.targetSummary?.totalTarget ?? 0
  const myTargetDone = personal.targetSummary?.totalCompleted ?? 0
  const myTargetRemaining = personal.targetSummary?.totalRemaining ?? 0
  const myTargetPct =
    personal.isWorkingDay && myTargetTotal > 0 ? Math.min(100, Math.round((myTargetDone / myTargetTotal) * 100)) : 0

  const filteredOverview = useMemo(
    () => (overview ? filterManagerOverview(overview, filter) : null),
    [overview, filter],
  )
  const overviewRows = filteredOverview?.rows ?? []
  const gapProfileIds = useMemo(
    () =>
      new Set(
        (filteredOverview?.profiles ?? [])
          .filter((profile) => profile.status === 'AT_RISK' || profile.status === 'UNCOVERED')
          .map((profile) => profile.profileId),
      ),
    [filteredOverview],
  )

  const stats: Array<{ key: string; label: string; value: number; hint: string; href: string; tone: 'neutral' | 'danger' | 'warning' | 'success' }> = [
    { key: 'my-replies', label: 'Replies waiting', value: myReplies, hint: 'Your inbox', href: '/chats?view=waiting_me&scope=me', tone: myReplies > 0 ? 'warning' : 'neutral' },
    { key: 'my-waiting', label: 'Waiting on clients', value: myWaitingOnClients, hint: 'Your inbox', href: '/chats?view=waiting_them&scope=me', tone: 'neutral' },
    { key: 'my-followups', label: 'Follow-ups due', value: myFollowUps, hint: 'Your queue', href: '/chats?view=followups&scope=me', tone: myFollowUps > 0 ? 'warning' : 'neutral' },
    { key: 'my-priority', label: 'My high-priority', value: highPriority.length, hint: 'Your book', href: '/dashboard', tone: 'neutral' },
    { key: 'my-done', label: 'My completed today', value: completedToday, hint: 'Your targets', href: '/dashboard', tone: 'neutral' },
    { key: 'team-attention', label: 'Team attention', value: team.needsAttentionCount, hint: `${team.memberCount} people`, href: '/team', tone: team.needsAttentionCount > 0 ? 'danger' : 'neutral' },
  ]

  function changeDate(value: string) {
    router.push(value ? `/dashboard?date=${value}` : '/dashboard')
  }

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Home / Team"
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

      {overview && businessDate && (
        <div className="space-y-4">
          <TeamOverviewStrip
            overview={overview}
            businessDate={businessDate}
            filter={filter}
            onFilterChange={setFilter}
          />
          <ManagerFilterBar
            overview={overview}
            filter={filter}
            onChange={setFilter}
            date={businessDate}
            today={new Date(now).toISOString().slice(0, 10)}
            onDateChange={changeDate}
          />
          <ManagerActionQueue
            tasks={tasks}
            reps={reps}
            filter={filter}
            gapProfileIds={gapProfileIds}
            now={now}
          />
          <ManagerRoster rows={overviewRows} />
        </div>
      )}

      <section aria-label="Team exceptions">
        <V4Panel>
          <V4PanelHeader
            eyebrow="Team"
            title="Exceptions needing attention"
            hint={
              team.needsAttentionCount > 0
                ? `${team.needsAttentionCount} people · ${team.attention.length} signals`
                : `${team.memberCount} people · on track`
            }
            action={
              <Link
                href="/team"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
              >
                Team overview <ChevronRight className="size-3.5" aria-hidden />
              </Link>
            }
          />
          {team.attention.length === 0 ? (
            <div className="mt-4">
              <V4Empty title="Team is on track" body="No overdue replies, follow-ups or critical opportunities need attention." />
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
              {team.attention.slice(0, 8).map((signal) => (
                <li key={`${signal.repId}-${signal.category}`}>
                  <Link
                    href={signal.href}
                    className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-bone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                  >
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
                    <ChevronRight className="size-3.5 shrink-0 self-center text-stone" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </V4Panel>
      </section>

      <section aria-label="My next actions">
        <V4Panel>
          <V4PanelHeader
            eyebrow="My work"
            title="Your personal next actions"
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
                          {relativeWait(task.createdAt)}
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
              <V4Empty title="You're clear personally" body="Team exceptions above are the priority." />
            </div>
          )}
        </V4Panel>
      </section>

      <section aria-label="Manager today">
        <V4StatStrip items={stats} label="Manager today" />
      </section>

      <section aria-label="Your responsibilities today">
        <RepCoveragePanel coverage={personal.coverage} repDay={personal.repDay} />
      </section>

      <section aria-label="My profiles and targets" className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <RepProfilesToday coverage={personal.coverage} profilesToday={personal.profilesToday} role="manager" />
        <V4Panel>
          <V4PanelHeader
            eyebrow="My commitments"
            title={personal.isWorkingDay ? 'Targets assigned to me' : 'Day off'}
            hint={
              !personal.isWorkingDay
                ? 'Numbers are not due today'
                : myTargetTotal > 0
                  ? `${myTargetRemaining} remaining`
                  : 'No daily target set'
            }
            action={
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
              >
                My day <ChevronRight className="size-3.5" aria-hidden />
              </Link>
            }
          />
          {!personal.isWorkingDay ? (
            <p className="mt-4 text-[13px] text-graphite">
              Numbers are not due today. Still answer anyone who replied.
            </p>
          ) : myTargetTotal > 0 ? (
            <div className="mt-4 flex items-center gap-4">
              <p className="shrink-0 text-[13px] text-graphite">
                <span className="text-[22px] font-semibold leading-none tabular-nums text-ink">{myTargetDone}</span>
                <span className="text-stone"> / {myTargetTotal} complete</span>
                {myTargetDone > myTargetTotal ? (
                  <span className="ml-1 text-status-success">· over target</span>
                ) : null}
              </p>
              <div
                className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-bone ring-1 ring-line/70"
                role="progressbar"
                aria-valuenow={myTargetPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="My target completion"
              >
                <div
                  className="h-full rounded-full bg-orange transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                  style={{ width: `${myTargetPct}%` }}
                />
              </div>
              <span className="shrink-0 text-[13px] font-medium tabular-nums text-ink">{myTargetPct}%</span>
            </div>
          ) : (
            <p className="mt-4 text-[13px] text-graphite">No daily target set for today.</p>
          )}
        </V4Panel>
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-12">
        <div className="lg:col-span-12">
          <V4Panel>
            <V4PanelHeader
              eyebrow="Team"
              title="Workload and assigned work"
              hint="Open work per person — context, not a performance score"
            />
            {team.rows.length === 0 ? (
              <div className="mt-4">
                <V4Empty title="No people" body="Add people to the team to see workload." />
              </div>
            ) : (
              <ul className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
                {team.rows.map((row) => (
                  <li key={row.repId}>
                    <Link href={`/team/${row.repId}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-bone">
                      <V4Avatar name={row.repName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="truncate text-[13px] font-medium text-ink">{row.repName}</p>
                          <p className="shrink-0 text-[11px] text-stone">
                            {row.activeProfile ?? 'No profile'}
                          </p>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-graphite">
                          <span><span className="font-medium text-ink">{row.repliesWaiting}</span> replies</span>
                          <span><span className="font-medium text-ink">{row.followUpsOverdue}</span> follow-ups</span>
                          <span><span className="font-medium text-ink">{row.overdueTasks}</span> overdue tasks</span>
                          <span><span className="font-medium text-ink">{row.completedToday}</span> done</span>
                          <span><span className="font-medium text-ink">{row.targetPct}%</span> target</span>
                        </div>
                      </div>
                      <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium', severityClass(row.status))}>
                        {row.status}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Link href="/tasks?source=ASSIGNED&view=all" className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite hover:text-ink">
                View team assigned work <ChevronRight className="size-3.5" aria-hidden />
              </Link>
              <span className="text-[11px] text-stone">· overdue assigned work is visible per person above</span>
            </div>
          </V4Panel>
        </div>

        {/* Recent activity */}
        <div className="lg:col-span-12">
          <V4Panel>
            <V4PanelHeader
              eyebrow="Activity"
              title="Recent important team events"
              action={
                <Link href="/reports/activity" className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite hover:text-ink">
                  All activity <ChevronRight className="size-3.5" aria-hidden />
                </Link>
              }
            />
            {team.activity.length === 0 ? (
              <p className="mt-4 rounded-xl px-4 py-6 text-[13px] text-graphite ring-1 ring-line">
                No meaningful team events in the last few days.
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
                {team.activity.map((item) => (
                  <li key={item.id}>
                    <Link href={item.href ?? '#'} className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-bone">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-ink">{item.label}</p>
                        <p className="text-[11px] text-stone">
                          <span>{new Date(item.occurredAt).toLocaleString('en-US', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                        </p>
                      </div>
                      {item.href && <ChevronRight className="size-3.5 shrink-0 text-stone" aria-hidden />}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </V4Panel>
        </div>
      </div>
    </div>
  )
}
