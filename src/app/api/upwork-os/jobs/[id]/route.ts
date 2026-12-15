import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, loadOrgUpworkSenders } from '@/lib/upwork-os/api-context'
import { loadJobDetail } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** GET /api/upwork-os/jobs/[id] — the full Revenue OS bundle for one job. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { id } = await params
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
  }
  try {
    const senders = await loadOrgUpworkSenders(ctx.store, ctx.authCtx)
    const bundle = await loadJobDetail(ctx.store, ctx.authCtx, id, senders)
    if (!bundle) return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
    return NextResponse.json(bundle)
  } catch (error) {
    return serverError(error)
  }
}
