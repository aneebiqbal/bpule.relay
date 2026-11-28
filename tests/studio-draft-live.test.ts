/**
 * Studio draft persistence — LIVE against a disposable PostgreSQL.
 *
 * This is the real integration proof for the Studio autosave/revision work:
 * real RLS policies, real `timestamptz` precision, real unique constraints.
 * The unit suite covers the demo store contract; this covers the schema.
 *
 * Requires `.env.test` pointing at a throwaway database (never production).
 * Refuses to run without it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, dbClientFor, serviceDbClient } from '@/lib/db/client'
import { SupabaseStore } from '@/lib/store/supabase-store'
import { DraftConflictError } from '@/lib/content/draft-workspace'
import type { Organization, Rep } from '@/lib/domain/types'

const ORG_B = '99999999-9999-9999-9999-999999999999'
const REP_B = '77777777-7777-7777-7777-777777777777'
const AUTH_B = '88888888-8888-8888-8888-888888888888'
const ORG_A = '11111111-1111-1111-1111-111111111111'
const AUTH_A = '12345678-1234-1234-1234-1234567890ab'

const liveDb = Boolean(process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL)
const describeLive = liveDb ? describe : describe.skip

describeLive('Studio draft persistence (live Postgres)', () => {
  let org: Organization
  let rep: Rep
  let store: SupabaseStore
  const createdPersonaIds: string[] = []
  const createdDraftIds: string[] = []

  beforeAll(async () => {
    const svc = serviceDbClient()
    const { data: orgRow } = await svc
      .from('organizations')
      .select('id, name, plan, billing_customer_id, timezone, working_days, holidays, created_at, settings')
      .eq('id', ORG_B)
      .maybeSingle()
    if (!orgRow) throw new Error(`live fixture: organization ${ORG_B} is missing`)
    org = {
      id: orgRow.id as string,
      name: orgRow.name as string,
      plan: orgRow.plan as Organization['plan'],
      billingCustomerId: (orgRow.billing_customer_id as string) ?? null,
      timezone: (orgRow.timezone as string) ?? 'UTC',
      workingDays: (orgRow.working_days as number[]) ?? [1, 2, 3, 4, 5],
      holidays: (orgRow.holidays as Organization['holidays']) ?? [],
      createdAt: orgRow.created_at as string,
      settings: (orgRow.settings as Record<string, unknown>) ?? {},
    }
    rep = {
      id: REP_B,
      name: 'Test Org B Rep',
      role: 'admin',
      organizationId: ORG_B,
      createdAt: new Date().toISOString(),
      timezone: 'UTC',
    }
    store = new SupabaseStore(rep, dbClientFor(AUTH_B), org, null, true)
  })

  afterAll(async () => {
    // Clean up only what this suite created, in child-first order.
    const svc = serviceDbClient()
    if (createdDraftIds.length > 0) {
      await svc.from('content_draft_revisions').delete().in('draft_id', createdDraftIds)
      await svc.from('content_drafts').delete().in('id', createdDraftIds)
    }
    if (createdPersonaIds.length > 0) {
      await svc.from('content_personas').delete().in('id', createdPersonaIds)
    }
    await closeDbPool()
  })

  it('autosave stamps updated_at and snapshots the generated starting state', async () => {
    const persona = await store.createContentPersona({ repId: REP_B, displayName: 'Live QA', platforms: ['linkedin'] })
    createdPersonaIds.push(persona.id)

    const draft = await store.createContentDraft({
      personaId: persona.id,
      sourceKind: 'idea',
      sourceMaterial: 'live source',
      platform: 'linkedin',
      caption: 'generated caption',
    })
    createdDraftIds.push(draft.id)

    const afterCreate = await store.listContentDraftRevisions(draft.id)
    expect(afterCreate.map((r) => r.caption)).toEqual(['generated caption'])

    const firstStamp = Date.parse(draft.updatedAt as string)
    await new Promise((r) => setTimeout(r, 5))
    const saved = await store.updateContentDraft({ draftId: draft.id, caption: 'edited caption' })

    expect(saved.caption).toBe('edited caption')
    expect(Date.parse(saved.updatedAt as string)).toBeGreaterThan(firstStamp)

    const revisions = await store.listContentDraftRevisions(draft.id)
    expect(revisions.map((r) => r.caption)).toEqual(['edited caption', 'generated caption'])
  })

  it('restores an earlier saved caption through the real revision table', async () => {
    const persona = await store.createContentPersona({ repId: REP_B, displayName: 'Live QA restore', platforms: ['linkedin'] })
    createdPersonaIds.push(persona.id)
    const draft = await store.createContentDraft({
      personaId: persona.id,
      sourceKind: 'idea',
      sourceMaterial: 'live source',
      platform: 'linkedin',
      caption: 'original',
    })
    createdDraftIds.push(draft.id)
    await store.updateContentDraft({ draftId: draft.id, caption: 'rewritten' })

    const revisions = await store.listContentDraftRevisions(draft.id)
    const original = revisions.find((r) => r.caption === 'original')
    expect(original).toBeTruthy()

    const restored = await store.restoreContentDraftRevision(original!.id)
    expect(restored.caption).toBe('original')
    expect((await store.getContentDraft(draft.id))?.caption).toBe('original')
  })

  it('rejects a stale writer instead of overwriting a newer save', async () => {
    const persona = await store.createContentPersona({ repId: REP_B, displayName: 'Live QA conflict', platforms: ['linkedin'] })
    createdPersonaIds.push(persona.id)
    const draft = await store.createContentDraft({
      personaId: persona.id,
      sourceKind: 'idea',
      sourceMaterial: 'live source',
      platform: 'linkedin',
      caption: 'original',
    })
    createdDraftIds.push(draft.id)

    const staleStamp = draft.updatedAt as string
    await new Promise((r) => setTimeout(r, 5))
    await store.updateContentDraft({ draftId: draft.id, caption: 'newer session' })

    await expect(
      store.updateContentDraft({ draftId: draft.id, caption: 'stale session', expectedUpdatedAt: staleStamp }),
    ).rejects.toBeInstanceOf(DraftConflictError)

    expect((await store.getContentDraft(draft.id))?.caption).toBe('newer session')
  })

  it('persists a generated image on the draft row', async () => {
    const persona = await store.createContentPersona({ repId: REP_B, displayName: 'Live QA image', platforms: ['linkedin'] })
    createdPersonaIds.push(persona.id)
    const draft = await store.createContentDraft({
      personaId: persona.id,
      sourceKind: 'idea',
      sourceMaterial: 'live source',
      platform: 'linkedin',
      caption: 'caption',
    })
    createdDraftIds.push(draft.id)

    expect(draft.imageUrl).toBeNull()
    await store.updateContentDraft({ draftId: draft.id, imageUrl: 'data:image/png;base64,AAAA' })
    expect((await store.getContentDraft(draft.id))?.imageUrl).toBe('data:image/png;base64,AAAA')
  })

  it('denies a different organization access to a private persona and draft (RLS)', async () => {
    const persona = await store.createContentPersona({ repId: REP_B, displayName: 'Org B private', platforms: ['linkedin'] })
    createdPersonaIds.push(persona.id)
    const draft = await store.createContentDraft({
      personaId: persona.id,
      sourceKind: 'idea',
      sourceMaterial: 'private source',
      platform: 'linkedin',
      caption: 'org B only',
    })
    createdDraftIds.push(draft.id)

    // Materialize an org-A identity directly, then read through RLS as that user.
    // `reps.auth_user_id` is a FK to the Better Auth user table, so the identity
    // must exist there; `neon_auth` is outside the query builder's identifier
    // rules, hence raw SQL.
    const svc = serviceDbClient()
    await svc.raw(
      `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       values ($1, $2, $3, true, now(), now()) on conflict (id) do nothing`,
      [AUTH_A, 'Org A live', 'org-a-live@example.com'],
    )
    const REP_A = '22222222-2222-2222-2222-222222222222'
    // Raw SQL: the query builder's upsert does not emit ON CONFLICT, and this
    // fixture must be idempotent across repeated live runs.
    const { error: repAUpsertError } = await svc.raw(
      `insert into reps (id, name, role, organization_id, auth_user_id)
       values ($1, $2, $3, $4, $5)
       on conflict (id) do update set auth_user_id = excluded.auth_user_id`,
      [REP_A, 'Org A live', 'admin', ORG_A, AUTH_A],
    )
    if (repAUpsertError) throw new Error(`live fixture: org A rep upsert failed: ${repAUpsertError.message}`)
    const { data: repA, error: repAError } = await svc
      .from('reps')
      .select('id, name, role, organization_id, created_at')
      .eq('id', REP_A)
      .single()
    if (repAError) throw new Error(`live fixture: org A rep read failed: ${repAError.message}`)

    const orgAClient = dbClientFor(AUTH_A)
    const orgAStore = new SupabaseStore(
      {
        id: repA!.id as string,
        name: repA!.name as string,
        role: repA!.role as Rep['role'],
        organizationId: repA!.organization_id as string,
        createdAt: repA!.created_at as string,
        timezone: 'UTC',
      },
      orgAClient,
      { ...org, id: ORG_A, name: 'Org A' },
      null,
      true,
    )

    expect(await orgAStore.getContentPersona(persona.id)).toBeNull()
    expect(await orgAStore.getContentDraft(draft.id)).toBeNull()

    // Adversarial: query the tables directly as the other org's admin. The
    // store filters by organization_id, but RLS must hold on its own — the
    // legacy `*_owner` policies granted any admin access to every org.
    const directPersonas = await orgAClient
      .from('content_personas')
      .select('id')
      .eq('id', persona.id)
    expect(directPersonas.error).toBeNull()
    expect(directPersonas.data ?? []).toHaveLength(0)

    const directDrafts = await orgAClient
      .from('content_drafts')
      .select('id')
      .eq('id', draft.id)
    expect(directDrafts.error).toBeNull()
    expect(directDrafts.data ?? []).toHaveLength(0)
  })

  it('keeps revision history append-only and private to the draft owner (RLS)', async () => {
    // Realistic identity: reps.id == auth user id (as production seeds them).
    // A plain rep (not admin) must only touch revisions of their own drafts.
    const OWNER = 'c1111111-1111-4111-8111-111111111111'
    const OTHER = 'c2222222-2222-4222-8222-222222222222'
    const PERSONA_ID = 'c3333333-3333-4333-8333-333333333333'
    const svc = serviceDbClient()
    for (const [id, name] of [[OWNER, 'Owner RL'], [OTHER, 'Other RL']] as const) {
      await svc.raw(
        `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
         values ($1, $2, $3, true, now(), now()) on conflict (id) do nothing`,
        [id, name, `${id}@example.com`],
      )
    }
    const { error: repError } = await svc.raw(
      `insert into reps (id, name, role, organization_id, auth_user_id) values
         ($1, 'Owner RL', 'rep', $3, $1), ($2, 'Other RL', 'rep', $3, $2)
       on conflict (id) do update set auth_user_id = excluded.auth_user_id, role = excluded.role`,
      [OWNER, OTHER, ORG_B],
    )
    if (repError) throw new Error(`live fixture: rep upsert failed: ${repError.message}`)

    const persona = await store.createContentPersona({ repId: OWNER, displayName: 'RL owner persona', platforms: ['linkedin'] })
    createdPersonaIds.push(persona.id)
    const draft = await store.createContentDraft({
      personaId: persona.id,
      sourceKind: 'idea',
      sourceMaterial: 'rls source',
      platform: 'linkedin',
      caption: 'owner draft',
    })
    createdDraftIds.push(draft.id)

    const owner = dbClientFor(OWNER)
    const other = dbClientFor(OTHER)

    const inserted = await owner
      .from('content_draft_revisions')
      .insert({ organization_id: ORG_B, draft_id: draft.id, caption: 'owner revision' })
      .select('id')
      .single()
    expect(inserted.error).toBeNull()
    expect(inserted.data?.id).toBeTruthy()

    const ownView = await owner.from('content_draft_revisions').select('id').eq('draft_id', draft.id)
    expect(ownView.error).toBeNull()
    expect(ownView.data ?? []).toHaveLength(2)

    // A different rep in the same org can neither read nor forge history.
    const otherView = await other.from('content_draft_revisions').select('id').eq('draft_id', draft.id)
    expect(otherView.error).toBeNull()
    expect(otherView.data ?? []).toHaveLength(0)

    const forged = await other
      .from('content_draft_revisions')
      .insert({ organization_id: ORG_B, draft_id: draft.id, caption: 'forged' })
      .select('id')
    expect(forged.error).toBeTruthy()
    expect(forged.data ?? []).toHaveLength(0)

    // Delete is a trusted service operation: no app role holds the grant.
    const ownerDelete = await owner.from('content_draft_revisions').delete().eq('draft_id', draft.id)
    expect(ownerDelete.error).toBeTruthy()
    const otherDelete = await other.from('content_draft_revisions').delete().eq('draft_id', draft.id)
    expect(otherDelete.error).toBeTruthy()

    const serviceDelete = await svc.from('content_draft_revisions').delete().eq('draft_id', draft.id)
    expect(serviceDelete.error).toBeNull()
  })
})
