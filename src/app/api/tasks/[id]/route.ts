import { NextResponse } from 'next/server'
import { getDatabaseCapabilities, notAvailableBody } from '@/lib/operations/capabilities'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import {
  approveAssignedTaskTransfer,
  cancelAssignedTask,
  cancelAssignedTaskTransfer,
  completeAssignedTask,
  deleteAssignedTask,
  loadAssignedTaskDetail,
  reassignAssignedTask,
  declineAssignedTaskTransfer,
  reopenAssignedTask,
  requestAssignedTaskTransfer,
  rescheduleAssignedTask,
  resumeAssignedTask,
  startAssignedTask,
  setAssignedTaskWaiting,
  type TaskWaitingOn,
} from '@/lib/tasks/assigned-tasks'
import { duplicateAssignedTask, editAssignedTask, type TaskEditPatch } from '@/lib/tasks/assignment'
import { toUnifiedTaskFromAssigned } from '@/lib/tasks/map-unified-task'

export const dynamic = 'force-dynamic'

/** Task detail drawer: the task + its lifecycle, scoped. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const store = await createScoutStore()
  const client = store.getSupabaseClient()
  try {
    const detail = await loadAssignedTaskDetail(client, auth, id)
    if (!detail) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ task: toUnifiedTaskFromAssigned(detail.row), events: detail.events })
  } catch (err) {
    console.error('task detail failed:', err)
    return NextResponse.json({ error: 'Failed' }, { status: 500 })
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const { action, assigneeRepId, reason, dueAt, waitingOn, note } = body as {
    action?: 'complete' | 'cancel' | 'reassign' | 'start' | 'reschedule'
      | 'waiting' | 'resume' | 'reopen'
      | 'requestTransfer' | 'approveTransfer' | 'declineTransfer' | 'cancelTransfer'
      | 'edit' | 'duplicate' | 'delete'
    assigneeRepId?: string
    reason?: string
    dueAt?: string | null
    waitingOn?: TaskWaitingOn | null
    note?: string
  }

  if (!action) {
    return NextResponse.json({ error: 'action is required' }, { status: 400 })
  }

  const store = await createScoutStore()
  const client = store.getSupabaseClient()
  if (!(await getDatabaseCapabilities(client)).assignedTasks) {
    return NextResponse.json(notAvailableBody('assignedTasks'), { status: 503 })
  }

  try {
    if (action === 'edit') {
      const row = await editAssignedTask(client, auth, id, body as TaskEditPatch)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'duplicate') {
      const row = await duplicateAssignedTask(client, auth, id)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) }, { status: 201 })
    }
    if (action === 'delete') {
      const row = await deleteAssignedTask(client, auth, id)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'complete') {
      const row = await completeAssignedTask(client, auth, id)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'cancel') {
      const row = await cancelAssignedTask(client, auth, id, reason)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'reassign') {
      if (!assigneeRepId) {
        return NextResponse.json({ error: 'assigneeRepId required' }, { status: 400 })
      }
      const row = await reassignAssignedTask(client, auth, id, assigneeRepId, reason ?? null)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'waiting') {
      const row = await setAssignedTaskWaiting(client, auth, id, waitingOn ?? null, note ?? null)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'resume') {
      const row = await resumeAssignedTask(client, auth, id)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'reopen') {
      const row = await reopenAssignedTask(client, auth, id)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'requestTransfer') {
      if (!assigneeRepId) {
        return NextResponse.json({ error: 'assigneeRepId required' }, { status: 400 })
      }
      const row = await requestAssignedTaskTransfer(client, auth, id, assigneeRepId, reason ?? null)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'approveTransfer') {
      const row = await approveAssignedTaskTransfer(client, auth, id)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'declineTransfer') {
      const row = await declineAssignedTaskTransfer(client, auth, id)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'cancelTransfer') {
      const row = await cancelAssignedTaskTransfer(client, auth, id)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'reschedule') {
      const row = await rescheduleAssignedTask(client, auth, id, dueAt ?? null)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    if (action === 'start') {
      const row = await startAssignedTask(client, auth, id)
      return NextResponse.json({ task: toUnifiedTaskFromAssigned(row) })
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed'
    const status = /invalid due date|invalid reminder|invalid quantity|invalid status|closed tasks/i.test(message)
      ? 400
      : /not allowed|outside|only managers|not found/i.test(message) ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
