import { createScoutStore } from '@/lib/store'
import { getCurrentUser } from '@/lib/auth/current'
import { PostWorkspace } from '@/components/post-workspace'
import { redirect } from 'next/navigation'
import { generateVisualConcept } from '@/lib/writing/visual'
import { draftSourceFromIdea } from '@/lib/content/ideas-v3'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

function isToday(iso: string, now: Date): boolean {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return false
  const d = new Date(t)
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
}

/**
 * Open the editor for an idea (or a blank post). This is a GET, so it must be
 * idempotent: refreshing or following the same idea link twice reuses today's
 * matching draft instead of inserting an orphan row every render.
 */
export default async function NewDraftPage({
  searchParams,
}: {
  searchParams: Promise<{ personaId?: string; ideaId?: string }>
}) {
  const params = await searchParams
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const personaId = params.personaId
  if (!personaId) redirect('/content')

  const store = await createScoutStore()
  const persona = await store.getContentPersona(personaId)
  if (!persona) redirect('/content')
  if (persona.repId !== user.rep.id && user.rep.role !== 'admin') redirect('/content')

  let initialCaption = ''
  let initialSourceMaterial = ''
  let ideaFound = !params.ideaId

  if (params.ideaId) {
    const idea = await store.getDailyContentIdeaById(params.ideaId).catch(() => null)
    if (idea) {
      ideaFound = true
      const source = draftSourceFromIdea({ postCaption: idea.postCaption ?? null, angle: idea.angle ?? null, title: idea.title })
      initialCaption = source.caption
      initialSourceMaterial = source.sourceMaterial
    }
  }

  const now = new Date()
  const reusable = ideaFound
    ? (await store.listContentDrafts(persona.id)).find(
        (d) =>
          d.status === 'draft' &&
          d.sourceKind === 'idea' &&
          d.sourceMaterial === initialSourceMaterial &&
          d.caption === initialCaption &&
          isToday(d.createdAt, now),
      )
    : undefined

  const draft = reusable ?? (await store.createContentDraft({
    personaId: persona.id,
    sourceKind: 'idea',
    platform: 'linkedin',
    sourceMaterial: initialSourceMaterial,
    caption: initialCaption,
  }))

  // Canonicalize immediately: without this the editor lives on a URL with no
  // draft id, so a refresh mints a second empty draft instead of reopening the
  // one being written.
  redirect(`/studio/drafts/${draft.id}`)

  const concept = generateVisualConcept({
    postText: draft.caption || initialCaption,
    platform: 'linkedin',
    angle: draft.sourceMaterial,
    topic: draft.sourceMaterial,
    coreDetail: draft.caption.slice(0, 100) || initialCaption,
    tone: 'confident',
  })

  return (
    <PostWorkspace
      draftId={draft.id}
      initialDraft={{
        id: draft.id,
        personaId: draft.personaId,
        caption: draft.caption,
        platform: draft.platform,
        status: draft.status,
        hookScore: draft.hookScore ?? 0,
        selfCheckPassed: draft.selfCheckPassed,
        sourceMaterial: draft.sourceMaterial,
        updatedAt: draft.updatedAt,
        imageUrl: draft.imageUrl,
      }}
      initialVisual={{ idea: concept.visualIdea, imagePrompt: concept.imagePrompt }}
    />
  )
}
