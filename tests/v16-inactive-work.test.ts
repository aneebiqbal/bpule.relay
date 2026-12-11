/**
 * Inactive reps receive no newly generated work.
 *
 *   * `prepareCarryover` must not open a next-day `rep_day` row for a
 *     deactivated rep (carryover is a new row, not a historical one);
 *   * the accountability projection must not count a deactivated seat or
 *     allocation as an expectation, while their completed work stays in the
 *     historical `daily_accountability` rows and in the organization total.
 */
import { describe, expect, it } from 'vitest'
import { normalizePolicy } from '@/lib/org-clock'
import { prepareCarryover } from '@/lib/scheduler/run'
import { getOrganizationDailySummary } from '@/lib/execution/accountability'
import { createFakeSupabase } from './helpers/fake-supabase'
import type { DbClient } from '@/lib/db/types'

const ORG = '11111111-1111-1111-1111-111111111111'
const DATE = '2026-10-30' // Friday; next operating day is Monday 2026-11-02
const NEXT = '2026-11-02'
const POLICY = normalizePolicy({ organizationId: ORG, timezone: 'Asia/Karachi' })

function closedDay(repId: string, id: string) {
  return {
    id,
    organization_id: ORG,
    rep_id: repId,
    business_date: DATE,
    state: 'CLOSED',
    check_in_at: '2026-10-30T09:00:00.000Z',
    closed_at: '2026-10-30T18:00:00.000Z',
    commitment_progress: 0,
    required_remaining: 2,
    exception_state: 'NONE',
    shortfall: { commitments: [{ activityType: 'dm', remaining: 2 }] },
  }
}

describe('prepareCarryover skips inactive reps', () => {
  it('opens the next day only for an active rep', async () => {
    const fake = createFakeSupabase({
      reps: [
        { id: 'rep-a', organization_id: ORG, name: 'A', active: true },
        { id: 'rep-b', organization_id: ORG, name: 'B', active: false },
      ],
      rep_day: [closedDay('rep-a', 'd-a'), closedDay('rep-b', 'd-b')],
    })

    const result = await prepareCarryover(fake.client as unknown as DbClient, POLICY, ORG, DATE)

    expect(result.prepared).toBe(1)
    expect(result.nextDate).toBe(NEXT)
    const rows = fake.tables.rep_day ?? []
    const carried = rows.filter((row) => row.business_date === NEXT)
    expect(carried).toHaveLength(1)
    expect(carried[0].rep_id).toBe('rep-a')
    expect(carried[0].state).toBe('NOT_STARTED')
    expect(carried[0].carryover).toMatchObject({ from: DATE, requiredRemaining: 2 })
  })

  it('writes nothing when every rep is inactive', async () => {
    const fake = createFakeSupabase({
      reps: [{ id: 'rep-b', organization_id: ORG, name: 'B', active: false }],
      rep_day: [closedDay('rep-b', 'd-b')],
    })

    const result = await prepareCarryover(fake.client as unknown as DbClient, POLICY, ORG, DATE)

    expect(result.prepared).toBe(0)
    expect((fake.tables.rep_day ?? []).some((row) => row.business_date === NEXT)).toBe(false)
  })
})

const IDENTITY = 'id-account'
const PROFILE = 'profile-1'
const PRIMARY = 'rep-primary'
const INACTIVE = 'rep-inactive'
const TODAY = '2026-12-25'

function seedAccountability() {
  return createFakeSupabase({
    revenue_identities: [
      { id: IDENTITY, organization_id: ORG, profile_id: PROFILE, identity_name: 'Acct', channel: 'linkedin', status: 'active' },
    ],
    reps: [
      { id: PRIMARY, organization_id: ORG, name: 'Primary', active: true },
      { id: INACTIVE, organization_id: ORG, name: 'Inactive', active: false },
    ],
    profile_coverage: [
      { id: 'pc-1', organization_id: ORG, profile_id: PROFILE, rep_id: PRIMARY, role: 'PRIMARY', priority: 1, active: true },
      { id: 'pc-2', organization_id: ORG, profile_id: PROFILE, rep_id: INACTIVE, role: 'OPERATOR', priority: 2, active: true },
    ],
    daily_target_plans: [
      { id: 'plan-dm', organization_id: ORG, revenue_identity_id: IDENTITY, activity_type: 'dm', target_count: 30, targetable: true, active: true, effective_from: '2026-01-01', effective_until: null },
    ],
    daily_plan_allocations: [
      { id: 'a1', organization_id: ORG, plan_id: 'plan-dm', rep_id: INACTIVE, target_count: 8, active: true },
    ],
    daily_accountability: [
      { id: 'da-1', organization_id: ORG, target_date: TODAY, revenue_identity_id: IDENTITY, activity_type: 'dm', rep_id: PRIMARY, completed_count: 10 },
      { id: 'da-2', organization_id: ORG, target_date: TODAY, revenue_identity_id: IDENTITY, activity_type: 'dm', rep_id: INACTIVE, completed_count: 5 },
    ],
  })
}

describe('accountability with an inactive seat', () => {
  it('does not count an inactive allocation as an expectation', async () => {
    const fake = seedAccountability()
    const summary = await getOrganizationDailySummary(fake.client as unknown as DbClient, {
      orgId: ORG,
      businessDate: TODAY,
    })

    expect(summary.tracked).toBe(30)
    // The inactive operator's 8-unit allocation is not a requirement; the
    // remaining active primary owns the solo lane.
    expect(summary.assigned).toBe(30)
    expect(summary.unseatedAllocationUnits).toBe(0)
  })

  it('leaves historical completed work and daily_accountability untouched', async () => {
    const fake = seedAccountability()
    const before = JSON.stringify(fake.tables.daily_accountability)

    const summary = await getOrganizationDailySummary(fake.client as unknown as DbClient, {
      orgId: ORG,
      businessDate: TODAY,
    })

    // Organization completion still includes the inactive rep's historical work.
    expect(summary.completed).toBe(15)
    expect(JSON.stringify(fake.tables.daily_accountability)).toBe(before)
    expect(fake.tables.daily_accountability).toHaveLength(2)
  })
})
