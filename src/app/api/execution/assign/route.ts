import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { executeAssignOpportunity, WorkflowError } from '@/lib/execution/service'

export const dynamic = 'force-dynamic'

/**
 * POST /api/execution/assign
 * Body: { dossierId, assigneeRepId }
 * Assigns a qualified opportunity dossier: the canonical convert path creates or
 * reuses the lead, ownership moves to the assignee, and one task is opened.
 */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const dossierId = typeof body.dossierId === 'string' ? body.dossierId : ''
  const assigneeRepId = typeof body.assigneeRepId === 'string' ? body.assigneeRepId : ''
  if (!dossierId || !assigneeRepId) {
    return NextResponse.json({ error: 'dossierId and assigneeRepId are required.' }, { status: 400 })
  }
  const canAssign = auth.isOwner || auth.isAdmin || auth.isManager || assigneeRepId === auth.repId
  if (!canAssign) {
    return NextResponse.json({ error: 'Only managers and admins can assign work.' }, { status: 403 })
  }

  try {
    const store = await createScoutStore()
    const result = await executeAssignOpportunity(store, auth, { dossierId, assigneeRepId })
    return NextResponse.json(result, { status: 201 })
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Assignment failed.' }, { status: 500 })
  }
}
