/**
 * ACCT-D5 — one send must credit the lane it happened on.
 *
 * `markContacted` used to credit EVERY executable lane that had an active plan
 * of that activity type, so a rep working N identities got N credits for one
 * DM. The lead's own revenue identity is the lane the work belonged to.
 */
import { describe, expect, it } from 'vitest'
import { createFakeSupabase } from './helpers/fake-supabase'
import { SupabaseStore } from '@/lib/store/supabase-store'
import type { Rep, Organization } from '@/lib/domain/types'

const ORG_ID = 'org-test'
const REP_ID = 'rep-1'
const IDENTITY_A = 'ri-a'
const IDENTITY_B = 'ri-b'
const LEAD_ID = 'lead-1'

function makeRep(): Rep {
  return { id: REP_ID, name: 'Test Rep', role: 'rep', organizationId: ORG_ID, createdAt: '2026-01-01T00:00:00.000Z', timezone: 'UTC' }
}

function makeOrg(): Organization {
  return { id: ORG_ID, name: 'Test Org', plan: 'active', billingCustomerId: null, timezone: 'UTC', workingDays: [1, 2, 3, 4, 5], holidays: [], createdAt: '2026-01-01T00:00:00.000Z' }
}

function seed() {
  return {
    revenue_identities: [
      { id: IDENTITY_A, organization_id: ORG_ID, profile_id: 'p-a', status: 'active' },
      { id: IDENTITY_B, organization_id: ORG_ID, profile_id: 'p-b', status: 'active' },
    ],
    identity_assignments: [
      { organization_id: ORG_ID, revenue_identity_id: IDENTITY_A, rep_id: REP_ID },
      { organization_id: ORG_ID, revenue_identity_id: IDENTITY_B, rep_id: REP_ID },
    ],
    profile_coverage: [
      { organization_id: ORG_ID, profile_id: 'p-a', rep_id: REP_ID, role: 'PRIMARY', priority: 1, active: true },
      { organization_id: ORG_ID, profile_id: 'p-b', rep_id: REP_ID, role: 'PRIMARY', priority: 2, active: true },
    ],
    daily_target_plans: [
      { id: 'dtp-a', organization_id: ORG_ID, revenue_identity_id: IDENTITY_A, activity_type: 'dm', target_count: 10, active: true },
      { id: 'dtp-b', organization_id: ORG_ID, revenue_identity_id: IDENTITY_B, activity_type: 'dm', target_count: 10, active: true },
    ],
    leads: [
      {
        id: LEAD_ID,
        organization_id: ORG_ID,
        owner_rep_id: REP_ID,
        revenue_identity_id: IDENTITY_A,
        sender_profile_id: 'p-a',
        status: 'contacted',
        verdict: 'send',
        locked_until: null,
        company: 'Acme',
        contact_name: 'Ali',
      },
    ],
  }
}

describe('markContacted lane credit (ACCT-D5)', () => {
  it('credits only the lane the lead belongs to', async () => {
    const fake = createFakeSupabase(seed())
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg())

    await store.markContacted(LEAD_ID, 'Hello there', 'dm')

    const activityCalls = fake.rpcCalls.filter((call) => call.fn === 'record_activity_event')
    expect(activityCalls).toHaveLength(1)
    expect(activityCalls[0]?.args).toMatchObject({ p_rep_id: REP_ID, p_identity_id: IDENTITY_A, p_activity_type: 'dm' })
  })

  it('still credits a lane when the lead carries no identity', async () => {
    const tables = seed()
    ;(tables.leads as Array<Record<string, unknown>>)[0]!.revenue_identity_id = null
    const fake = createFakeSupabase(tables)
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg())

    await store.markContacted(LEAD_ID, 'Hello there', 'dm')

    const activityCalls = fake.rpcCalls.filter((call) => call.fn === 'record_activity_event')
    expect(activityCalls).toHaveLength(2)
  })
})
