import { createScoutStore } from '@/lib/store'
import { getCurrentUser } from '@/lib/auth/current'
import { PostWorkspace } from '@/components/post-workspace'
import { redirect } from 'next/navigation'
import { generateVisualConcept } from '@/lib/writing/visual'

import type { Metadata } from 'next'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Draft - Relay',
  robots: { index: false, follow: false },
}

export default async function DraftWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const store = await createScoutStore()
  const draft = await store.getContentDraft(id)

  if (!draft) redirect('/content')

  const persona = await store.getContentPersona(draft.personaId)
  if (!persona) redirect('/content')

  // Outcome recording targets the posted history row. The post route stores the
  // caption's first line as `opening_line`, so that is the only honest join key.
  // Only the persona owner or an admin may tag outcomes (the route enforces the
  // same rule), so do not offer the control to a reviewer.
  const canRecordOutcome = persona.repId === user.rep.id || user.rep.role === 'admin'
  let outcomeHistoryId: string | null = null
  if (draft.status === 'posted' && canRecordOutcome) {
    const history = await store.listContentHistory(draft.personaId, 50).catch(() => [])
    const openingLine = draft.caption.split('\n')[0]?.trim().slice(0, 220)
    outcomeHistoryId =
      (openingLine ? history.find((entry) => entry.openingLine.trim() === openingLine)?.id : null) ?? null
  }

  const hasCaption = draft.caption.trim().length > 0
  const concept = hasCaption
    ? generateVisualConcept({
        postText: draft.caption,
        platform: draft.platform as 'linkedin' | 'x',
        angle: draft.sourceMaterial,
        topic: draft.sourceMaterial,
        coreDetail: draft.caption.slice(0, 100),
        tone: 'confident',
      })
    : null

  return (
    <PostWorkspace
      viewerRepId={user.rep.id}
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
      initialVisual={concept ? { idea: concept.visualIdea, imagePrompt: concept.imagePrompt } : null}
      outcomeHistoryId={outcomeHistoryId}
    />
  )
}
