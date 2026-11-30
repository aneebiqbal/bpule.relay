/**
 * Draft collaboration — LIVE against a disposable PostgreSQL.
 *
 * Schema-level proof of the journey J3 migration: real CHECK constraints,
 * real organization RLS on `content_draft_review_events`, real attribution
 * survival across a connection refresh, and the conditional-update primitive
 * the AssignmentStore uses to reject stale-version approvals.
 *
 * Requires `.env.test` (RELAY_TEST_DATABASE=1 + SERVICE_DATABASE_URL). Without
 * the opt-in marker it skips, so the unit suite can never touch a developer's
 * default DATABASE_URL (which may point at production).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, dbClientFor, serviceDbClient } from '@/lib/db/client'
import { productionViolations } from '@/lib/db/test-isolation'
import { SupabaseStore } from '@/lib/store/supabase-store'
import type { Organization, Rep } from '@/lib/domain/types'

const ORG_A = '11111111-1111-1111-1111-111111111111'
const ORG_B = '99999999-9999-9999-9999-999999999999'
const AUTH_A = '12345678-1234-1234-1234-1234567890ab'
const AUTH_B = '88888888-8888-8888-8888-888888888888'
const REP_A = '22222222-2222-2222-2222-222222222222'
const REP_B = '77777777-7777-7777-7777-777777777777'

const liveDb = process.env.RELAY_TEST_DATABASE === '1' && Boolean(process.env.SERVICE_DATABASE_URL)
const describeLive = liveDb ? describe : describe.skip

function organization(row: Record<string, unknown>, fallbackName: string): Organization {
  return {
    id: row.id as string,
    name: (row.name as string) ?? fallbackName,
    plan: (row.plan as Organization['plan']) ?? 'active',
    billingCustomerId: (row.billing_customer_id as string) ?? null,
    timezone: (row.timezone as string) ?? 'UTC',
    workingDays: (row.working_days as number[]) ?? [1, 2, 3, 4, 5],
    holidays: (row.holidays as Organization['holidays']) ?? [],
    createdAt: (row.created_at as string) ?? new Date().toISOString(),
    settings: (row.settings as Record<string, unknown>) ?? {},
  }
}

describeLive('Draft collaboration schema (live Postgres)', () => {
  let storeA: SupabaseStore
  let storeB: SupabaseStore
  const personaIds: string[] = []
  const draftIds: string[] = []
  const eventIds: string[] = []

  beforeAll(async () => {
    // Fail closed: the opt-in marker must not be satisfiable by a production URL.
    expect(productionViolations()).toEqual([])

    const svc = serviceDbClient()
    const { data: table } = await svc.raw<{ name: string | null }[]>(
      "select to_regclass('public.content_draft_review_events') as name",
    )
    const { data: columns } = await svc.raw<{ column_name: string }[]>(
      `select column_name from information_schema.columns
       where table_name = 'content_drafts'
         and column_name in ('reviewer_id','review_status','review_note','submitted_for_review_at','reviewed_at')`,
    )
    if (!table || table.length === 0 || !columns || columns.length !== 5) {
      throw new Error(
        'live fixture: apply supabase/migrations/20261129070000_draft_collaboration.sql before running this suite',
      )
    }

    const orgRows = await svc
      .from('organizations')
      .select('id, name, plan, billing_customer_id, timezone, working_days, holidays, created_at, settings')
      .in('id', [ORG_A, ORG_B])
    if (orgRows.error) throw new Error(`live fixture: organizations read failed: ${orgRows.error.message}`)
    const orgARow = (orgRows.data ?? []).find((row) => row.id === ORG_A)
    const orgBRow = (orgRows.data ?? []).find((row) => row.id === ORG_B)
    if (!orgARow || !orgBRow) throw new Error('live fixture: organizations A/B are missing')

    // Org A identity must exist; the query builder's upsert cannot express ON
    // CONFLICT, so the fixture is idempotent via raw SQL.
    await svc.raw(
      `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       values ($1, $2, $3, true, now(), now()) on conflict (id) do nothing`,
      [AUTH_A, 'Org A live', 'org-a-collab@example.com'],
    )
    const { error: repError } = await svc.raw(
      `insert into reps (id, name, role, organization_id, auth_user_id)
       values ($1, $2, 'admin', $3, $4)
       on conflict (id) do update set auth_user_id = excluded.auth_user_id`,
      [REP_A, 'Org A collab', ORG_A, AUTH_A],
    )
    if (repError) throw new Error(`live fixture: org A rep upsert failed: ${repError.message}`)

    const repA: Rep = { id: REP_A, name: 'Org A collab', role: 'admin', organizationId: ORG_A, createdAt: new Date().toISOString(), timezone: 'UTC' }
    const repB: Rep = { id: REP_B, name: 'Org B collab', role: 'admin', organizationId: ORG_B, createdAt: new Date().toISOString(), timezone: 'UTC' }

    storeA = new SupabaseStore(repA, dbClientFor(AUTH_A), organization(orgARow, 'Org A'), null, true)
    storeB = new SupabaseStore(repB, dbClientFor(AUTH_B), organization(orgBRow, 'Org B'), null, true)

    for (const [name, store] of [
      ['Collab A', storeA],
      ['Collab B', storeB],
    ] as const) {
      const persona = await store.createContentPersona({ repId: store === storeA ? REP_A : REP_B, displayName: name, platforms: ['linkedin'] })
      personaIds.push(persona.id)
      const draft = await store.createContentDraft({
        personaId: persona.id,
        sourceKind: 'idea',
        sourceMaterial: 'collab live source',
        platform: 'linkedin',
        caption: `collab caption ${name}`,
      })
      draftIds.push(draft.id)
    }
  })

  afterAll(async () => {
    const svc = serviceDbClient()
    if (eventIds.length > 0) {
      await svc.from('content_draft_review_events').delete().in('id', eventIds)
    }
    if (draftIds.length > 0) {
      await svc.from('content_drafts').delete().in('id', draftIds)
    }
    if (personaIds.length > 0) {
      await svc.from('content_personas').delete().in('id', personaIds)
    }
    await closeDbPool()
  })

  it('rejects an unknown review_status through the CHECK constraint', async () => {
    const svc = serviceDbClient()
    const { error } = await svc.raw(
      "update content_drafts set review_status = 'bogus' where id = $1",
      [draftIds[1]],
    )
    expect(error?.message).toMatch(/check constraint/i)
  })

  it('denies cross-organization writes and reads on the events table', async () => {
    const orgB = dbClientFor(AUTH_B)
    const draftA = draftIds[0]

    // An org-B identity cannot insert an event for an org-A draft.
    const { error } = await orgB.from('content_draft_review_events').insert({
      organization_id: ORG_A,
      draft_id: draftA,
      actor_id: REP_B,
      action: 'submit',
    })
    expect(error).not.toBeNull()

    // Nor can it read org A's events.
    const { data } = await orgB
      .from('content_draft_review_events')
      .select('id')
      .eq('organization_id', ORG_A)
    expect(data ?? []).toEqual([])

    // The org-A draft itself stays invisible to org B.
    expect(await storeB.getContentDraft(draftA)).toBeNull()
  })

  it('rejects a stale-version approval but accepts the matching version', async () => {
    const svc = serviceDbClient()
    const draftId = draftIds[1]

    const { data: submitted } = await svc.raw<{ updated_at: string }[]>(
      `update content_drafts
       set review_status = 'in_review', submitted_for_review_at = now()
       where id = $1 returning updated_at`,
      [draftId],
    )
    const submittedAt = submitted?.[0]?.updated_at
    expect(submittedAt).toBeTruthy()

    // Simulate a newer autosave landing between submission and approval.
    const { data: bumped } = await svc.raw<{ updated_at: string }[]>(
      `update content_drafts
       set updated_at = now() + interval '1 second'
       where id = $1 returning updated_at`,
      [draftId],
    )
    const current = bumped?.[0]?.updated_at
    expect(current).toBeTruthy()

    const stale = await svc.raw<{ id: string }[]>(
      `update content_drafts
       set review_status = 'approved', reviewed_at = now()
       where id = $1 and review_status = 'in_review' and updated_at = $2
       returning id`,
      [draftId, submittedAt],
    )
    expect(stale.error).toBeNull()
    expect(stale.data ?? []).toEqual([])

    const fresh = await svc.raw<{ id: string }[]>(
      `update content_drafts
       set review_status = 'approved', reviewed_at = now()
       where id = $1 and review_status = 'in_review' and updated_at = $2
       returning id`,
      [draftId, current],
    )
    expect(fresh.error).toBeNull()
    expect(fresh.data).toHaveLength(1)
  })

  it('preserves event attribution across a simulated connection refresh', async () => {
    const orgB = dbClientFor(AUTH_B)
    const inserted = await orgB
      .from('content_draft_review_events')
      .insert({
        organization_id: ORG_B,
        draft_id: draftIds[1],
        actor_id: REP_B,
        action: 'submit',
      })
      .select('id')
      .single()
    expect(inserted.error).toBeNull()
    const eventId = inserted.data?.id as string
    expect(eventId).toBeTruthy()
    eventIds.push(eventId)

    // A new pool means a new session: nothing may rewrite actor_id.
    await closeDbPool()
    const svc = serviceDbClient()
    const { data, error } = await svc.raw<{ actor_id: string; organization_id: string; action: string }[]>(
      'select actor_id, organization_id, action from content_draft_review_events where id = $1',
      [eventId],
    )
    expect(error).toBeNull()
    expect(data?.[0]).toEqual({
      actor_id: REP_B,
      organization_id: ORG_B,
      action: 'submit',
    })
  })
})
