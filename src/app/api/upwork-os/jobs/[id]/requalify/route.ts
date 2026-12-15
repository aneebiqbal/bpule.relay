import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { requalifyJob, activeOverride } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/**
 * POST /api/upwork-os/jobs/[id]/requalify
 *
 * A stale job is never deleted. A deliberate, authorized requalification puts it
 * back in the rapid queue for a bounded window, with the reason preserved.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { id } = await params

  let body: { reason?: string; hours?: number }
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (!reason) return badRequest('A requalification needs a reason.')
  const hours = typeof body.hours === 'number' && body.hours > 0 && body.hours <= 168 ? Math.round(body.hours) : 24

  try {
    const job = await ctx.store.getUpworkJob(id)
    if (!job || job.organizationId !== ctx.authCtx.orgId) {
      return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
    }
    await requalifyJob(ctx.store, ctx.authCtx.orgId, id, ctx.authCtx.repId, reason, hours)
    return NextResponse.json({ ok: true, overrideUntil: await activeOverride(ctx.store, id) })
  } catch (error) {
    return serverError(error)
  }
}
