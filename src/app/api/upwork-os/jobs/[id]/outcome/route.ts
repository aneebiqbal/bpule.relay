import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { recordOutcome, getOutcome, commercialOutcome } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

const STAGES = new Set(['offer', 'negotiation', 'won', 'lost'])

/** POST /api/upwork-os/jobs/[id]/outcome — record a commercial outcome. */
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
  const stage = typeof body.stage === 'string' ? body.stage : ''
  if (!STAGES.has(stage)) return badRequest('Stage must be offer, negotiation, won or lost.')
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

  try {
    const job = await ctx.store.getUpworkJob(id)
    if (!job || job.organizationId !== ctx.authCtx.orgId) {
      return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
    }
    await recordOutcome(ctx.store, ctx.authCtx.orgId, {
      jobId: id,
      applicationId: typeof body.applicationId === 'string' ? body.applicationId : null,
      stage: stage as 'offer' | 'negotiation' | 'won' | 'lost',
      agreedRate: num(body.agreedRate),
      currency: typeof body.currency === 'string' ? body.currency : 'USD',
      agreedScope: typeof body.agreedScope === 'string' ? body.agreedScope : null,
      milestones: Array.isArray(body.milestones) ? body.milestones : [],
      revenueAgreed: num(body.revenueAgreed),
      revenueInvoiced: num(body.revenueInvoiced),
      revenueCollected: num(body.revenueCollected),
      notes: typeof body.notes === 'string' ? body.notes : null,
    })
    const outcome = await getOutcome(ctx.store, id)
    return NextResponse.json({ ok: true, outcome: commercialOutcome(outcome) })
  } catch (error) {
    return serverError(error)
  }
}

/** GET /api/upwork-os/jobs/[id]/outcome */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { id } = await params
  try {
    return NextResponse.json({ outcome: commercialOutcome(await getOutcome(ctx.store, id)) })
  } catch (error) {
    return serverError(error)
  }
}
