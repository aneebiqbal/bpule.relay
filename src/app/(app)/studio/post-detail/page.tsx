import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth/current'
import { createScoutStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * Legacy deep link: `/studio/post-detail?ideaId=…` was the pre-consolidation
 * post editor. Preserve it by resolving the idea's persona and landing on the
 * canonical editor with the idea preloaded, instead of dropping the id on the
 * floor and sending the rep to a generic dashboard.
 */
export default async function StudioPostDetailRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const sp = await searchParams
  const ideaId = (Array.isArray(sp.ideaId) ? sp.ideaId[0] : sp.ideaId)?.trim()
  if (!ideaId) redirect('/content')

  const store = await createScoutStore()
  const idea = await store.getDailyContentIdeaById(ideaId).catch(() => null)
  if (!idea) redirect('/content')

  const persona = await store.getContentPersona(idea.personaId).catch(() => null)
  if (!persona || (persona.repId !== user.rep.id && user.rep.role !== 'admin')) redirect('/content')

  redirect(`/studio/drafts/new?personaId=${persona.id}&ideaId=${idea.id}`)
}
