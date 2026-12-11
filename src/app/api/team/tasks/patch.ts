import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'
import {
  cancelAssignedTask,
  completeAssignedTask,
  reassignAssignedTask,
  reopenAssignedTask,
  rescheduleAssignedTask,
  resumeAssignedTask,
  setAssignedTaskWaiting,
  startAssignedTask,
  type TaskWaitingOn,
} from '@/lib/tasks/assigned-tasks'
import type { AssignedTaskRow, UnifiedTaskPriority, UnifiedTaskStatus } from '@/lib/tasks/types'

const PRIORITIES: readonly UnifiedTaskPriority[] = ['LOW', 'NORMAL', 'HIGH', 'CRITICAL']
const STATUSES: readonly UnifiedTaskStatus[] = ['OPEN', 'IN_PROGRESS', 'WAITING', 'DONE', 'CANCELLED']

export interface TeamTaskPatch {
  assigneeRepId?: string | null
  dueAt?: string | null
  priority?: UnifiedTaskPriority | null
  status?: UnifiedTaskStatus | null
  title?: string | null
  description?: string | null
  waitingOn?: TaskWaitingOn | null
  note?: string | null
}

/**
 * Apply one inline Work-tab edit through the canonical task writers.
 *
 * Status, assignment and due date go through the lifecycle functions (audit
 * events, attribution and notifications intact). Priority/title/description
 * have no lifecycle event in the canonical vocabulary, so they are a direct
 * org-scoped update — the same `assigned_tasks` row every surface reads.
 */
export async function applyTeamTaskPatch(
  client: DbClient,
  auth: AuthContext,
  taskId: string,
  patch: TeamTaskPatch,
): Promise<AssignedTaskRow> {
  const { data: current, error } = await client
    .from('assigned_tasks')
    .select('*')
    .eq('id', taskId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (error) throw new Error('Could not load the task.')
  if (!current) throw new Error('Task not found')
  if (patch.priority && !(PRIORITIES as readonly string[]).includes(patch.priority)) {
    throw new Error('Invalid priority.')
  }
  if (patch.status && !(STATUSES as readonly string[]).includes(patch.status)) {
    throw new Error('Invalid status.')
  }

  let row = current as AssignedTaskRow

  if (patch.assigneeRepId && patch.assigneeRepId !== row.assignee_rep_id) {
    row = await reassignAssignedTask(client, auth, taskId, patch.assigneeRepId, patch.note ?? null)
  }

  if (patch.dueAt !== undefined && patch.dueAt !== row.due_at) {
    row = await rescheduleAssignedTask(client, auth, taskId, patch.dueAt)
  }

  if (patch.status && patch.status !== row.status) {
    switch (patch.status) {
      case 'DONE':
        row = await completeAssignedTask(client, auth, taskId)
        break
      case 'CANCELLED':
        row = await cancelAssignedTask(client, auth, taskId, patch.note ?? null)
        break
      case 'IN_PROGRESS':
        row = await startAssignedTask(client, auth, taskId)
        break
      case 'WAITING':
        row = await setAssignedTaskWaiting(client, auth, taskId, patch.waitingOn ?? null, patch.note ?? null)
        break
      case 'OPEN':
        row = row.status === 'WAITING'
          ? await resumeAssignedTask(client, auth, taskId)
          : await reopenAssignedTask(client, auth, taskId)
        break
    }
  }

  const fields: Record<string, unknown> = {}
  if (patch.priority && patch.priority !== row.priority) fields.priority = patch.priority
  if (patch.title !== undefined && patch.title !== null && patch.title.trim() !== row.title) {
    fields.title = patch.title.trim()
  }
  if (patch.description !== undefined && patch.description !== row.description) {
    fields.description = patch.description
  }
  if (Object.keys(fields).length > 0) {
    const { data, error: updateError } = await client
      .from('assigned_tasks')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', taskId)
      .eq('organization_id', auth.orgId)
      .select('*')
      .single()
    if (updateError) throw new Error(updateError.message)
    row = data as AssignedTaskRow
  }

  return row
}
