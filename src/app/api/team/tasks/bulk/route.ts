import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { canPerformTeamAction } from '@/lib/team/command-center'
import { applyTeamTaskPatch, type TeamTaskPatch } from '../patch'

export const dynamic = 'force-dynamic'

/**
 * Team → Work bulk edit. Applies the same canonical patch per selected task and
 * reports per-task results, so one bad row never blocks the rest.
 */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (
    !canPerformTeamAction(
      { isOwner: auth.isOwner, isAdmin: auth.isAdmin, isManager: auth.isManager, capabilities: auth.capabilities },
      'task.bulk',
    )
  ) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => ({}))) as { ids?: unknown; patch?: unknown }
  const ids = Array.isArray(body.ids)
    ? [...new Set(body.ids.filter((value): value is string => typeof value === 'string' && value.length > 0))]
    : []
  if (ids.length === 0) return NextResponse.json({ error: 'ids is required.' }, { status: 400 })
  if (ids.length > 100) return NextResponse.json({ error: 'At most 100 tasks per bulk edit.' }, { status: 400 })

  const patch = (body.patch !== null && typeof body.patch === 'object' ? body.patch : {}) as TeamTaskPatch
  const store = await createScoutStore()
  const client = store.getSupabaseClient()

  const { data: tasks, error } = await client
    .from('assigned_tasks')
    .select('id')
    .eq('organization_id', auth.orgId)
    .in('id', ids)
    .limit(200)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const known = new Set(((tasks ?? []) as Array<{ id: string }>).map((row) => row.id))

  const results: Array<{ id: string; ok: boolean; error: string | null }> = []
  for (const id of ids) {
    if (!known.has(id)) {
      results.push({ id, ok: false, error: 'Task not found in this organization.' })
      continue
    }
    try {
      await applyTeamTaskPatch(client, auth, id, patch)
      results.push({ id, ok: true, error: null })
    } catch (catchError) {
      results.push({
        id,
        ok: false,
        error: catchError instanceof Error ? catchError.message : 'Update failed.',
      })
    }
  }

  return NextResponse.json({ ok: true, results })
}
