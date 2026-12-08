'use client'

/**
 * Team workload, overdue work, ownership gaps and the daily plan.
 *
 * Self-fetching so the widget owns its loading, empty and error states; a
 * failure here degrades to a retry and never takes the training page down.
 * Every number comes from the one deterministic read model
 * (`src/lib/training/workload.ts`).
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Loader2, RefreshCw } from 'lucide-react'
import {
  V4Chip,
  V4Empty,
  V4Error,
  V4Panel,
  V4PanelHeader,
  V4Skeleton,
} from '@/components/v4/primitives'

interface Capacity {
  status: string
  plannedMinutes: number
  availableMinutes: number | null
  utilizationPct: number | null
  overloadMinutes: number
}

interface WorkloadRow {
  repId: string
  repName: string
  openTasks: number
  overdueTasks: number
  waitingTasks: number
  capacity: Capacity
  overloaded: boolean
}

interface OverdueTaskItem {
  taskId: string
  repId: string
  repName: string
  title: string
  kind: string
  dueAt: string
  daysOverdue: number
}

interface DueFollowUpItem {
  leadId: string
  repId: string
  repName: string
  company: string | null
  person: string
  followUpLabel: string | null
  href: string
}

interface UnassignedTaskItem {
  taskId: string
  title: string
  kind: string
  status: string
  dueAt: string | null
  assigneeRepId: string | null
}

interface DailyPlanRow {
  repId: string
  repName: string
  businessDate: string
  assigned: number
  completed: number
  remaining: number
  openTasks: number
  overdueTasks: number
  readinessPct: number
  weakDays: number[]
}

interface WorkloadPayload {
  workload: WorkloadRow[]
  overdue: { tasks: OverdueTaskItem[]; followUps: DueFollowUpItem[] }
  unassigned: UnassignedTaskItem[]
  plans: DailyPlanRow[]
}

const CAPACITY_LABEL: Record<string, string> = {
  available: 'Available',
  near_capacity: 'Near capacity',
  overloaded: 'Overloaded',
  not_configured: 'Not configured',
}

export function TeamWorkload() {
  const [data, setData] = useState<WorkloadPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/team/training/workload', { cache: 'no-store' })
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error ?? `Could not load workload (${response.status}).`)
      }
      setData((await response.json()) as WorkloadPayload)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load workload.')
    } finally {
      setLoading(false)
    }
  }, [])

  // Data fetch on mount: the state update happens in the async callback,
  // not synchronously in the effect body.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [load])

  const busy = loading && data === null

  return (
    <div className="space-y-5">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Workload"
          title="Open work vs capacity"
          hint="Open assigned tasks per rep against the one capacity projection. Overload is planned minutes over available minutes — never a productivity score."
          action={
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium text-graphite ring-1 ring-line transition-colors hover:text-ink disabled:opacity-50"
            >
              {loading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <RefreshCw className="size-3.5" aria-hidden />}
              Refresh
            </button>
          }
        />
        <div className="mt-4">
          {busy ? <V4Skeleton variant="row" /> : null}
          {error ? <V4Error message={error} onRetry={() => void load()} /> : null}
          {!loading && !error && data && data.workload.length === 0 ? (
            <V4Empty title="No reps yet" body="Workload appears once a rep is in this organization." />
          ) : null}
          {!loading && !error && data && data.workload.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line text-[10px] uppercase tracking-[0.14em] text-stone">
                    <th className="py-2 pr-3 font-medium">Rep</th>
                    <th className="py-2 pr-3 font-medium">Open</th>
                    <th className="py-2 pr-3 font-medium">Overdue</th>
                    <th className="py-2 pr-3 font-medium">Waiting</th>
                    <th className="py-2 pr-3 font-medium">Planned</th>
                    <th className="py-2 pr-3 font-medium">Available</th>
                    <th className="py-2 font-medium">Capacity</th>
                  </tr>
                </thead>
                <tbody>
                  {data.workload.map((row) => (
                    <tr key={row.repId} className="border-b border-line/60 last:border-0">
                      <td className="py-2.5 pr-3 font-medium text-ink">
                        <Link href={`/team/${row.repId}`} className="hover:underline">
                          {row.repName}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-graphite">{row.openTasks}</td>
                      <td className="py-2.5 pr-3">
                        {row.overdueTasks > 0
                          ? <V4Chip tone="danger">{row.overdueTasks}</V4Chip>
                          : <span className="tabular-nums text-graphite">0</span>}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-graphite">{row.waitingTasks}</td>
                      <td className="py-2.5 pr-3 tabular-nums text-graphite">{row.capacity.plannedMinutes}m</td>
                      <td className="py-2.5 pr-3 tabular-nums text-graphite">
                        {row.capacity.availableMinutes == null ? '—' : `${row.capacity.availableMinutes}m`}
                      </td>
                      <td className="py-2.5">
                        <V4Chip tone={row.overloaded ? 'danger' : row.capacity.status === 'not_configured' ? 'neutral' : row.capacity.status === 'near_capacity' ? 'warning' : 'success'}>
                          {CAPACITY_LABEL[row.capacity.status] ?? row.capacity.status}
                        </V4Chip>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </V4Panel>

      {data && data.unassigned.length > 0 ? (
        <V4Panel>
          <V4PanelHeader
            eyebrow="Ownership"
            title="Unassigned work needs a decision"
            hint="Open tasks whose assignee is missing or no longer an active rep. Relay never auto-reassigns these."
          />
          <ul className="mt-4 divide-y divide-line/70">
            {data.unassigned.map((task) => (
              <li key={task.taskId} className="flex flex-wrap items-center gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-ink">{task.title}</p>
                  <p className="font-mono text-[11px] text-stone">
                    {task.kind} · {task.assigneeRepId ? `assignee ${task.assigneeRepId}` : 'no assignee'}
                  </p>
                </div>
                <V4Chip tone="warning">Needs owner</V4Chip>
                <Link
                  href="/tasks?view=all"
                  className="inline-flex shrink-0 items-center rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity hover:opacity-90"
                >
                  Assign
                </Link>
              </li>
            ))}
          </ul>
        </V4Panel>
      ) : null}

      <V4Panel>
        <V4PanelHeader
          eyebrow="Overdue"
          title="Overdue tasks and due follow-ups"
          hint="Overdue assigned work oldest first, then follow-ups the canonical conversation projection marks due."
        />
        <div className="mt-4 space-y-4">
          {busy ? <V4Skeleton variant="row" /> : null}
          {error ? <V4Error message={error} onRetry={() => void load()} /> : null}
          {!loading && !error && data && data.overdue.tasks.length === 0 && data.overdue.followUps.length === 0 ? (
            <V4Empty title="Nothing overdue" body="Overdue tasks and due follow-ups appear here with the owner and age." />
          ) : null}
          {!loading && !error && data && data.overdue.tasks.length > 0 ? (
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">Tasks</p>
              <ul className="mt-2 divide-y divide-line/70">
                {data.overdue.tasks.map((task) => (
                  <li key={task.taskId} className="flex flex-wrap items-center gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-ink">{task.title}</p>
                      <p className="text-[11px] text-stone">{task.repName} · {task.kind}</p>
                    </div>
                    <V4Chip tone={task.daysOverdue >= 2 ? 'danger' : 'warning'}>
                      {task.daysOverdue === 0 ? 'due today' : `${task.daysOverdue}d overdue`}
                    </V4Chip>
                    <Link
                      href={`/tasks?task=assigned:${task.taskId}`}
                      className="inline-flex shrink-0 items-center rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity hover:opacity-90"
                    >
                      Open
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {!loading && !error && data && data.overdue.followUps.length > 0 ? (
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">Follow-ups due</p>
              <ul className="mt-2 divide-y divide-line/70">
                {data.overdue.followUps.map((item) => (
                  <li key={item.leadId} className="flex flex-wrap items-center gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-ink">{item.company ?? item.person}</p>
                      <p className="text-[11px] text-stone">{item.repName}</p>
                    </div>
                    <V4Chip tone="warning">{item.followUpLabel ?? 'Follow-up due'}</V4Chip>
                    <Link
                      href={item.href}
                      className="inline-flex shrink-0 items-center rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity hover:opacity-90"
                    >
                      Open
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </V4Panel>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Daily plan"
          title="Goals and progress today"
          hint="The canonical daily target per rep, completed units, open work and training readiness."
        />
        <div className="mt-4">
          {busy ? <V4Skeleton variant="row" /> : null}
          {error ? <V4Error message={error} onRetry={() => void load()} /> : null}
          {!loading && !error && data && data.plans.length === 0 ? (
            <V4Empty title="No reps yet" body="The daily plan appears once a rep is in this organization." />
          ) : null}
          {!loading && !error && data && data.plans.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line text-[10px] uppercase tracking-[0.14em] text-stone">
                    <th className="py-2 pr-3 font-medium">Rep</th>
                    <th className="py-2 pr-3 font-medium">Target</th>
                    <th className="py-2 pr-3 font-medium">Done</th>
                    <th className="py-2 pr-3 font-medium">Remaining</th>
                    <th className="py-2 pr-3 font-medium">Open tasks</th>
                    <th className="py-2 pr-3 font-medium">Training</th>
                    <th className="py-2 font-medium">Weak days</th>
                  </tr>
                </thead>
                <tbody>
                  {data.plans.map((row) => (
                    <tr key={row.repId} className="border-b border-line/60 last:border-0">
                      <td className="py-2.5 pr-3 font-medium text-ink">
                        <Link href={`/team/${row.repId}`} className="hover:underline">
                          {row.repName}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-graphite">{row.assigned}</td>
                      <td className="py-2.5 pr-3 tabular-nums text-ink">{row.completed}</td>
                      <td className="py-2.5 pr-3 tabular-nums text-graphite">{row.remaining}</td>
                      <td className="py-2.5 pr-3 tabular-nums text-graphite">
                        {row.openTasks}
                        {row.overdueTasks > 0 ? <span className="ml-1 text-status-danger">({row.overdueTasks} late)</span> : null}
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2">
                          <div className="h-1 w-16 overflow-hidden rounded-full bg-bone-raised">
                            <div
                              className="h-full rounded-full bg-status-success"
                              style={{ width: `${Math.min(100, row.readinessPct)}%` }}
                            />
                          </div>
                          <span className="font-mono text-[11px] text-graphite">{row.readinessPct}%</span>
                        </div>
                      </td>
                      <td className="py-2.5 text-graphite">
                        {row.weakDays.length === 0 ? '—' : row.weakDays.map((day) => `D${day}`).join(', ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </V4Panel>
    </div>
  )
}
