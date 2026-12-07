import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { executeWonHandoff, WorkflowError } from '@/lib/execution/service'

export const dynamic = 'force-dynamic'

/**
 * POST /api/execution/handoff
 * Body: { leadId }
 * Records the won client/project handoff against the canonical lead and, only
 * from already-approved proof facts, a portfolio_projects draft.
 */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  if (!auth.isOwner && !auth.isAdmin) {
    return NextResponse.json({ error: 'Only owners and admins can record a handoff.' }, { status: 403 })
  }

  const body = await request.json().catch(() => ({}))
  const leadId = typeof body.leadId === 'string' ? body.leadId : ''
  if (!leadId) return NextResponse.json({ error: 'leadId is required.' }, { status: 400 })

  try {
    const store = await createScoutStore()
    const result = await executeWonHandoff(store, auth, { leadId })
    return NextResponse.json(result, { status: 201 })
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Handoff failed.' }, { status: 500 })
  }
}
