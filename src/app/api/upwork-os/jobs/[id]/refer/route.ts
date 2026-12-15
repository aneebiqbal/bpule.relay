import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { referJob, listReferrals } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** POST /api/upwork-os/jobs/[id]/refer — route a job to a better-suited profile. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { id } = await params

  let body: { toProfileId?: string; toRepId?: string; reason?: string; priority?: string; reviewDeadline?: string }
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (!reason) return badRequest('A referral needs a reason.')

  try {
    const job = await ctx.store.getUpworkJob(id)
    if (!job || job.organizationId !== ctx.authCtx.orgId) {
      return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
    }
    await referJob(ctx.store, ctx.authCtx.orgId, {
      jobId: id,
      fromRepId: ctx.authCtx.repId,
      toProfileId: body.toProfileId ?? null,
      toRepId: body.toRepId ?? null,
      reason,
      priority: body.priority ?? 'normal',
      reviewDeadline: body.reviewDeadline ?? null,
    })
    const referrals = await listReferrals(ctx.store, ctx.authCtx.orgId, id)
    return NextResponse.json({ ok: true, referrals })
  } catch (error) {
    return serverError(error)
  }
}

/** GET /api/upwork-os/jobs/[id]/refer — referral history for a job. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { id } = await params
  try {
    return NextResponse.json({ referrals: await listReferrals(ctx.store, ctx.authCtx.orgId, id) })
  } catch (error) {
    return serverError(error)
  }
}
