import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { saveDossier } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** POST /api/upwork-os/profiles/[id]/dossier — save a versioned dossier. */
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
  if (typeof body.title !== 'string' || !body.title.trim()) return badRequest('A title is required.')

  try {
    const saved = await saveDossier(ctx.store, ctx.authCtx.orgId, {
      profileId: id,
      title: body.title.trim(),
      overview: typeof body.overview === 'string' ? body.overview : '',
      skills: Array.isArray(body.skills) ? (body.skills as unknown[]).filter((s): s is string => typeof s === 'string') : [],
      employment: Array.isArray(body.employment) ? body.employment : [],
      portfolio: Array.isArray(body.portfolio) ? body.portfolio : [],
      positioning: typeof body.positioning === 'object' && body.positioning ? body.positioning as Record<string, unknown> : {},
      communication: typeof body.communication === 'object' && body.communication ? body.communication as Record<string, unknown> : {},
      sources: Array.isArray(body.sources) ? body.sources : [],
      missing: Array.isArray(body.missing) ? (body.missing as unknown[]).filter((s): s is string => typeof s === 'string') : [],
      reviewStatus: typeof body.reviewStatus === 'string' ? body.reviewStatus : 'draft',
    })
    return NextResponse.json({ ok: true, dossier: saved })
  } catch (error) {
    return serverError(error)
  }
}
