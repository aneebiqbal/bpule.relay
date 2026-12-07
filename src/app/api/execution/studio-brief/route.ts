import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { executeStudioBrief, WorkflowError } from '@/lib/execution/service'

export const dynamic = 'force-dynamic'

/**
 * POST /api/execution/studio-brief
 * Body: { problemIds: string[] } or { query: string }
 * Maps recurring market problems to a canonical Studio content opportunity.
 */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  if (!auth.isOwner && !auth.isAdmin) {
    return NextResponse.json({ error: 'Only owners and admins can create a Studio brief.' }, { status: 403 })
  }

  const body = await request.json().catch(() => ({}))
  const problemIds = Array.isArray(body.problemIds)
    ? body.problemIds.filter((id: unknown): id is string => typeof id === 'string')
    : undefined
  const query = typeof body.query === 'string' ? body.query : undefined
  if ((!problemIds || problemIds.length === 0) && !query) {
    return NextResponse.json({ error: 'Provide problemIds or a query.' }, { status: 400 })
  }

  try {
    const store = await createScoutStore()
    const result = await executeStudioBrief(store, auth, { problemIds, query })
    return NextResponse.json(result, { status: 201 })
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Studio brief failed.' }, { status: 500 })
  }
}
