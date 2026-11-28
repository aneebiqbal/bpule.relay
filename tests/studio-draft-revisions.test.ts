/**
 * Studio draft persistence contract — exercised against the demo store
 * implementation (the same code path `pnpm dev` runs without a database).
 *
 * The real Postgres path is covered separately by the live suite; these tests
 * pin the store contract: autosave timestamps, revision snapshots, conflict
 * protection, and image persistence.
 */
import { describe, it, expect } from 'vitest'
import { buildMockStore } from '@/lib/store/mock-store'
import { DraftConflictError } from '@/lib/content/draft-workspace'
import type { Rep } from '@/lib/domain/types'
import type { ScoutStore } from '@/lib/store/types'

const rep: Rep = {
  id: 'rep-hassan',
  name: 'Hassan (demo)',
  role: 'admin',
  organizationId: 'org-demo',
  createdAt: new Date().toISOString(),
  timezone: 'UTC',
}

function makeStore(): ScoutStore {
  return buildMockStore({ rep, mode: 'demo' })
}

async function makePersona(store: ScoutStore): Promise<string> {
  const persona = await store.createContentPersona({
    repId: rep.id,
    displayName: 'QA Persona',
    platforms: ['linkedin'],
  })
  return persona.id
}

async function makeDraft(store: ScoutStore, personaId: string, caption: string) {
  return store.createContentDraft({
    personaId,
    sourceKind: 'idea',
    sourceMaterial: 'source',
    platform: 'linkedin',
    caption,
  })
}

describe('Studio draft autosave persistence', () => {
  it('stamps updatedAt on create and again on every caption save', async () => {
    const store = makeStore()
    const personaId = await makePersona(store)
    const draft = await makeDraft(store, personaId, 'first')

    expect(draft.updatedAt).toBeTruthy()
    const firstStamp = Date.parse(draft.updatedAt as string)
    await new Promise((r) => setTimeout(r, 5))

    const saved = await store.updateContentDraft({ draftId: draft.id, caption: 'second' })
    expect(saved.caption).toBe('second')
    expect(Date.parse(saved.updatedAt as string)).toBeGreaterThan(firstStamp)
  })

  it('snapshots each distinct saved caption, and does not duplicate unchanged saves', async () => {
    const store = makeStore()
    const personaId = await makePersona(store)
    const draft = await makeDraft(store, personaId, 'v1')

    await store.updateContentDraft({ draftId: draft.id, caption: 'v2' })
    await store.updateContentDraft({ draftId: draft.id, caption: 'v2' })
    await store.updateContentDraft({ draftId: draft.id, caption: 'v3' })

    const revisions = await store.listContentDraftRevisions(draft.id)
    // Create snapshots v1; v2 and v3 follow, and the repeated v2 is deduped.
    expect(revisions.map((r) => r.caption)).toEqual(['v3', 'v2', 'v1'])
  })

  it('restores an earlier saved caption', async () => {
    const store = makeStore()
    const personaId = await makePersona(store)
    const draft = await makeDraft(store, personaId, 'v1')
    await store.updateContentDraft({ draftId: draft.id, caption: 'v2' })
    await store.updateContentDraft({ draftId: draft.id, caption: 'v3' })

    const revisions = await store.listContentDraftRevisions(draft.id)
    const target = revisions.find((r) => r.caption === 'v2')
    expect(target).toBeTruthy()
    // The generated starting state is recoverable too, not just later edits.
    expect(revisions.some((r) => r.caption === 'v1')).toBe(true)

    const restored = await store.restoreContentDraftRevision(target!.id)
    expect(restored.caption).toBe('v2')
    expect((await store.getContentDraft(draft.id))?.caption).toBe('v2')
  })

  it('refuses a stale writer instead of silently overwriting a newer save', async () => {
    const store = makeStore()
    const personaId = await makePersona(store)
    const draft = await makeDraft(store, personaId, 'original')

    const staleStamp = draft.updatedAt as string
    // updated_at has millisecond precision in the demo store; a real Postgres
    // write lands on a later microsecond. Wait so the stamp genuinely moves.
    await new Promise((r) => setTimeout(r, 3))
    const newer = await store.updateContentDraft({ draftId: draft.id, caption: 'newer session' })

    await expect(
      store.updateContentDraft({ draftId: draft.id, caption: 'stale session', expectedUpdatedAt: staleStamp }),
    ).rejects.toBeInstanceOf(DraftConflictError)

    // The newer write is untouched.
    expect((await store.getContentDraft(draft.id))?.caption).toBe('newer session')
    expect(newer.caption).toBe('newer session')
  })

  it('persists a generated image on the draft and returns it on read', async () => {
    const store = makeStore()
    const personaId = await makePersona(store)
    const draft = await makeDraft(store, personaId, 'caption')

    expect(draft.imageUrl).toBeNull()
    await store.updateContentDraft({ draftId: draft.id, imageUrl: 'data:image/png;base64,AAAA' })

    const reloaded = await store.getContentDraft(draft.id)
    expect(reloaded?.imageUrl).toBe('data:image/png;base64,AAAA')

    await store.updateContentDraft({ draftId: draft.id, imageUrl: null })
    expect((await store.getContentDraft(draft.id))?.imageUrl).toBeNull()
  })
})
