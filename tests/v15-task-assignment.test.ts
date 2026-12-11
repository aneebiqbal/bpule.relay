/**
 * V15 unified task assignment contracts.
 *
 * Recurrence is idempotent by a stable key; bulk edits reuse the canonical
 * single-task path; target edits never rewrite completed quantity; every new
 * write path leaves a task_events audit record.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  planTaskEdit,
  recurrenceTaskKey,
  shouldGenerateTemplateForDate,
  type TaskEditActor,
} from '@/lib/tasks/assignment'
import type { AssignedTaskRow } from '@/lib/tasks/types'

const ROOT = process.cwd()
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

function task(over: Partial<AssignedTaskRow> = {}): AssignedTaskRow {
  return {
    id: 't-1',
    organization_id: 'org-1',
    assignee_rep_id: 'rep-a',
    created_by_rep_id: 'mgr-1',
    lead_id: null,
    profile_id: null,
    revenue_identity_id: null,
    job_id: null,
    kind: 'CUSTOM',
    title: 'General work',
    description: null,
    priority: 'NORMAL',
    due_at: null,
    status: 'OPEN',
    waiting_on: null,
    waiting_note: null,
    transfer_requested_by: null,
    transfer_requested_to: null,
    transfer_reason: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    completed_at: null,
    cancelled_at: null,
    cancel_reason: null,
    previous_assignee_rep_id: null,
    quantity_target: 10,
    quantity_completed: 4,
    reminder_at: null,
    recurrence_key: null,
    recurrence_template_id: null,
    ...over,
  }
}

const manager: TaskEditActor = { repId: 'mgr-1', isManager: true, isAdmin: false, isOwner: false }
const assignee: TaskEditActor = { repId: 'rep-a', isManager: false, isAdmin: false, isOwner: false }
const stranger: TaskEditActor = { repId: 'rep-z', isManager: false, isAdmin: false, isOwner: false }

describe('recurrence idempotency', () => {
  it('the recurrence key is stable for a template, business date and rep', () => {
    const a = recurrenceTaskKey('tpl-1', '2026-12-22', 'rep-a')
    const b = recurrenceTaskKey('tpl-1', '2026-12-22', 'rep-a')
    expect(a).toBe(b)
    expect(a).not.toBe(recurrenceTaskKey('tpl-1', '2026-12-23', 'rep-a'))
    expect(a).not.toBe(recurrenceTaskKey('tpl-1', '2026-12-22', 'rep-b'))
  })

  it('WEEKDAYS skips Saturday and Sunday; DAILY never skips', () => {
    // 2026-12-26 is a Saturday, 2026-12-27 a Sunday, 2026-12-28 a Monday.
    expect(shouldGenerateTemplateForDate('WEEKDAYS', '2026-12-26')).toBe(false)
    expect(shouldGenerateTemplateForDate('WEEKDAYS', '2026-12-27')).toBe(false)
    expect(shouldGenerateTemplateForDate('WEEKDAYS', '2026-12-28')).toBe(true)
    expect(shouldGenerateTemplateForDate('DAILY', '2026-12-26')).toBe(true)
    expect(shouldGenerateTemplateForDate('NONE', '2026-12-28')).toBe(false)
  })

  it('the schema enforces one occurrence per org, key', () => {
    const sql = read('supabase/migrations/20261222000000_v15_unified_task_assignment.sql')
    expect(sql).toMatch(/create unique index if not exists assigned_tasks_recurrence_key/)
    expect(sql).toMatch(/where recurrence_key is not null/)
  })

  it('materialization checks existing keys before inserting and treats a race as a skip', () => {
    const source = read('src/lib/tasks/assignment.ts')
    const fn = source.slice(source.indexOf('export async function materializeRecurringTasks'))
    const body = fn.slice(0, fn.indexOf('\nexport function dueDateParts'))
    expect(body).toMatch(/in\('recurrence_key', keys\)/)
    expect(body).toMatch(/existing\.has\(key\)/)
    expect(body).toMatch(/23505/)
  })

  it('the unified loader materializes recurring work so manager surfaces see it', () => {
    const source = read('src/lib/tasks/load-unified-tasks.ts')
    expect(source).toMatch(/materializeRecurringTasks\(client, auth\)/)
    // A rep must not be able to generate work for others by loading a page.
    expect(source).toMatch(/auth\.isManager \|\| auth\.isAdmin \|\| auth\.isOwner/)
  })

  it('the recur route is manager-only', () => {
    expect(read('src/app/api/tasks/recur/route.ts')).toMatch(/!auth\.isManager && !auth\.isAdmin && !auth\.isOwner/)
  })
})

describe('history-preserving target edits', () => {
  it('a target change emits TASK_TARGET_CHANGED and never touches completed work', () => {
    const planned = planTaskEdit(task({ status: 'DONE', completed_at: '2026-12-20T09:00:00Z', quantity_completed: 7 }), { quantityTarget: 20 }, manager)
    expect(planned.update.quantity_target).toBe(20)
    expect(planned.update).not.toHaveProperty('quantity_completed')
    expect(planned.update).not.toHaveProperty('completed_at')
    expect(planned.events).toContainEqual({ eventType: 'TASK_TARGET_CHANGED', metadata: { previous_target: 10, new_target: 20 } })
  })

  it('logging progress is audited separately and capped by the target', () => {
    const planned = planTaskEdit(task(), { quantityCompleted: 6 }, assignee)
    expect(planned.update.quantity_completed).toBe(6)
    expect(planned.events).toContainEqual({ eventType: 'TASK_PROGRESS_CHANGED', metadata: { quantity_completed: 6, quantity_target: 10 } })
    expect(() => planTaskEdit(task(), { quantityCompleted: 11 }, assignee)).toThrow(/exceed/)
  })

  it('an assignee cannot change the target', () => {
    expect(() => planTaskEdit(task(), { quantityTarget: 12 }, assignee)).toThrow(/Not allowed/)
  })
})

describe('bulk assignment and editing', () => {
  it('bulk edits go through the canonical single-task path', () => {
    const source = read('src/lib/tasks/assignment.ts')
    const fn = source.slice(source.indexOf('export async function bulkEditAssignedTasks'))
    const body = fn.slice(0, fn.indexOf('\n}'))
    expect(body).toMatch(/reassignAssignedTask\(client, auth, taskId/)
    expect(body).toMatch(/editAssignedTask\(client, auth, taskId, patch\)/)
    expect(body).toMatch(/taskId, ok: false, error/)
  })

  it('the route rejects non-managers and caps the batch at 100', () => {
    const route = read('src/app/api/tasks/bulk/route.ts')
    expect(route).toMatch(/!auth\.isManager && !auth\.isAdmin && !auth\.isOwner/)
    expect(route).toMatch(/at most 100/)
  })

  it('the route requires a non-empty patch', () => {
    expect(read('src/app/api/tasks/bulk/route.ts')).toMatch(/patch is required/)
  })
})

describe('reassignment and audit', () => {
  it('reassignment preserves creator, creation time and the event log', () => {
    const source = read('src/lib/tasks/assigned-tasks.ts')
    const fn = source.slice(source.indexOf('export async function reassignAssignedTask'))
    const body = fn.slice(0, fn.indexOf('export async function canOperateOnTask'))
    expect(body).toMatch(/previous_assignee_rep_id: previous/)
    expect(body).toMatch(/TASK_REASSIGNED/)
    expect(body).not.toMatch(/created_by_rep_id:/)
    expect(body).not.toMatch(/created_at:/)
  })

  it('the generic edit path records a reassignment with the reason', () => {
    const planned = planTaskEdit(task(), { assigneeRepId: 'rep-b', reason: 'On leave' }, manager)
    expect(planned.assigneeChanged).toEqual({ from: 'rep-a', to: 'rep-b' })
    expect(planned.update.previous_assignee_rep_id).toBe('rep-a')
    expect(planned.events).toContainEqual({
      eventType: 'TASK_REASSIGNED',
      metadata: { previous_assignee_rep_id: 'rep-a', new_assignee_rep_id: 'rep-b', reason: 'On leave' },
    })
  })

  it('only a manager may reassign through the edit path', () => {
    expect(() => planTaskEdit(task(), { assigneeRepId: 'rep-b' }, assignee)).toThrow(/Only managers/)
  })

  it('duplication opens a fresh task and audits the source', () => {
    const source = read('src/lib/tasks/assignment.ts')
    const fn = source.slice(source.indexOf('export async function duplicateAssignedTask'))
    const body = fn.slice(0, fn.indexOf('\nexport async function editAssignedTask'))
    expect(body).toMatch(/status: 'OPEN'/)
    expect(body).toMatch(/quantity_completed: 0/)
    expect(body).toMatch(/recurrence_key: null/)
    expect(body).toMatch(/TASK_DUPLICATED/)
    expect(body).toMatch(/duplicated_from: taskId/)
  })

  it('the new audit event types are in the schema', () => {
    const sql = read('supabase/migrations/20261222000000_v15_unified_task_assignment.sql')
    for (const eventType of ['TASK_EDITED', 'TASK_TARGET_CHANGED', 'TASK_PROGRESS_CHANGED', 'TASK_DUPLICATED', 'TASK_RECURRENCE_GENERATED']) {
      expect(sql).toContain(eventType)
    }
  })
})

describe('task lifecycle through the edit path', () => {
  it('completing sets completed_at and audits TASK_COMPLETED', () => {
    const planned = planTaskEdit(task(), { status: 'DONE' }, assignee, new Date('2026-12-22T12:00:00Z'))
    expect(planned.update.status).toBe('DONE')
    expect(planned.update.completed_at).toBe('2026-12-22T12:00:00.000Z')
    expect(planned.events).toContainEqual({ eventType: 'TASK_COMPLETED', metadata: { via: 'edit' } })
  })

  it('reopening clears the closed timestamps and audits TASK_REOPENED', () => {
    const planned = planTaskEdit(task({ status: 'DONE', completed_at: '2026-12-20T09:00:00Z' }), { status: 'OPEN' }, manager)
    expect(planned.update.completed_at).toBeNull()
    expect(planned.update.cancelled_at).toBeNull()
    expect(planned.events).toContainEqual({ eventType: 'TASK_REOPENED', metadata: { reopened_from: 'DONE' } })
  })

  it('a stranger cannot edit a task', () => {
    expect(() => planTaskEdit(task(), { priority: 'HIGH' }, stranger)).toThrow(/Not allowed/)
  })

  it('a no-op patch writes nothing', () => {
    const planned = planTaskEdit(task(), { priority: 'NORMAL' }, manager)
    expect(planned.update).toEqual({})
    expect(planned.events).toEqual([])
  })
})
