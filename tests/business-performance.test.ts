/**
 * Reports → Business performance composition.
 *
 * Every figure must come from its canonical authority, stay scoped to the
 * requested employees, and never turn a missing value into zero.
 */
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import { createFakeSupabase } from './helpers/fake-supabase'
import { loadBusinessPerformance } from '@/lib/operations/business-performance'

const ORG = 'org-bi'
const REP_A = 'rep-a'
const REP_B = 'rep-b'
const NOW = Date.parse('2026-12-20T12:00:00.000Z')
const WINDOW = { start: '2026-12-19T12:00:00.000Z', end: '2026-12-20T12:00:00.000Z', days: 1 }
const PREV = { start: '2026-12-18T12:00:00.000Z', end: '2026-12-19T12:00:00.000Z' }
const IN = '2026-12-20T11:00:00.000Z'
const PREV_IN = '2026-12-19T11:00:00.000Z'

function asClient(fake: ReturnType<typeof createFakeSupabase>): DbClient {
  return fake.client as unknown as DbClient
}

function contract(overrides: Record<string, unknown>) {
  return {
    organization_id: ORG,
    lead_id: 'lead-x',
    owner_rep_id: REP_A,
    acquisition_source: 'linkedin',
    status: 'won',
    budget_earned: 1000,
    invoiced_amount: null,
    collected_amount: null,
    recorded_at: IN,
    created_at: IN,
    ...overrides,
  }
}

function application(overrides: Record<string, unknown>) {
  return {
    id: 'app-x',
    organization_id: ORG,
    rep_id: REP_A,
    person_profile_id: null,
    status: 'submitted',
    submitted_at: IN,
    first_reply_at: null,
    interview_at: null,
    won_at: null,
    connects_spent: 2,
    boost_connects: 0,
    ...overrides,
  }
}

describe('BUSINESS_PERFORMANCE_REVENUE', () => {
  it('aggregates contracts by channel and separates agreed / invoiced / collected', async () => {
    const fake = createFakeSupabase({
      client_contracts: [
        contract({ lead_id: 'l1', acquisition_source: 'linkedin', budget_earned: 5000, invoiced_amount: 3000, collected_amount: 2000 }),
        contract({ lead_id: 'l2', acquisition_source: 'upwork', budget_earned: 3000, collected_amount: 3000 }),
        contract({ lead_id: 'l3', acquisition_source: 'email', budget_earned: 1000 }),
        // Outside the window: excluded.
        contract({ lead_id: 'l4', acquisition_source: 'linkedin', budget_earned: 9999, recorded_at: PREV_IN, created_at: PREV_IN }),
      ],
      organizations: [{ id: ORG, settings: { revenueGoalAmount: 10000, revenueGoalCurrency: 'USD' } }],
      reps: [{ id: REP_A, organization_id: ORG, name: 'Aneep' }],
    })
    const result = await loadBusinessPerformance(asClient(fake), { orgId: ORG, repIds: null }, WINDOW)

    expect(result.revenue).toMatchObject({ contractValue: 9000, invoicedValue: 3000, collectedValue: 5000, wonCount: 3 })
    expect(result.revenue?.bySource.map((row) => row.source).sort()).toEqual(['email', 'linkedin', 'upwork'])
    expect(result.goal).toEqual({ amount: 10000, currency: 'USD' })
    expect(result.byRep[0]).toMatchObject({ repId: REP_A, repName: 'Aneep', contractValue: 9000 })
  })

  it('applies the coarse source bucket without guessing', async () => {
    const fake = createFakeSupabase({
      client_contracts: [
        contract({ lead_id: 'l1', acquisition_source: 'email', budget_earned: 100 }),
        contract({ lead_id: 'l2', acquisition_source: 'referral', budget_earned: 200 }),
        contract({ lead_id: 'l3', acquisition_source: 'linkedin', budget_earned: 900 }),
      ],
    })
    const other = await loadBusinessPerformance(asClient(fake), { orgId: ORG, repIds: null, source: 'other' }, WINDOW)
    expect(other.revenue?.contractValue).toBe(300)
    const linkedin = await loadBusinessPerformance(asClient(fake), { orgId: ORG, repIds: null, source: 'linkedin' }, WINDOW)
    expect(linkedin.revenue?.contractValue).toBe(900)
  })
})

describe('BUSINESS_PERFORMANCE_FUNNEL', () => {
  it('counts Upwork progression when each event occurs and confirms Connects from the ledger', async () => {
    const fake = createFakeSupabase({
      upwork_applications: [
        application({ id: 'a1', submitted_at: IN, first_reply_at: IN, connects_spent: 2 }),
        application({ id: 'a2', submitted_at: IN, first_reply_at: IN, interview_at: IN, connects_spent: 4 }),
        application({ id: 'a3', submitted_at: IN, won_at: IN }),
        // Previous window: counts only in the previous metric.
        application({ id: 'a4', submitted_at: PREV_IN, connects_spent: 8 }),
      ],
      upwork_os_connects_ledger: [
        { organization_id: ORG, rep_id: REP_A, application_id: 'a1', connects: 2, boost: 1, source: 'confirmed', recorded_at: IN },
        { organization_id: ORG, rep_id: REP_A, application_id: 'a2', connects: 4, boost: 0, source: 'confirmed', recorded_at: IN },
        { organization_id: ORG, rep_id: REP_A, application_id: 'a4', connects: 8, boost: 0, source: 'confirmed', recorded_at: PREV_IN },
      ],
    })
    const result = await loadBusinessPerformance(asClient(fake), { orgId: ORG, repIds: null }, WINDOW)

    expect(result.applications).toMatchObject({ submitted: { count: 3, previous: 1 }, replies: { count: 2 }, interviews: { count: 1 }, won: { count: 1 } })
    expect(result.applications?.connectsConfirmed).toBe(7)
    expect(result.applications?.connectsOnApplications).toBe(8)
  })

  it('labels AI spend by cost coverage', async () => {
    const partial = createFakeSupabase({
      ai_traces: [
        { organization_id: ORG, estimated_cost_usd: 1.5, created_at: IN },
        { organization_id: ORG, estimated_cost_usd: null, created_at: IN },
      ],
    })
    const partialResult = await loadBusinessPerformance(asClient(partial), { orgId: ORG, repIds: null }, WINDOW)
    expect(partialResult.ai).toMatchObject({ cost: 1.5, calls: 2, coverage: 0.5, basis: 'PARTIAL_ESTIMATE' })

    const full = createFakeSupabase({
      ai_traces: [{ organization_id: ORG, estimated_cost_usd: 2, created_at: IN }],
    })
    const fullResult = await loadBusinessPerformance(asClient(full), { orgId: ORG, repIds: null }, WINDOW)
    expect(fullResult.ai.basis).toBe('RECORDED_ESTIMATE')

    const none = createFakeSupabase({})
    const noneResult = await loadBusinessPerformance(asClient(none), { orgId: ORG, repIds: null }, WINDOW)
    expect(noneResult.ai).toMatchObject({ cost: 0, calls: 0, basis: 'MISSING' })
  })
})

describe('BUSINESS_PERFORMANCE_SCOPE', () => {
  it('never widens the requested employee scope', async () => {
    const fake = createFakeSupabase({
      client_contracts: [
        contract({ lead_id: 'l1', owner_rep_id: REP_A, budget_earned: 100 }),
        contract({ lead_id: 'l2', owner_rep_id: REP_B, budget_earned: 5000 }),
      ],
      upwork_applications: [
        application({ id: 'a1', rep_id: REP_A }),
        application({ id: 'a2', rep_id: REP_B }),
      ],
      action_events: [
        { organization_id: ORG, actor_id: REP_A, lead_id: 'l1', action_type: 'MEETING_BOOKED', execution_status: 'sent', occurred_at: IN },
        { organization_id: ORG, actor_id: REP_B, lead_id: 'l2', action_type: 'MEETING_BOOKED', execution_status: 'sent', occurred_at: IN },
      ],
      ai_traces: [
        { organization_id: ORG, rep_id: REP_A, estimated_cost_usd: 1, created_at: IN },
        { organization_id: ORG, rep_id: REP_B, estimated_cost_usd: 99, created_at: IN },
      ],
      reps: [
        { id: REP_A, organization_id: ORG, name: 'Aneep' },
        { id: REP_B, organization_id: ORG, name: 'B' },
      ],
    })
    const result = await loadBusinessPerformance(asClient(fake), { orgId: ORG, repIds: [REP_A] }, WINDOW)

    expect(result.revenue?.contractValue).toBe(100)
    expect(result.applications?.submitted.count).toBe(1)
    expect(result.events.meetingsBooked.count).toBe(1)
    expect(result.ai.cost).toBe(1)
    expect(result.byRep.map((row) => row.repId)).toEqual([REP_A])
  })
})
