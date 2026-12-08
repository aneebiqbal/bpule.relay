import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { executeCoachingTask, WorkflowError } from '@/lib/execution/service'

export const dynamic = 'force-dynamic'

/**
 * POST /api/execution/coaching
 * Body: { repId }
 * Opens one manager coaching task for the rep's weak training days. Repeating
 * the same day set is a no-op.
 */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  if (!auth.isOwner && !auth.isAdmin && !auth.isManager) {
    return NextResponse.json({ error: 'Only owners, admins and managers can assign coaching.' }, { status: 403 })
  }

  const body = await request.json().catch(() => ({}))
  const repId = typeof body.repId === 'string' ? body.repId : ''
  if (!repId) return NextResponse.json({ error: 'repId is required.' }, { status: 400 })

  try {
    const store = await createScoutStore()
    const result = await executeCoachingTask(store, auth, { repId })
    return NextResponse.json(result, { status: result.created ? 201 : 200 })
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Coaching task failed.' }, { status: 500 })
  }
}
