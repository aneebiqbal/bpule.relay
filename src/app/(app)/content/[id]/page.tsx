import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth/current'
import { createScoutStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * `/content/[id]` historically meant a persona. Draft ids are also linked here,
 * so resolve a draft to its editor before falling back to the persona dashboard
 * — a draft deep link must land on the saved content, not a redirect that
 * discards it.
 */
export default async function ContentIdPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const store = await createScoutStore()

  const draft = await store.getContentDraft(id).catch(() => null)
  if (draft) {
    const draftPersona = await store.getContentPersona(draft.personaId).catch(() => null)
    if (draftPersona && (draftPersona.repId === user.rep.id || user.rep.role === 'admin')) {
      redirect(`/studio/drafts/${draft.id}`)
    }
    redirect('/content')
  }

  const persona = await store.getContentPersona(id).catch(() => null)
  if (!persona) redirect('/content')
  if (persona.repId !== user.rep.id && user.rep.role !== 'admin') redirect('/content')

  redirect(`/content?persona=${id}`)
}
