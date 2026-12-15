'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { cn } from 'cn'
import type { UnifiedTask, UnifiedTaskPriority, UnifiedTaskStatus } from '@/lib/tasks/types'
import { assignedTaskIdFromUnified, isDerivedTaskId } from '@/lib/tasks/map-unified-task'

const PRIORITIES: UnifiedTaskPriority[] = ['CRITICAL', 'HIGH', 'NORMAL', 'LOW']
const PRIORITY_LABEL: Record<UnifiedTaskPriority, string> = {
  CRITICAL: 'Critical',
  HIGH: 'High',
  NORMAL: 'Normal',
  LOW: 'Low',
}
const STATUSES: UnifiedTaskStatus[] = ['OPEN', 'IN_PROGRESS', 'WAITING', 'DONE', 'CANCELLED']
const STATUS_LABEL: Record<UnifiedTaskStatus, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In progress',
  WAITING: 'Waiting',
  DONE: 'Done',
  CANCELLED: 'Cancelled',
}

const control =
  'h-8 rounded-md border border-line bg-bone px-2 text-[12px] text-ink disabled:opacity-50'

export interface TaskAssignmentTableProps {
  tasks: UnifiedTask[]
  reps: Array<{ id: string; name: string }>
  canManage: boolean
  currentRepId: string
  timeZone?: string
  /** Where "Open" navigates. Agent 2's Work tab can pass `/team`. */
  basePath?: string
  /** When set, "Open" calls this instead of navigating (e.g. open a drawer). */
  onOpenTask?: (rawTaskId: string) => void
  onChanged: () => void
}

/**
 * The unified Work table: quick inline edit (assignee, target, due, priority,
 * status), bulk select + bulk edit, and duplicate. Every mutation goes through
 * the canonical `/api/tasks` routes, so audit and permissions match the single
 * task drawer. Derived rows are read-only projections and never selectable.
 */
export function TaskAssignmentTable({
  tasks,
  reps,
  canManage,
  currentRepId,
  timeZone = 'UTC',
  basePath = '/tasks',
  onOpenTask,
  onChanged,
}: TaskAssignmentTableProps) {
  const router = useRouter()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulk, setBulk] = useState<{
    assigneeRepId: string
    priority: string
    status: string
    due: string
    target: string
  }>({ assigneeRepId: '', priority: '', status: '', due: '', target: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const repName = useMemo(() => new Map(reps.map((r) => [r.id, r.name])), [reps])
  const selectable = tasks.filter((task) => !isDerivedTaskId(task.id) && assignedTaskIdFromUnified(task.id))
  const allSelected = selectable.length > 0 && selectable.every((task) => selected.has(assignedTaskIdFromUnified(task.id)!))

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(selectable.map((task) => assignedTaskIdFromUnified(task.id)!)))
  }

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function patch(id: string, patch: Record<string, unknown>) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/tasks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'edit', ...patch }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Could not save')
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setBusy(false)
    }
  }

  async function duplicate(id: string) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/tasks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'duplicate' }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Could not duplicate')
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not duplicate')
    } finally {
      setBusy(false)
    }
  }

  async function applyBulk() {
    const patch: Record<string, unknown> = {}
    if (bulk.assigneeRepId) patch.assigneeRepId = bulk.assigneeRepId
    if (bulk.priority) patch.priority = bulk.priority
    if (bulk.status) patch.status = bulk.status
    if (bulk.due) patch.dueAt = new Date(`${bulk.due}T17:00:00`).toISOString()
    if (bulk.target) patch.quantityTarget = Number(bulk.target)
    const ids = [...selected]
    if (ids.length === 0 || Object.keys(patch).length === 0) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/tasks/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, patch }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Bulk edit failed')
      const failed = (json.results ?? []).filter((row: { ok: boolean }) => !row.ok)
      if (failed.length > 0) {
        setError(`${failed.length} of ${ids.length} tasks could not be updated.`)
      }
      setSelected(new Set())
      setBulk({ assigneeRepId: '', priority: '', status: '', due: '', target: '' })
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk edit failed')
    } finally {
      setBusy(false)
    }
  }

  const selectedAssigned = tasks.filter((task) => selected.has(assignedTaskIdFromUnified(task.id) ?? ''))

  function openTask(rawId: string | null, unifiedId: string) {
    if (onOpenTask && rawId) {
      onOpenTask(rawId)
      return
    }
    router.push(rawId ? `${basePath}?task=${rawId}` : `${basePath}?task=${unifiedId}`)
  }

  return (
    <div className="space-y-2">
      {canManage && selected.size > 0 && (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-line bg-bone-raised px-3 py-2">
          <span className="text-[12px] font-medium text-ink">{selected.size} selected</span>
          <label className="text-[12px] text-graphite">
            Assignee
            <select
              className={cn(control, 'ml-1')}
              value={bulk.assigneeRepId}
              onChange={(e) => setBulk({ ...bulk, assigneeRepId: e.target.value })}
            >
              <option value="">Unchanged</option>
              {reps.map((rep) => (
                <option key={rep.id} value={rep.id}>{rep.name}</option>
              ))}
            </select>
          </label>
          <label className="text-[12px] text-graphite">
            Priority
            <select
              className={cn(control, 'ml-1')}
              value={bulk.priority}
              onChange={(e) => setBulk({ ...bulk, priority: e.target.value })}
            >
              <option value="">Unchanged</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
              ))}
            </select>
          </label>
          <label className="text-[12px] text-graphite">
            Status
            <select
              className={cn(control, 'ml-1')}
              value={bulk.status}
              onChange={(e) => setBulk({ ...bulk, status: e.target.value })}
            >
              <option value="">Unchanged</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>{STATUS_LABEL[s]}</option>
              ))}
            </select>
          </label>
          <label className="text-[12px] text-graphite">
            Due
            <input
              type="date"
              className={cn(control, 'ml-1')}
              value={bulk.due}
              onChange={(e) => setBulk({ ...bulk, due: e.target.value })}
            />
          </label>
          <label className="text-[12px] text-graphite">
            Target
            <input
              type="number"
              min={0}
              className={cn(control, 'ml-1 w-20')}
              value={bulk.target}
              onChange={(e) => setBulk({ ...bulk, target: e.target.value })}
            />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={applyBulk}
            className="h-8 rounded-md bg-ink px-3 text-[12px] font-medium text-bone transition-transform active:scale-[0.98] hover:opacity-90 disabled:opacity-50"
          >
            Apply
          </button>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="text-[12px] text-stone hover:text-ink"
          >
            Clear
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-[12px] text-status-danger">{error}</p>
      )}

      <div className="contain-layout overflow-x-auto rounded-lg border border-line bg-bone-raised">
        <table className="w-full min-w-[1080px] border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-stone">
              {canManage && (
                <th className="w-8 px-3 py-2.5">
                  <input
                    type="checkbox"
                    aria-label="Select all assigned tasks"
                    checked={allSelected}
                    onChange={toggleAll}
                  />
                </th>
              )}
              <th className="px-3 py-2.5 font-medium">Task</th>
              <th className="px-3 py-2.5 font-medium">Assignee</th>
              <th className="px-3 py-2.5 font-medium">Priority</th>
              <th className="px-3 py-2.5 font-medium">Target</th>
              <th className="px-3 py-2.5 font-medium">Due</th>
              <th className="px-3 py-2.5 font-medium">Status</th>
              <th className="px-3 py-2.5 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => {
              const rawId = assignedTaskIdFromUnified(task.id)
              const derived = isDerivedTaskId(task.id)
              const editable = canManage && !derived && Boolean(rawId)
              const isSelected = rawId ? selected.has(rawId) : false
              return (
                <tr
                  key={task.id}
                  className={cn(
                    'border-b border-line/70 transition-colors last:border-0 hover:bg-bone',
                    isSelected && 'bg-orange/5',
                  )}
                >
                  {canManage && (
                    <td className="px-3 py-2.5">
                      {!derived && rawId && (
                        <input
                          type="checkbox"
                          aria-label={`Select ${task.title}`}
                          checked={isSelected}
                          onChange={() => toggle(rawId)}
                        />
                      )}
                    </td>
                  )}
                  <td className="px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => openTask(rawId, task.id)}
                      className="text-left font-medium text-ink hover:underline"
                    >
                      {task.title}
                    </button>
                    <p className="text-[11px] text-graphite">
                      {[task.profileName, task.companyName, task.reason].filter(Boolean).join(' · ')}
                    </p>
                    {task.reminderAt && (
                      <p className="text-[11px] text-stone">
                        Reminder {new Date(task.reminderAt).toLocaleString('en-US', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                      </p>
                    )}
                    {task.recurrenceTemplateId && (
                      <span className="mt-0.5 inline-block rounded-full bg-cobalt-ink/10 px-1.5 py-0.5 text-[10px] font-medium text-cobalt-ink">
                        Recurring
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {editable ? (
                      <select
                        className={control}
                        value={task.assigneeRepId}
                        aria-label={`Assignee for ${task.title}`}
                        disabled={busy}
                        onChange={(e) => patch(rawId!, { assigneeRepId: e.target.value })}
                      >
                        {reps.map((rep) => (
                          <option key={rep.id} value={rep.id}>{rep.name}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-graphite">
                        {repName.get(task.assigneeRepId) ?? (task.assigneeRepId === currentRepId ? 'You' : '—')}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {editable ? (
                      <select
                        className={control}
                        value={task.priority}
                        aria-label={`Priority for ${task.title}`}
                        disabled={busy}
                        onChange={(e) => patch(rawId!, { priority: e.target.value })}
                      >
                        {PRIORITIES.map((p) => (
                          <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-graphite">{PRIORITY_LABEL[task.priority]}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {editable ? (
                      <input
                        type="number"
                        min={0}
                        className={cn(control, 'w-20')}
                        value={task.quantityTarget ?? ''}
                        placeholder="—"
                        aria-label={`Quantity target for ${task.title}`}
                        disabled={busy}
                        onChange={(e) => {
                          const value = e.target.value
                          if (value === '' || Number.isInteger(Number(value))) {
                            patch(rawId!, { quantityTarget: value === '' ? null : Number(value) })
                          }
                        }}
                      />
                    ) : (
                      <span className="text-graphite">
                        {task.quantityTarget != null ? `${task.quantityCompleted ?? 0}/${task.quantityTarget}` : '—'}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {editable ? (
                      <input
                        type="date"
                        className={control}
                        value={task.dueAt ? task.dueAt.slice(0, 10) : ''}
                        aria-label={`Due date for ${task.title}`}
                        disabled={busy}
                        onChange={(e) => patch(rawId!, { dueAt: e.target.value ? new Date(`${e.target.value}T17:00:00`).toISOString() : null })}
                      />
                    ) : (
                      <span className="text-graphite">
                        {task.dueAt ? new Date(task.dueAt).toLocaleDateString('en-US', { timeZone, month: 'short', day: 'numeric' }) : '—'}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {editable ? (
                      <select
                        className={control}
                        value={task.status}
                        aria-label={`Status for ${task.title}`}
                        disabled={busy}
                        onChange={(e) => patch(rawId!, { status: e.target.value })}
                      >
                        {STATUSES.map((s) => (
                          <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-graphite">{STATUS_LABEL[task.status]}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      {!derived && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => rawId && duplicate(rawId)}
                          className="text-[12px] font-medium text-graphite hover:text-ink hover:underline disabled:opacity-50"
                        >
                          Duplicate
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openTask(rawId, task.id)}
                        className="text-[12px] font-medium text-cobalt-ink hover:underline"
                      >
                        Open
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="sr-only" aria-live="polite">
        {selectedAssigned.length} tasks selected
      </p>
    </div>
  )
}
