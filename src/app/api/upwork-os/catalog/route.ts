import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { listCatalogProjects, saveCatalogProject } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** GET /api/upwork-os/catalog?profileId= — saved catalog drafts. */
export async function GET(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const profileId = new URL(request.url).searchParams.get('profileId')
  try {
    return NextResponse.json({ projects: await listCatalogProjects(ctx.store, ctx.authCtx.orgId, profileId ?? undefined) })
  } catch (error) {
    return serverError(error)
  }
}

/** POST /api/upwork-os/catalog — save a new version of a catalog draft. */
export async function POST(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }
  const profileId = typeof body.profileId === 'string' ? body.profileId : ''
  const sourceKey = typeof body.sourceKey === 'string' ? body.sourceKey : ''
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const description = typeof body.description === 'string' ? body.description.trim() : ''
  if (!profileId || !sourceKey || !title || !description) {
    return badRequest('profileId, sourceKey, title and description are required.')
  }
  try {
    await saveCatalogProject(ctx.store, ctx.authCtx.orgId, {
      profileId,
      sourceKey,
      title,
      description,
      category: typeof body.category === 'string' ? body.category : null,
      skills: Array.isArray(body.skills) ? body.skills : [],
      tags: Array.isArray(body.tags) ? body.tags : [],
      packages: Array.isArray(body.packages) ? body.packages : [],
      clientRequirements: Array.isArray(body.clientRequirements) ? body.clientRequirements : [],
      faqs: Array.isArray(body.faqs) ? body.faqs : [],
      evidence: Array.isArray(body.evidence) ? body.evidence : [],
      coverBrief: typeof body.coverBrief === 'string' ? body.coverBrief : null,
      missing: Array.isArray(body.missing) ? body.missing : [],
    })
    return NextResponse.json({ ok: true, projects: await listCatalogProjects(ctx.store, ctx.authCtx.orgId, profileId) })
  } catch (error) {
    return serverError(error)
  }
}
