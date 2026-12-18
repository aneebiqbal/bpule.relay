import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { captureCompetitorResearch, listCompetitorResearch } from '@/lib/upwork-os/competitor-service'

export const dynamic = 'force-dynamic'

/** GET /api/upwork-os/competitors?profileId= — captured competitor research. */
export async function GET(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const profileId = new URL(request.url).searchParams.get('profileId')
  try {
    return NextResponse.json({
      research: await listCompetitorResearch(ctx.store, ctx.authCtx.orgId, profileId ?? undefined),
    })
  } catch (error) {
    return serverError(error)
  }
}

/**
 * POST /api/upwork-os/competitors — record one authorized, manual capture of a
 * competitor's public profile facts. Relay never scrapes or copies.
 */
export async function POST(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }
  const competitorName = typeof body.competitorName === 'string' ? body.competitorName : ''
  if (!competitorName.trim()) return badRequest('competitorName is required.')
  try {
    const row = await captureCompetitorResearch(ctx.store, ctx.authCtx.orgId, ctx.authCtx.repId, {
      profileId: typeof body.profileId === 'string' ? body.profileId : null,
      competitorName,
      profileUrl: typeof body.profileUrl === 'string' ? body.profileUrl : null,
      positioning: typeof body.positioning === 'string' ? body.positioning : null,
      services: Array.isArray(body.services) ? body.services : [],
      publicPricing: Array.isArray(body.publicPricing) ? body.publicPricing : [],
      portfolioObservations: typeof body.portfolioObservations === 'string' ? body.portfolioObservations : null,
      catalogObservations: typeof body.catalogObservations === 'string' ? body.catalogObservations : null,
      evidence: typeof body.evidence === 'string' ? body.evidence : null,
      researchDate: typeof body.researchDate === 'string' ? body.researchDate : undefined,
    })
    return NextResponse.json({ ok: true, research: await listCompetitorResearch(ctx.store, ctx.authCtx.orgId) })
  } catch (error) {
    return serverError(error)
  }
}
