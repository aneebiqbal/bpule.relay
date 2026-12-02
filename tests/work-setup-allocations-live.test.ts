/**
 * REAL PostgreSQL regressions for `replacePlanAllocations`.
 *
 * The deterministic suite proves the branch logic against an in-memory fake.
 * This file proves the properties that only a real database can: one physical
 * transaction with real ROLLBACK on a partial write, cross-organization
 * isolation, the lane-target sum rule, compare-and-set on a stale revision, and
 * the `dpa_active_uniq` partial unique index that prevents a duplicate seat.
 *
 * Requires the disposable live database (RELAY_TEST_DATABASE=1). Never run
 * against production — the isolation guard in the config refuses.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, serviceDbClient } from '@/lib/db/client'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'
import { replacePlanAllocations } from '@/lib/operations/work-setup-write'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const ORG = 'abababab-0000-4000-8000-000000000001'
const ORG_B = 'abababab-0000-4000-8000-000000000002'
const PROFILE = 'abababab-0000-4000-8000-000000000010'
const IDENTITY = 'abababab-0000-4000-8000-000000000011'
const PLAN = 'abababab-0000-4000-8000-000000000020'
const PLAN_B = 'abababab-0000-4000-8000-000000000021'
const REPS = [
  'abababab-0000-4000-8000-000000000031',
  'abababab-0000-4000-8000-000000000032',
  'abababab-0000-4000-8000-000000000033',
  'abababab-0000-4000-8000-000000000034',
]

describeLive('replacePlanAllocations (live Postgres)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    const db = serviceDbClient()
    await db.raw(
      `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
       values ($1, 'alloc-live', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
       on conflict (id) do nothing`,
      [ORG],
    )
    await db.raw(
      `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
       values ($1, 'alloc-live-b', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
       on conflict (id) do nothing`,
      [ORG_B],
    )
    for (const [index, repId] of REPS.entries()) {
      await db.raw(
        `insert into reps (id, organization_id, name, role, timezone)
         values ($1, $2, $3, 'rep', 'UTC')
         on conflict (id) do nothing`,
        [repId, ORG, `Alloc Rep ${index + 1}`],
      )
    }
    await db.raw(
      `insert into profiles (id, organization_id, rep_id, platform, label, display_name, full_name, readiness)
       values ($1, $2, $3, 'linkedin', 'Alloc Profile', 'Alloc Profile', 'Alloc Profile', 'ready')
       on conflict (id) do nothing`,
      [PROFILE, ORG, REPS[0]],
    )
    await db.raw(
      `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
       values ($1, $2, 'alloc-live', 'Alloc Live', 'linkedin', $3, 'active')
       on conflict (id) do nothing`,
      [IDENTITY, ORG, PROFILE],
    )
    await db.raw(
      `insert into daily_target_plans
         (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, created_by)
       values ($1, $2, $3, 'dm', 10, true, true, $4)
       on conflict (id) do update set target_count = excluded.target_count, active = true`,
      [PLAN, ORG, IDENTITY, REPS[0]],
    )
    await db.raw(
      `insert into daily_target_plans
         (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, created_by)
       values ($1, $2, $3, 'dm', 10, true, true, $2)
       on conflict (id) do nothing`,
      [PLAN_B, ORG_B, IDENTITY, ORG_B],
    )
  })

  afterAll(async () => {
    const db = serviceDbClient()
    await db.raw('drop trigger if exists relay_test_fail_trg on daily_plan_allocations')
    await db.raw('drop function if exists relay_test_fail()')
    await db.raw('delete from daily_plan_allocations where plan_id in (?, ?)', [PLAN, PLAN_B]).catch(() => {})
    await db.raw('delete from daily_target_plans where id in (?, ?)', [PLAN, PLAN_B]).catch(() => {})
    await closeDbPool()
  })

  it('updates in place, inserts new, and deactivates removed — preserving every row', async () => {
    const db = serviceDbClient()
    const first = await replacePlanAllocations(db, {
      orgId: ORG,
      planId: PLAN,
      actorRepId: REPS[0],
      shares: new Map([
        [REPS[0], 2],
        [REPS[1], 3],
      ]),
    })
    expect(first).toEqual({ ok: true, written: 2 })

    const second = await replacePlanAllocations(db, {
      orgId: ORG,
      planId: PLAN,
      actorRepId: REPS[0],
      shares: new Map([
        [REPS[0], 5],
        [REPS[2], 4],
      ]),
    })
    expect(second).toEqual({ ok: true, written: 2 })

    const rows = await db.raw<{ rep_id: string; target_count: number; active: boolean }>(
      'select rep_id, target_count, active from daily_plan_allocations where plan_id = ? order by rep_id',
      [PLAN],
    )
    const byRep = new Map((rows.data ?? []).map((row) => [row.rep_id, row]))
    expect(byRep.get(REPS[0])?.target_count).toBe(5)
    expect(byRep.get(REPS[0])?.active).toBe(true)
    expect(byRep.get(REPS[2])?.target_count).toBe(4)
    expect(byRep.get(REPS[2])?.active).toBe(true)
    // Removed share is deactivated, never deleted: credited history stays.
    expect(byRep.get(REPS[1])?.active).toBe(false)
    expect(byRep.get(REPS[1])).toBeDefined()
  })

  it('rolls the whole lane back when one write fails', async () => {
    const db = serviceDbClient()
    // Reset the lane to a known state.
    await db.raw('delete from daily_plan_allocations where plan_id = ?', [PLAN])
    await replacePlanAllocations(db, {
      orgId: ORG,
      planId: PLAN,
      actorRepId: REPS[0],
      shares: new Map([[REPS[0], 2]]),
    })

    const fn = await db.raw(
      `create or replace function relay_test_fail() returns trigger as $$ begin raise exception 'injected failure'; end $$ language plpgsql`,
    )
    expect(fn.error).toBeNull()
    // DDL cannot bind parameters (Postgres prepares it with no parameter types),
    // so the constant test id is inlined as a quoted literal.
    const trg = await db.raw(
      `create trigger relay_test_fail_trg before insert on daily_plan_allocations
       for each row when (new.rep_id = '${REPS[3]}') execute function relay_test_fail()`,
    )
    expect(trg.error).toBeNull()

    await expect(
      replacePlanAllocations(db, {
        orgId: ORG,
        planId: PLAN,
        actorRepId: REPS[0],
        shares: new Map([
          [REPS[0], 9],
          [REPS[3], 1],
        ]),
      }),
    ).rejects.toThrow()

    const rows = await db.raw<{ rep_id: string; target_count: number; active: boolean }>(
      'select rep_id, target_count, active from daily_plan_allocations where plan_id = ?',
      [PLAN],
    )
    const byRep = new Map((rows.data ?? []).map((row) => [row.rep_id, row]))
    // The successful update rolled back with the failed insert.
    expect(byRep.get(REPS[0])?.target_count).toBe(2)
    expect(byRep.get(REPS[3])).toBeUndefined()
  })

  it('rejects a plan that belongs to another organization', async () => {
    const result = await replacePlanAllocations(serviceDbClient(), {
      orgId: ORG,
      planId: PLAN_B,
      actorRepId: REPS[0],
      shares: new Map([[REPS[0], 1]]),
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/not found in this organization/i)
  })

  it('rejects shares whose total exceeds the lane target', async () => {
    const result = await replacePlanAllocations(serviceDbClient(), {
      orgId: ORG,
      planId: PLAN,
      actorRepId: REPS[0],
      shares: new Map([
        [REPS[0], 6],
        [REPS[1], 6],
      ]),
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/above the lane target/i)
  })

  it('aborts on a stale revision instead of overwriting a concurrent edit', async () => {
    const result = await replacePlanAllocations(serviceDbClient(), {
      orgId: ORG,
      planId: PLAN,
      actorRepId: REPS[0],
      shares: new Map([[REPS[0], 1]]),
      expectedRevision: '1999-01-01T00:00:00.000Z',
    })
    expect(result).toMatchObject({ ok: false, code: 'CONFLICT' })
  })

  it('prevents a duplicate active seat at the database level', async () => {
    const db = serviceDbClient()
    await db.raw('delete from daily_plan_allocations where plan_id = ?', [PLAN])
    const existing = await db.raw(
      `insert into daily_plan_allocations (organization_id, plan_id, rep_id, target_count, active, created_by)
       values (?, ?, ?, 1, true, ?) returning id`,
      [ORG, PLAN, REPS[0], REPS[0]],
    )
    expect(existing.error).toBeNull()
    const duplicate = await db.raw(
      `insert into daily_plan_allocations (organization_id, plan_id, rep_id, target_count, active, created_by)
       values (?, ?, ?, 1, true, ?)`,
      [ORG, PLAN, REPS[0], REPS[0]],
    )
    expect(duplicate.error).not.toBeNull()
  })
})
