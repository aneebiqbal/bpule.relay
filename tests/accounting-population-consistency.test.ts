/**
 * ACCT-D6 / ACCT-D7 — headline figures use ONE population.
 *
 * A shared lane with no explicit allocation has `personal = 0` but still
 * accrues completions. Rep Today added those completions to "Completed today"
 * while adding nothing to "Target today" (">100%", "12/0"), and the Admin
 * headline mixed lane totals with per-seat targets.
 *
 * Rule: a lane contributes to a rep's headline only when that rep holds a
 * personal expectation on it.
 */
import { describe, expect, it } from 'vitest'
import { createFakeSupabase } from './helpers/fake-supabase'
import { SupabaseStore } from '@/lib/store/supabase-store'
import type { Rep, Organization } from '@/lib/domain/types'

const ORG_ID = 'org-test'
const REP_ID = 'rep-1'
const OTHER_REP_ID = 'rep-2'
const IDENTITY = 'ri-1'

const REP: Rep = {
  id: REP_ID,
  name: 'Rep',
  role: 'rep',
  organizationId: ORG_ID,
  createdAt: '2026-01-01T00:00:00.000Z',
  timezone: 'UTC',
}

const ORG: Organization = {
  id: ORG_ID,
  name: 'Org',
  plan: 'active',
  billingCustomerId: null,
  timezone: 'UTC',
  workingDays: [1, 2, 3, 4, 5],
  holidays: [],
  createdAt: '2026-01-01T00:00:00.000Z',
}

function seed(options: { allocatedToRep: boolean }) {
  return {
    revenue_identities: [
      {
        id: IDENTITY,
        organization_id: ORG_ID,
        profile_id: 'p-1',
        status: 'active',
        slug: 'linkedin-dm',
        identity_name: 'LinkedIn DM',
        channel: 'linkedin',
      },
    ],
    identity_assignments: [
      { organization_id: ORG_ID, revenue_identity_id: IDENTITY, rep_id: REP_ID },
      { organization_id: ORG_ID, revenue_identity_id: IDENTITY, rep_id: OTHER_REP_ID },
    ],
    profile_coverage: [
      { organization_id: ORG_ID, profile_id: 'p-1', rep_id: REP_ID, role: 'PRIMARY', priority: 1, active: true },
      { organization_id: ORG_ID, profile_id: 'p-1', rep_id: OTHER_REP_ID, role: 'OPERATOR', priority: 2, active: true },
    ],
    daily_target_plans: [
      {
        id: 'plan-1',
        organization_id: ORG_ID,
        revenue_identity_id: IDENTITY,
        activity_type: 'dm',
        target_count: 20,
        active: true,
      },
    ],
    daily_plan_allocations: options.allocatedToRep
      ? [{ id: 'alloc-1', organization_id: ORG_ID, plan_id: 'plan-1', rep_id: REP_ID, target_count: 4, active: true }]
      : [],
    // Five completions landed on the shared lane, none personally allocated.
    daily_accountability: [
      {
        organization_id: ORG_ID,
        rep_id: REP_ID,
        revenue_identity_id: IDENTITY,
        activity_type: 'dm',
        target_date: new Date().toISOString().slice(0, 10),
        completed_count: 5,
        target_count: 20,
      },
    ],
  }
}

describe('headline population consistency (ACCT-D6/D7)', () => {
  it('a shared lane with no personal allocation does not inflate the headline', async () => {
    const fake = createFakeSupabase(seed({ allocatedToRep: false }))
    const store = new SupabaseStore(REP, fake.client as never, ORG)
    const summary = await store.getMyTodayAccountability()

    expect(summary.totalTarget).toBe(0)
    expect(summary.totalCompleted).toBe(0)
  })

  it('a lane with a personal allocation contributes its completions', async () => {
    const fake = createFakeSupabase(seed({ allocatedToRep: true }))
    const store = new SupabaseStore(REP, fake.client as never, ORG)
    const summary = await store.getMyTodayAccountability()

    expect(summary.totalTarget).toBe(4)
    expect(summary.totalCompleted).toBe(5)
    expect(summary.overallStatus).toBe('completed')
  })

  it('the five actions remain actual credited work — only the target progress excludes them', async () => {
    const fake = createFakeSupabase(seed({ allocatedToRep: false }))
    const store = new SupabaseStore(REP, fake.client as never, ORG)
    const summary = await store.getMyTodayAccountability()

    // Actual execution: the ledger row is untouched.
    const ledger = fake.tables.daily_accountability.find((row) => row.rep_id === REP_ID)
    expect(ledger?.completed_count).toBe(5)

    // Progress toward a personal target: nothing, because no target was assigned.
    expect(summary.totalTarget).toBe(0)
    expect(summary.totalCompleted).toBe(0)
    // No artificial shortfall / "behind" status.
    expect(summary.overallStatus).not.toBe('at_risk')
    expect(summary.overallStatus).not.toBe('off_track')
  })
})
