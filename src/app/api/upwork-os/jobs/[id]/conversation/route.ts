import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { saveConversation, getConversation, conversationContext } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

const STATES = new Set(['applied', 'needs_reply', 'interview', 'waiting_on_client', 'offer', 'negotiation', 'won', 'lost', 'closed'])

/** POST /api/upwork-os/jobs/[id]/conversation — persist conversation context. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { id } = await params

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }
  const state = typeof body.relationshipState === 'string' ? body.relationshipState : ''
  if (!STATES.has(state)) return badRequest('Unknown relationship state.')
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

  try {
    await saveConversation(ctx.store, ctx.authCtx.orgId, {
      jobId: id,
      relationshipState: state,
      agreedRequirements: list(body.agreedRequirements),
      unresolvedQuestions: list(body.unresolvedQuestions),
      promises: list(body.promises),
    })
    return NextResponse.json({ ok: true, conversation: conversationContext(await getConversation(ctx.store, id)) })
  } catch (error) {
    return serverError(error)
  }
}
