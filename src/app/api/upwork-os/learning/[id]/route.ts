import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { decideLearningRecommendation, listLearningRecommendations } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** POST /api/upwork-os/learning/[id] — approve or dismiss a recommendation. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { id } = await params
  let body: { decision?: string } = {}
  try {
    body = await request.json()
  } catch {
    body = {}
  }
  if (body.decision !== 'approved' && body.decision !== 'dismissed') {
    return badRequest('Decision must be approved or dismissed.')
  }
  if (!(ctx.authCtx.isAdmin || ctx.authCtx.isOwner || ctx.authCtx.isManager)) {
    return NextResponse.json({ error: 'A manager must review recommendations.' }, { status: 403 })
  }
  try {
    await decideLearningRecommendation(ctx.store, ctx.authCtx.orgId, id, body.decision, ctx.authCtx)
    const recommendations = await listLearningRecommendations(ctx.store, ctx.authCtx.orgId)
    return NextResponse.json({ ok: true, recommendations })
  } catch (error) {
    return serverError(error)
  }
}
