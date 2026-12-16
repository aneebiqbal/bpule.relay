import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { listConnectsExceptions, recordConnectsException } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** GET /api/upwork-os/connects/exceptions — authorized budget exceptions. */
export async function GET() {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  try {
    return NextResponse.json({ exceptions: await listConnectsExceptions(ctx.store, ctx.authCtx.orgId) })
  } catch (error) {
    return serverError(error)
  }
}

/** POST /api/upwork-os/connects/exceptions — admin/owner only. */
export async function POST(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  if (!(ctx.authCtx.isAdmin || ctx.authCtx.isOwner)) {
    return NextResponse.json({ error: 'Administrators only.' }, { status: 403 })
  }
  let body: { profileId?: string; repId?: string; reason?: string; amount?: number; expiresAt?: string }
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (!reason) return badRequest('An exception needs a reason.')
  try {
    await recordConnectsException(ctx.store, ctx.authCtx.orgId, {
      profileId: typeof body.profileId === 'string' ? body.profileId : null,
      repId: typeof body.repId === 'string' ? body.repId : null,
      reason,
      amount: typeof body.amount === 'number' && Number.isFinite(body.amount) ? Math.round(body.amount) : null,
      approvedBy: ctx.authCtx.repId,
      expiresAt: typeof body.expiresAt === 'string' ? body.expiresAt : null,
    })
    return NextResponse.json({ ok: true, exceptions: await listConnectsExceptions(ctx.store, ctx.authCtx.orgId) })
  } catch (error) {
    return serverError(error)
  }
}
