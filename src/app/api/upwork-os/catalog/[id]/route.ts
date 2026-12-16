import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { decideCatalogProject, markCatalogApplied, listCatalogProjects } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** POST /api/upwork-os/catalog/[id] — review state or record the external apply date. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { id } = await params
  let body: { action?: string; status?: string } = {}
  try {
    body = await request.json()
  } catch {
    body = {}
  }
  try {
    if (body.action === 'apply') {
      await markCatalogApplied(ctx.store, ctx.authCtx.orgId, id)
    } else if (body.action === 'status' && (body.status === 'draft' || body.status === 'in_review' || body.status === 'approved')) {
      await decideCatalogProject(ctx.store, ctx.authCtx.orgId, id, body.status)
    } else {
      return badRequest('Unknown action.')
    }
    return NextResponse.json({ ok: true, projects: await listCatalogProjects(ctx.store, ctx.authCtx.orgId) })
  } catch (error) {
    return serverError(error)
  }
}
