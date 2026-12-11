import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { bulkEditAssignedTasks, type TaskEditPatch } from '@/lib/tasks/assignment'

export const dynamic = 'force-dynamic'

/**
 * Bulk assign or edit. Every row goes through the canonical single-task path,
 * so audit events and notifications are identical to a one-at-a-time edit and
 * one bad row never blocks the rest.
 */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!auth.isManager && !auth.isAdmin && !auth.isOwner) {
    return NextResponse.json({ error: 'Manager access required.' }, { status: 403 })
  }

  const body = await request.json().catch(() => ({}))
  const { ids, patch } = body as { ids?: unknown; patch?: TaskEditPatch }
  const taskIds = Array.isArray(ids)
    ? [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))]
    : []
  if (taskIds.length === 0) return NextResponse.json({ error: 'ids is required.' }, { status: 400 })
  if (taskIds.length > 100) {
    return NextResponse.json({ error: 'A bulk request may contain at most 100 tasks.' }, { status: 400 })
  }
  if (!patch || typeof patch !== 'object' || Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'patch is required.' }, { status: 400 })
  }

  const store = await createScoutStore()
  try {
    const results = await bulkEditAssignedTasks(store.getSupabaseClient(), auth, taskIds, patch)
    return NextResponse.json({ results })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Bulk edit failed'
    const status = /only managers/i.test(message) ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
