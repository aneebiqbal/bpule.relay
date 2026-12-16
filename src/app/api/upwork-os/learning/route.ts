import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import {
  loadLearningReport,
  listLearningRecommendations,
  analyzeAndPersistRecommendations,
} from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** GET /api/upwork-os/learning — the observed report plus stored recommendations. */
export async function GET() {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  try {
    const [report, recommendations] = await Promise.all([
      loadLearningReport(ctx.store, ctx.authCtx.orgId),
      listLearningRecommendations(ctx.store, ctx.authCtx.orgId),
    ])
    return NextResponse.json({ report, recommendations })
  } catch (error) {
    return serverError(error)
  }
}

/**
 * POST /api/upwork-os/learning — persist the current findings as PROPOSED
 * recommendations for human review. Idempotent on (code, category).
 */
export async function POST(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  let body: { action?: string } = {}
  try {
    body = await request.json()
  } catch {
    body = {}
  }
  if (body.action !== 'save') return badRequest('Unsupported action.')
  try {
    const saved = await analyzeAndPersistRecommendations(ctx.store, ctx.authCtx.orgId)
    return NextResponse.json({ ok: true, saved })
  } catch (error) {
    return serverError(error)
  }
}
