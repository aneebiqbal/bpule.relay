import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError } from '@/lib/upwork-os/api-context'
import { loadAdminMetrics } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** GET /api/upwork-os/admin — organization-wide operational visibility. */
export async function GET() {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  if (!(ctx.authCtx.isAdmin || ctx.authCtx.isOwner)) {
    return NextResponse.json({ error: 'Administrators only.' }, { status: 403 })
  }
  try {
    return NextResponse.json(await loadAdminMetrics(ctx.store, ctx.authCtx.orgId))
  } catch (error) {
    return serverError(error)
  }
}
