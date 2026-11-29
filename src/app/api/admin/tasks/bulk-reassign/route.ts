import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { reassignAssignedTask } from '@/lib/tasks/assigned-tasks'
import { safeErrorResponse } from '@/lib/errors'

export const dynamic = 'force-dynamic'

interface ItemInput {
  taskId?: unknown
  repId?: unknown
}

/**
 * Bulk task reassignment with a preview.
 *
 * `dryRun: true` validates every task and target rep and reports the move that
 * would happen without writing. A real run applies item by item and reports
 * per-item failures, so one bad row never silently blocks the rest. Historical
 * attribution is preserved by `reassignAssignedTask` (previous assignee, task
 * event) — nothing is erased.
 */
async function requireTaskManager() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!ctx.isManager && !ctx.isAdmin && !ctx.isOwner) {
    return { error: NextResponse.json({ error: 'Manager access required.' }, { status: 403 }) }
  }
  return { ctx, client: (await createScoutStore()).getSupabaseClient() }
}

export async function POST(request: Request) {
  const auth = await requireTaskManager()
  if (auth.error) return auth.error

  const body = (await request.json().catch(() => ({}))) as { items?: unknown; reason?: unknown; dryRun?: unknown }
  const dryRun = body.dryRun === true
  const reason = typeof body.reason === 'string' ? body.reason.slice(0, 500) : null
  const items: ItemInput[] = Array.isArray(body.items) ? body.items.map((row) => (row !== null && typeof row === 'object' ? row as ItemInput : {})) : []
  if (items.length === 0) return NextResponse.json({ error: 'items is required.' }, { status: 400 })
  if (items.length > 100) return NextResponse.json({ error: 'A bulk request may contain at most 100 tasks.' }, { status: 400 })

  const taskIds = [...new Set(items.map((item) => (typeof item.taskId === 'string' ? item.taskId : '')).filter(Boolean))]
  const repIds = [...new Set(items.map((item) => (typeof item.repId === 'string' ? item.repId : '')).filter(Boolean))]

  try {
    const taskRows = await auth.client
      .from('assigned_tasks')
      .select('id, title, assignee_rep_id, status')
      .eq('organization_id', auth.ctx.orgId)
      .in('id', taskIds)
      .limit(200)
    if (taskRows.error) return safeErrorResponse(taskRows.error, 500, 'Could not load tasks.', 'admin/tasks/bulk-reassign')

    // The current assignee is not necessarily named in the request; load them
    // too so the preview can show who is losing the work.
    const knownRepIds = [
      ...new Set([...repIds, ...(taskRows.data ?? []).map((row) => String(row.assignee_rep_id))]),
    ]
    const repRows = await auth.client
      .from('reps')
      .select('id, name')
      .eq('organization_id', auth.ctx.orgId)
      .in('id', knownRepIds)
      .limit(200)
    if (repRows.error) return safeErrorResponse(repRows.error, 500, 'Could not load reps.', 'admin/tasks/bulk-reassign')

    const taskById = new Map((taskRows.data ?? []).map((row) => [row.id as string, row]))
    const repNameById = new Map((repRows.data ?? []).map((row) => [row.id as string, row.name as string]))
    const repName = (id: string) => repNameById.get(id) ?? 'Unknown'

    const results: Array<{ taskId: string; ok: boolean; error: string | null; from: string | null; to: string | null }> = []
    for (const item of items) {
      const taskId = typeof item.taskId === 'string' ? item.taskId : ''
      const repId = typeof item.repId === 'string' ? item.repId : ''
      const task = taskById.get(taskId)
      if (!taskId || !task) {
        results.push({ taskId, ok: false, error: 'Task not found in this organization', from: null, to: null })
        continue
      }
      if (!repId || !repNameById.has(repId)) {
        results.push({ taskId, ok: false, error: 'New assignee not found in this organization', from: repName(String(task.assignee_rep_id)), to: null })
        continue
      }
      const from = repName(String(task.assignee_rep_id))
      const to = repName(repId)
      if (dryRun) {
        results.push({ taskId, ok: true, error: null, from, to })
        continue
      }
      try {
        await reassignAssignedTask(auth.client, auth.ctx, taskId, repId, reason)
        results.push({ taskId, ok: true, error: null, from, to })
      } catch (error) {
        results.push({ taskId, ok: false, error: error instanceof Error ? error.message : 'Reassignment failed', from, to })
      }
    }

    return NextResponse.json({ dryRun, results })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not reassign tasks.', 'admin/tasks/bulk-reassign')
  }
}
