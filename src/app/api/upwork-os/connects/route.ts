import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { recordConnects, loadConnectsLedger, summarizeApplications } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** POST /api/upwork-os/connects — record confirmed Connects expenditure. */
export async function POST(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()

  let body: { applicationId?: string; profileId?: string; repId?: string; connects?: number; boost?: number; source?: string }
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }
  const connects = typeof body.connects === 'number' && Number.isFinite(body.connects) ? Math.round(body.connects) : null
  if (connects == null || connects < 0 || connects > 10_000) return badRequest('Connects must be between 0 and 10,000.')
  const boost = typeof body.boost === 'number' && Number.isFinite(body.boost) ? Math.round(body.boost) : 0
  if (boost < 0 || boost > 10_000) return badRequest('Boost Connects must be between 0 and 10,000.')

  try {
    await recordConnects(ctx.store, ctx.authCtx.orgId, {
      applicationId: body.applicationId ?? null,
      profileId: body.profileId ?? null,
      repId: body.repId ?? ctx.authCtx.repId,
      connects,
      boost,
      source: body.source === 'manual' ? 'manual' : 'confirmed',
    })
    const ledger = await loadConnectsLedger(ctx.store, ctx.authCtx.orgId)
    const applications = await ctx.store.listUpworkApplications({ repIds: [], includeArchived: true })
    return NextResponse.json({ ok: true, summary: summarizeApplications(applications, ledger) })
  } catch (error) {
    return serverError(error)
  }
}
