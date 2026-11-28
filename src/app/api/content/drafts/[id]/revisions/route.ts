import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/current'
import { createScoutStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * Ownership check for a draft-scoped route. Returns the persona's rep id when
 * the caller may act, or an error response to return instead.
 */
async function authorize(
  user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>,
  draftId: string,
): Promise<{ store: Awaited<ReturnType<typeof createScoutStore>> } | { response: NextResponse }> {
  const store = await createScoutStore()
  const draft = await store.getContentDraft(draftId)
  if (!draft) return { response: NextResponse.json({ error: 'Draft not found' }, { status: 404 }) }
  const persona = await store.getContentPersona(draft.personaId)
  if (persona && persona.repId !== user.rep.id && user.rep.role !== 'admin') {
    return { response: NextResponse.json({ error: 'Not authorized' }, { status: 403 }) }
  }
  return { store }
}

/** GET /api/content/drafts/[id]/revisions — the draft's saved-state history. */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const { id } = await params
  const auth = await authorize(user, id)
  if ('response' in auth) return auth.response

  const revisions = await auth.store.listContentDraftRevisions(id)
  return NextResponse.json({ revisions })
}

/**
 * POST /api/content/drafts/[id]/revisions — restore one saved state.
 * Body: { revisionId }
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const { id } = await params
  const auth = await authorize(user, id)
  if ('response' in auth) return auth.response

  const body = await req.json().catch(() => null)
  const revisionId = body?.revisionId as string | undefined
  if (!revisionId) return NextResponse.json({ error: 'revisionId required' }, { status: 400 })

  try {
    const draft = await auth.store.restoreContentDraftRevision(revisionId)
    if (draft.id !== id) return NextResponse.json({ error: 'Revision does not belong to this draft' }, { status: 400 })
    return NextResponse.json({ draft })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const status = message === 'Revision not found' ? 404 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
