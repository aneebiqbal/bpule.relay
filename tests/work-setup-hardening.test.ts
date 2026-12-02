/**
 * Hardening regressions for the canonical Work Setup write path.
 *
 * Load-bearing properties:
 *   1. every named seat must belong to the actor's organization (RLS checks the
 *      row's organization_id, not that rep_id is a member of it);
 *   2. a lane replacement is atomic — a failure halfway rolls every share back;
 *   3. a plan from another organization is never writable under this org's id;
 *   4. the lane total may never exceed the lane target;
 *   5. a stale revision aborts instead of overwriting a concurrent edit.
 */
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import { assertSeatsInOrg } from '@/lib/profiles/assignment'
import { replacePlanAllocations } from '@/lib/operations/work-setup-write'
import { createFakeSupabase } from './helpers/fake-supabase'

const ORG = '11111111-1111-1111-1111-111111111111'
const OTHER_ORG = '33333333-3333-3333-3333-333333333333'
const PLAN = '22222222-2222-2222-2222-222222222222'

const PLAN_ROW = {
  id: PLAN,
  organization_id: ORG,
  target_count: 10,
  active: true,
  updated_at: '2026-01-01T00:00:00.000Z',
}

describe('assertSeatsInOrg', () => {
  it('accepts a rep that belongs to the organization', async () => {
    const { client } = createFakeSupabase({
      reps: [{ id: 'r1', organization_id: ORG }],
    })
    const result = await assertSeatsInOrg(client as unknown as DbClient, ORG, ['r1'])
    expect(result.ok).toBe(true)
  })

  it('rejects a rep from another organization', async () => {
    const { client } = createFakeSupabase({
      reps: [{ id: 'r1', organization_id: ORG }],
    })
    const result = await assertSeatsInOrg(client as unknown as DbClient, ORG, ['r1', 'r-foreign'])
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/not in this organization/i)
  })

  it('accepts an empty seat list', async () => {
    const { client } = createFakeSupabase()
    const result = await assertSeatsInOrg(client as unknown as DbClient, ORG, [])
    expect(result.ok).toBe(true)
  })
})

describe('replacePlanAllocations', () => {
  it('updates an existing share and inserts a new one', async () => {
    const { client, tables } = createFakeSupabase({
      daily_target_plans: [PLAN_ROW],
      daily_plan_allocations: [
        { id: 'a1', organization_id: ORG, plan_id: PLAN, rep_id: 'r1', target_count: 2, active: true, created_by: 'admin' },
      ],
    })
    const result = await replacePlanAllocations(client as unknown as DbClient, {
      orgId: ORG,
      planId: PLAN,
      actorRepId: 'admin',
      shares: new Map([
        ['r1', 5],
        ['r2', 3],
      ]),
    })
    expect(result).toEqual({ ok: true, written: 2 })
    const rows = tables.daily_plan_allocations
    expect(rows.find((row) => row.id === 'a1')?.target_count).toBe(5)
    expect(rows.find((row) => row.id === 'a1')?.active).toBe(true)
    const inserted = rows.find((row) => row.rep_id === 'r2')
    expect(inserted?.active).toBe(true)
    expect(inserted?.target_count).toBe(3)
  })

  it('deactivates a share that is no longer wanted, preserving the row', async () => {
    const { client, tables } = createFakeSupabase({
      daily_target_plans: [PLAN_ROW],
      daily_plan_allocations: [
        { id: 'a1', organization_id: ORG, plan_id: PLAN, rep_id: 'r1', target_count: 2, active: true, created_by: 'admin' },
        { id: 'a2', organization_id: ORG, plan_id: PLAN, rep_id: 'r3', target_count: 4, active: true, created_by: 'admin' },
      ],
    })
    const result = await replacePlanAllocations(client as unknown as DbClient, {
      orgId: ORG,
      planId: PLAN,
      actorRepId: 'admin',
      shares: new Map([['r1', 2]]),
    })
    expect(result.ok).toBe(true)
    expect(tables.daily_plan_allocations.find((row) => row.id === 'a1')?.active).toBe(true)
    const removed = tables.daily_plan_allocations.find((row) => row.id === 'a2')
    expect(removed?.active).toBe(false)
    // History is preserved: the row is deactivated, never deleted.
    expect(tables.daily_plan_allocations).toHaveLength(2)
  })

  it('rolls the whole lane back when a write fails halfway', async () => {
    const { client, tables } = createFakeSupabase(
      {
        daily_target_plans: [PLAN_ROW],
        daily_plan_allocations: [
          { id: 'a1', organization_id: ORG, plan_id: PLAN, rep_id: 'r1', target_count: 2, active: true, created_by: 'admin' },
        ],
      },
      { failOn: { table: 'daily_plan_allocations', op: 'insert' } },
    )
    await expect(
      replacePlanAllocations(client as unknown as DbClient, {
        orgId: ORG,
        planId: PLAN,
        actorRepId: 'admin',
        shares: new Map([
          ['r1', 5],
          ['r2', 3],
        ]),
      }),
    ).rejects.toThrow()
    // r1 keeps its original count: the update was rolled back with the insert.
    const surviving = tables.daily_plan_allocations.filter((row) => row.active)
    expect(surviving).toHaveLength(1)
    expect(surviving[0].rep_id).toBe('r1')
    expect(surviving[0].target_count).toBe(2)
  })

  it('rejects a plan that belongs to another organization', async () => {
    const { client } = createFakeSupabase({
      daily_target_plans: [{ ...PLAN_ROW, organization_id: OTHER_ORG }],
    })
    const result = await replacePlanAllocations(client as unknown as DbClient, {
      orgId: ORG,
      planId: PLAN,
      actorRepId: 'admin',
      shares: new Map([['r1', 1]]),
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/not found in this organization/i)
  })

  it('rejects shares whose total exceeds the lane target', async () => {
    const { client } = createFakeSupabase({ daily_target_plans: [PLAN_ROW] })
    const result = await replacePlanAllocations(client as unknown as DbClient, {
      orgId: ORG,
      planId: PLAN,
      actorRepId: 'admin',
      shares: new Map([
        ['r1', 6],
        ['r2', 6],
      ]),
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/above the lane target/i)
  })

  it('aborts on a stale revision instead of overwriting a concurrent edit', async () => {
    const { client } = createFakeSupabase({ daily_target_plans: [PLAN_ROW] })
    const result = await replacePlanAllocations(client as unknown as DbClient, {
      orgId: ORG,
      planId: PLAN,
      actorRepId: 'admin',
      shares: new Map([['r1', 1]]),
      expectedRevision: '1999-01-01T00:00:00.000Z',
    })
    expect(result).toMatchObject({ ok: false, code: 'CONFLICT' })
  })

  it('accepts the current revision', async () => {
    const { client } = createFakeSupabase({ daily_target_plans: [PLAN_ROW] })
    const result = await replacePlanAllocations(client as unknown as DbClient, {
      orgId: ORG,
      planId: PLAN,
      actorRepId: 'admin',
      shares: new Map([['r1', 1]]),
      expectedRevision: PLAN_ROW.updated_at,
    })
    expect(result.ok).toBe(true)
  })

  it('fails closed on a provider without transactions', async () => {
    const { client } = createFakeSupabase({ daily_target_plans: [PLAN_ROW] })
    const sequential = { from: client.from.bind(client), provider: 'supabase' as const }
    const result = await replacePlanAllocations(sequential as unknown as DbClient, {
      orgId: ORG,
      planId: PLAN,
      actorRepId: 'admin',
      shares: new Map([['r1', 1]]),
    })
    expect(result).toMatchObject({ ok: false, code: 'TRANSACTION_UNSUPPORTED' })
  })
})
