import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { safeErrorResponse } from '@/lib/errors'
import { loadSenderReview } from '@/lib/conversation/sender-review'

export const dynamic = 'force-dynamic'

/** Thread messages with sender provenance, evidence and the review audit. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  let store
  try {
    store = await createScoutStore()
  } catch {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }
  const actor = await getAuthContext().catch(() => null)
  if (!actor) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  try {
    const data = await loadSenderReview(store, id, actor)
    if (!data) return NextResponse.json({ error: 'Lead not found.' }, { status: 404 })
    return NextResponse.json(data)
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not load sender review.', 'leads/[id]/sender')
  }
}
