import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError } from '@/lib/upwork-os/api-context'
import { getDossier, listVariants, loadDemand } from '@/lib/upwork-os/service'
import { assembleDossier } from '@/lib/upwork-os/dossier'
import { suggestProfileTitles } from '@/lib/upwork-os/market'

export const dynamic = 'force-dynamic'

/** GET /api/upwork-os/profiles/[id] — dossier, variants, suggestions, market. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { id } = await params

  try {
    const profiles = await ctx.store.listProfilesByIds([id])
    const profile = profiles[0]
    if (!profile || profile.organizationId !== ctx.authCtx.orgId) {
      return NextResponse.json({ error: 'Profile not found.' }, { status: 404 })
    }
    const [evidence, dossier, variants, demand] = await Promise.all([
      ctx.store.getProfileEvidence(id).catch(() => ({ proofCards: [], proofItems: [] })),
      getDossier(ctx.store, id),
      listVariants(ctx.store, id),
      loadDemand(ctx.store, ctx.authCtx.orgId, 30),
    ])
    const draft = assembleDossier({
      profile,
      proofCards: evidence.proofCards ?? [],
      proofItems: evidence.proofItems ?? [],
      knowledge: null,
      prior: dossier
        ? { version: dossier.version, title: dossier.title, overview: dossier.overview, skills: dossier.skills, employment: dossier.employment, portfolio: dossier.portfolio, positioning: dossier.positioning, communication: dossier.communication, missing: dossier.missing }
        : null,
    })
    const sender = {
      id: profile.id,
      name: profile.displayName ?? profile.fullName ?? profile.label ?? 'Profile',
      role: profile.currentRole ?? profile.headline ?? dossier?.title ?? null,
      platform: profile.platform,
      // Title suggestions are channel-agnostic; eligibility is resolved elsewhere.
      channels: [],
      skills: [...(profile.primarySkills ?? []), ...(profile.secondarySkills ?? []), ...(profile.technologies ?? [])],
      industries: profile.industries ?? [],
      proof: (evidence.proofCards ?? []).map((card) => ({ text: card.safeClaim, tags: card.tags ?? [], strong: card.strength === 'strong', verified: card.verified })),
      holders: [],
      accessibleToRep: true,
      knowledgeReady: Boolean((profile.primarySkills ?? []).length || (evidence.proofCards ?? []).length),
    }
    const suggestions = suggestProfileTitles(sender, demand)

    return NextResponse.json({ profile, dossier: draft, savedDossier: dossier, variants, suggestions, market: demand.top })
  } catch (error) {
    return serverError(error)
  }
}
