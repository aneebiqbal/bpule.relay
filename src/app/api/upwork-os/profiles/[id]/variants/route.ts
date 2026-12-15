import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { saveVariant } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** POST /api/upwork-os/profiles/[id]/variants — save a reviewable profile variant. */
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
    const variant = await saveVariant(ctx.store, ctx.authCtx.orgId, {
      profileId: id,
      dossierVersion: typeof body.dossierVersion === 'number' ? body.dossierVersion : null,
      title: body.title.trim(),
      overview: typeof body.overview === 'string' ? body.overview : undefined,
      skills: Array.isArray(body.skills) ? (body.skills as unknown[]).filter((s): s is string => typeof s === 'string') : undefined,
      rate: typeof body.rate === 'number' ? body.rate : null,
      positioning: typeof body.positioning === 'string' ? body.positioning : null,
      proposalStyle: typeof body.proposalStyle === 'string' ? body.proposalStyle : null,
      effectiveFrom: typeof body.effectiveFrom === 'string' ? body.effectiveFrom : null,
    })
    return NextResponse.json({ ok: true, variant })
  } catch (error) {
    return serverError(error)
  }
}
