import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { toUnifiedTaskFromAssigned } from '@/lib/tasks/map-unified-task'
import { canPerformTeamAction } from '@/lib/team/command-center'
import { applyTeamTaskPatch } from '../patch'

export const dynamic = 'force-dynamic'

/** Team → Work inline edit: assignee, due, priority, status, title, note. */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (
    !canPerformTeamAction(
      { isOwner: auth.isOwner, isAdmin: auth.isAdmin, isManager: auth.isManager, capabilities: auth.capabilities },
      'task.edit',
    )
  ) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const store = await createScoutStore()
  try {
    const task = await applyTeamTaskPatch(store.getSupabaseClient(), auth, id, {
      assigneeRepId: typeof body.assigneeRepId === 'string' ? body.assigneeRepId : undefined,
      dueAt: typeof body.dueAt === 'string' ? body.dueAt : body.dueAt === null ? null : undefined,
      priority: typeof body.priority === 'string' ? (body.priority as never) : undefined,
      status: typeof body.status === 'string' ? (body.status as never) : undefined,
      title: typeof body.title === 'string' ? body.title : undefined,
      description: typeof body.description === 'string' ? body.description : undefined,
      waitingOn: typeof body.waitingOn === 'string' ? (body.waitingOn as never) : undefined,
      note: typeof body.note === 'string' ? body.note : undefined,
    })
    return NextResponse.json({ task: toUnifiedTaskFromAssigned(task) })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed'
    const status = /invalid due date|closed tasks|only open/i.test(message)
      ? 400
      : /not allowed|outside|only managers|not found/i.test(message)
        ? 403
        : 500
    return NextResponse.json({ error: message }, { status })
  }
}
