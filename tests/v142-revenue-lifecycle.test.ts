/**
 * V14.2 commercial event lifecycle.
 *
 * Covers every lifecycle event, the separation of a completed meeting from a
 * booked one, agreed / invoiced / collected value independence, idempotent
 * duplicate submission, cohort reporting with missing-tracking, and the
 * evidence-only historical dedupe audit.
 *
 * Fixtures are synthetic; no production rows are committed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createFakeSupabase } from './helpers/fake-supabase'
import {
  COMMERCIAL_EVENT_RECORDS,
  commercialEventKey,
  recordCommercialEvent,
  type CommercialLifecycleEvent,
} from '@/lib/sales/commercial-lifecycle'
import { recordOutcomeEvent } from '@/lib/sales/outcome-events'
import { buildCanonicalFunnel, type FunnelEvidence } from '@/lib/sales/funnel'
import { recordOutcome, updateCollected, updateInvoiced } from '@/lib/revenue/service'
import { buildOutcomeDedupePlan } from '@/lib/sales/outcome-dedupe'

const ORG = 'org-1'
const REP = 'rep-1'
const AT = '2026-12-21T10:00:00.000Z'

function leadRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'lead-1',
    organization_id: ORG,
    owner_rep_id: REP,
    status: 'replied',
    company: 'Acme',
    contact_name: 'Jane',
    source: 'linkedin',
    sender_profile_id: null,
    best_profile_id: null,
    ...overrides,
  }
}

function fakeWith(overrides: Record<string, unknown> = {}) {
  return createFakeSupabase({ leads: [leadRow()], ...overrides })
}

// ─── 1. Every event maps to its own action type ──────────────────────────────

const EVENT_CASES: Array<[CommercialLifecycleEvent, string, string | null]> = [
  ['meeting_proposed', 'MEETING_PROPOSED', null],
  ['meeting_scheduled', 'MEETING_BOOKED', 'meeting'],
  ['meeting_rescheduled', 'MEETING_RESCHEDULED', null],
  ['meeting_completed', 'MEETING_COMPLETED', null],
  ['meeting_cancelled', 'MEETING_CANCELLED', null],
  ['meeting_no_show', 'MEETING_NO_SHOW', null],
  ['opportunity_qualified', 'OPPORTUNITY_CREATED', 'qualified_opportunity'],
  ['proposal_prepared', 'PROPOSAL_PREPARED', null],
  ['proposal_sent', 'PROPOSAL_SENT', 'proposal'],
  ['negotiation_started', 'NEGOTIATION_STARTED', null],
  ['deferred', 'OPPORTUNITY_DEFERRED', 'deferred'],
  ['contract_won', 'CLIENT_WON', 'won'],
  ['contract_lost', 'LEAD_LOST', 'lost'],
  ['contract_invoiced', 'CONTRACT_INVOICED', null],
  ['revenue_collected', 'REVENUE_COLLECTED', null],
]

describe('COMMERCIAL_EVENT_VOCABULARY', () => {
  it('defines one action type for every lifecycle event', () => {
    expect(Object.keys(COMMERCIAL_EVENT_RECORDS).sort()).toEqual([...EVENT_CASES.map(([event]) => event)].sort())
  })

  it.each(EVENT_CASES)('%s writes %s with outcome %s', async (event, actionType, outcomeStage) => {
    const fake = fakeWith()
    const recorded = await recordCommercialEvent(fake.client as never, {
      organizationId: ORG,
      leadId: 'lead-1',
      event,
      occurredAt: AT,
      actorType: 'rep',
      actorId: REP,
      evidence: ['"Let\'s do Thursday at 3pm"'],
      source: 'conversation_workspace',
    })

    expect(recorded.actionType).toBe(actionType)
    expect(recorded.outcomeStage).toBe(outcomeStage)
    const events = fake.tables.action_events
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      organization_id: ORG,
      lead_id: 'lead-1',
      action_type: actionType,
      actor_type: 'rep',
      actor_id: REP,
      execution_status: 'sent',
      occurred_at: AT,
      idempotency_key: commercialEventKey('lead-1', event, AT),
    })
    expect((events[0].metadata as Record<string, unknown>).evidence).toEqual(['"Let\'s do Thursday at 3pm"'])

    const outcomes = fake.tables.outcomes
    if (outcomeStage) {
      expect(outcomes).toHaveLength(1)
      expect(outcomes[0]).toMatchObject({ lead_id: 'lead-1', stage: outcomeStage, occurred_at: AT })
    } else {
      expect(outcomes).toHaveLength(0)
    }
  })
})

// ─── 2. A completed meeting is not a booked meeting ─────────────────────────

describe('MEETING_COMPLETION_IS_DISTINCT', () => {
  it('counts a booking and a completion separately, and a completion alone is not a booking', async () => {
    const fake = fakeWith({ leads: [leadRow(), leadRow({ id: 'lead-2' })] })
    const client = fake.client as never

    await recordCommercialEvent(client, { organizationId: ORG, leadId: 'lead-1', event: 'meeting_scheduled', occurredAt: AT, actorId: REP })
    await recordCommercialEvent(client, { organizationId: ORG, leadId: 'lead-1', event: 'meeting_completed', occurredAt: '2026-12-22T10:00:00.000Z', actorId: REP })
    await recordCommercialEvent(client, { organizationId: ORG, leadId: 'lead-2', event: 'meeting_completed', occurredAt: AT, actorId: REP })

    expect(fake.tables.action_events.map((row) => row.action_type).sort()).toEqual([
      'MEETING_BOOKED', 'MEETING_COMPLETED', 'MEETING_COMPLETED',
    ])

    const funnel = buildCanonicalFunnel(funnelFromActionEvents(fake.tables.action_events))
    expect(funnel.meetingsScheduled).toBe(1)
    expect(funnel.meetingsCompleted).toBe(2)
    expect(funnel.meetingsProposed).toBe(0)
    expect(funnel.contractsWon).toBe(0)
  })
})

// ─── 3. Agreed, invoiced and collected are three separate values ────────────

describe('AGREED_INVOICED_COLLECTED', () => {
  it('records each value independently and never derives one from another', async () => {
    const fake = fakeWith({
      leads: [leadRow({ status: 'won' })],
      conversation_states: [{ lead_id: 'lead-1', won_at: AT }],
    })
    const client = fake.client as never
    const auth = { orgId: ORG, repId: REP }

    const agreed = await recordOutcome(client, auth, { leadId: 'lead-1', contractValue: 5000, currency: 'USD' })
    expect(agreed.contractValue).toBe(5000)
    expect(agreed.invoicedAmount).toBeNull()
    expect(agreed.collectedAmount).toBeNull()

    const invoiced = await updateInvoiced(client, auth, { id: agreed.id, amount: 3000, currency: 'USD' })
    expect(invoiced.invoicedAmount).toBe(3000)
    expect(invoiced.invoicedCurrency).toBe('USD')
    expect(invoiced.invoicedBy).toBe(REP)
    expect(invoiced.collectedAmount).toBeNull()

    const collected = await updateCollected(client, auth, { id: agreed.id, amount: 2000, currency: 'USD' })
    expect(collected.contractValue).toBe(5000)
    expect(collected.invoicedAmount).toBe(3000)
    expect(collected.collectedAmount).toBe(2000)

    const funnel = buildCanonicalFunnel({
      messages: [],
      leads: [],
      outcomes: [],
      conversations: [],
      actionEvents: [],
      contracts: [{
        leadId: 'lead-1',
        status: 'collected',
        contractValue: 5000,
        invoicedValue: 3000,
        collectedValue: 2000,
      }],
    })
    expect(funnel.agreedValue).toBe(5000)
    expect(funnel.invoicedValue).toBe(3000)
    expect(funnel.collectedRevenue).toBe(2000)
    expect(funnel.missingTracking).toEqual([])
  })

  it('refuses an invoice on a written-off deal', async () => {
    const fake = fakeWith({
      leads: [leadRow({ status: 'won' })],
      conversation_states: [{ lead_id: 'lead-1', won_at: AT }],
    })
    const client = fake.client as never
    const auth = { orgId: ORG, repId: REP }
    const agreed = await recordOutcome(client, auth, { leadId: 'lead-1', contractValue: 100 })
    const { writeOff } = await import('@/lib/revenue/service')
    await writeOff(client, auth, { id: agreed.id })
    await expect(updateInvoiced(client, auth, { id: agreed.id, amount: 100 })).rejects.toThrow('OUTCOME_WRITTEN_OFF')
  })
})

// ─── 4. Idempotent duplicate submission ──────────────────────────────────────

describe('IDEMPOTENT_DUPLICATE_SUBMISSION', () => {
  it('one action event and one outcome per lead/event/UTC day', async () => {
    const fake = fakeWith()
    const client = fake.client as never
    const input = { organizationId: ORG, leadId: 'lead-1', event: 'meeting_scheduled' as const, actorId: REP }

    await recordCommercialEvent(client, { ...input, occurredAt: '2026-12-21T10:00:00.000Z' })
    await recordCommercialEvent(client, { ...input, occurredAt: '2026-12-21T11:30:00.000Z' })
    await recordCommercialEvent(client, { ...input, occurredAt: '2026-12-21T12:45:00.000Z' })

    expect(fake.tables.action_events).toHaveLength(1)
    expect(fake.tables.outcomes).toHaveLength(1)

    // A later day is a legitimate new event.
    await recordCommercialEvent(client, { ...input, occurredAt: '2026-12-22T10:00:00.000Z' })
    expect(fake.tables.action_events).toHaveLength(2)
    expect(fake.tables.outcomes).toHaveLength(2)
  })

  it('recordOutcomeEvent is a no-op on a repeated key', async () => {
    const fake = createFakeSupabase()
    await recordOutcomeEvent(fake.client as never, { organizationId: ORG, leadId: 'lead-1', stage: 'proposal', occurredAt: AT })
    await recordOutcomeEvent(fake.client as never, { organizationId: ORG, leadId: 'lead-1', stage: 'proposal', occurredAt: '2026-12-21T11:00:00.000Z' })
    expect(fake.tables.outcomes).toHaveLength(1)
  })
})

// ─── 5. Cohort reporting with missing-tracking ──────────────────────────────

describe('COHORT_REPORTING', () => {
  const evidence: FunnelEvidence = {
    leads: [{ id: 'L1' }, { id: 'L2' }, { id: 'L3' }, { id: 'L4' }],
    messages: [
      { leadId: 'L1', direction: 'outbound' },
      { leadId: 'L1', direction: 'inbound' },
    ],
    outcomes: [{ leadId: 'L1', stage: 'meeting' }],
    conversations: [],
    actionEvents: [
      { leadId: 'L1', actionType: 'MEETING_PROPOSED', executionStatus: 'sent' },
      { leadId: 'L1', actionType: 'MEETING_BOOKED', executionStatus: 'sent' },
      { leadId: 'L2', actionType: 'MEETING_RESCHEDULED', executionStatus: 'sent' },
      { leadId: 'L2', actionType: 'MEETING_COMPLETED', executionStatus: 'sent' },
      { leadId: 'L3', actionType: 'MEETING_COMPLETED', executionStatus: 'failed' },
      { leadId: 'L3', actionType: 'MEETING_CANCELLED', executionStatus: 'sent' },
      { leadId: 'L4', actionType: 'MEETING_NO_SHOW', executionStatus: 'sent' },
      { leadId: 'L1', actionType: 'PROPOSAL_PREPARED', executionStatus: 'sent' },
      { leadId: 'L1', actionType: 'PROPOSAL_SENT', executionStatus: 'sent' },
      { leadId: 'L2', actionType: 'NEGOTIATION_STARTED', executionStatus: 'sent' },
      { leadId: 'L2', actionType: 'OPPORTUNITY_DEFERRED', executionStatus: 'sent' },
      { leadId: 'L1', actionType: 'OPPORTUNITY_CREATED', executionStatus: 'sent' },
    ],
    contracts: [
      { leadId: 'L1', status: 'collected', contractValue: 5000, invoicedValue: 3000, collectedValue: 2000 },
    ],
  }

  it('counts every lifecycle stage over one cohort', () => {
    const funnel = buildCanonicalFunnel(evidence)
    expect(funnel.meetingsProposed).toBe(1)
    expect(funnel.meetingsScheduled).toBe(1)
    expect(funnel.meetingsRescheduled).toBe(1)
    expect(funnel.meetingsCompleted).toBe(1) // the failed completion is excluded
    expect(funnel.meetingsCancelled).toBe(1)
    expect(funnel.meetingsNoShow).toBe(1)
    expect(funnel.proposalsPrepared).toBe(1)
    expect(funnel.proposals).toBe(1)
    expect(funnel.negotiations).toBe(1)
    expect(funnel.deferred).toBe(1)
    expect(funnel.qualifiedOpportunities).toBe(1)
    expect(funnel.contractsWon).toBe(1)
    expect(funnel.agreedValue).toBe(5000)
    expect(funnel.invoicedValue).toBe(3000)
    expect(funnel.collectedRevenue).toBe(2000)
    expect(funnel.missingTracking).toEqual([])
    expect(funnel.cohort).toEqual({ leads: 4, contacted: 1, accepted: 0, replied: 1 })
  })

  it('reports a missing invoice authority instead of a fake zero', () => {
    const funnel = buildCanonicalFunnel({ ...evidence, contracts: [{ leadId: 'L1', status: 'won', contractValue: 5000 }] })
    expect(funnel.invoicedValue).toBeNull()
    expect(funnel.missingTracking).toEqual(['invoicedValue'])
    expect(funnel.collectedRevenue).toBeNull()
  })
})

// ─── 6. Evidence-only historical dedupe ─────────────────────────────────────

describe('HISTORICAL_OUTCOME_DEDUPE', () => {
  const rows = [
    { id: 'o1', organizationId: ORG, leadId: 'L1', stage: 'replied', occurredAt: '2026-12-07T13:27:25.000Z', eventKey: null },
    { id: 'o2', organizationId: ORG, leadId: 'L1', stage: 'replied', occurredAt: '2026-12-07T13:28:38.000Z', eventKey: null },
    { id: 'o3', organizationId: ORG, leadId: 'L1', stage: 'replied', occurredAt: '2026-12-07T13:30:19.000Z', eventKey: null },
    { id: 'o4', organizationId: ORG, leadId: 'L2', stage: 'won', occurredAt: '2026-12-08T09:00:00.000Z', eventKey: 'L2:won:2026-12-08' },
  ]

  it('groups same lead/stage/day, keeps the earliest, and changes nothing', () => {
    const plan = buildOutcomeDedupePlan(rows)
    expect(plan.mutatesHistory).toBe(false)
    expect(plan.groups).toHaveLength(1)
    expect(plan.groups[0]).toMatchObject({
      key: 'L1:replied:2026-12-07',
      keepId: 'o1',
      duplicateIds: ['o2', 'o3'],
    })
    expect(plan.duplicateRows).toBe(2)
    // The input is untouched: the audit is a projection, not a migration.
    expect(rows).toHaveLength(4)
    expect(rows.filter((row) => row.eventKey !== null)).toHaveLength(1)
  })

  it('ignores rows with no lead or stage and reports none when clean', () => {
    const plan = buildOutcomeDedupePlan([
      { id: 'x', leadId: null, stage: 'replied', occurredAt: AT },
      { id: 'y', leadId: 'L9', stage: null, occurredAt: AT },
    ])
    expect(plan.groups).toEqual([])
    expect(plan.duplicateRows).toBe(0)
  })
})

// ─── 7. Migration contract ──────────────────────────────────────────────────

describe('V14.2_MIGRATION_CONTRACT', () => {
  const migration = readdirSync(join(process.cwd(), 'supabase/migrations'))
    .find((name) => name.endsWith('_v142_commercial_lifecycle.sql'))
  const sql = migration ? readFileSync(join(process.cwd(), 'supabase/migrations', migration), 'utf8') : ''

  it('adds the lifecycle action types and the invoiced columns, reversibly', () => {
    expect(migration).toBeTruthy()
    for (const type of [
      'MEETING_PROPOSED', 'MEETING_RESCHEDULED', 'MEETING_COMPLETED',
      'MEETING_CANCELLED', 'MEETING_NO_SHOW', 'PROPOSAL_PREPARED', 'PROPOSAL_SENT',
      'NEGOTIATION_STARTED', 'OPPORTUNITY_DEFERRED', 'CONTRACT_INVOICED', 'REVENUE_COLLECTED',
    ]) {
      expect(sql).toContain(`'${type}'`)
    }
    expect(sql).toContain('invoiced_amount numeric')
    expect(sql).toContain('invoiced_currency text')
    expect(sql).toContain('invoiced_at timestamptz')
    expect(sql).toContain('invoiced_by uuid references reps(id) on delete set null')
    expect(sql).toContain('drop column if exists invoiced_amount')
  })

  it('uses a unique version prefix at or after 20261221000000', () => {
    expect(migration!.startsWith('20261221000000')).toBe(true)
  })
})

// ─── 8. Route: no inferred contract, idempotent submit ──────────────────────

const mocks = vi.hoisted(() => {
  const emitted: string[] = []
  return {
    emitted,
    store: {
      getLead: vi.fn(),
      getSupabaseClient: vi.fn(),
      upsertConversationState: vi.fn(async () => undefined),
      updateLeadStatus: vi.fn(async () => undefined),
    },
    auth: vi.fn(),
    scope: vi.fn(),
    canOpen: vi.fn(),
  }
})

vi.mock('@/lib/store', () => ({ createScoutStore: async () => mocks.store }))
vi.mock('@/lib/auth/organization', () => ({ getAuthContext: mocks.auth }))
vi.mock('@/lib/operations/scope', () => ({
  resolveOperationalScope: mocks.scope,
  canOpenLead: mocks.canOpen,
}))
vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: vi.fn() }))

describe('COMMERCIAL_ROUTE', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.emitted.length = 0
    mocks.auth.mockResolvedValue({ repId: REP, orgId: ORG, organizationRole: 'ADMIN', isAdmin: true, isManager: true, isOwner: true, capabilities: new Set() })
    mocks.scope.mockResolvedValue({ mode: 'team', orgId: ORG, actorRepId: REP, repIds: [REP] })
    mocks.canOpen.mockReturnValue(true)
  })

  it('records a completed meeting without treating it as a booking', async () => {
    const fake = fakeWith()
    mocks.store.getLead.mockResolvedValue({ id: 'lead-1', organizationId: ORG, ownerRepId: REP, senderProfileId: null, status: 'replied' })
    mocks.store.getSupabaseClient.mockReturnValue(fake.client)

    const { POST } = await import('@/app/api/leads/[id]/commercial/route')
    const res = await POST(
      new Request('http://x/api/leads/lead-1/commercial', { method: 'POST', body: JSON.stringify({ event: 'meeting_completed', evidence: ['"Great call"'] }) }),
      { params: Promise.resolve({ id: 'lead-1' }) },
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, event: 'meeting_completed', actionType: 'MEETING_COMPLETED', outcomeStage: null })
    expect(fake.tables.action_events).toHaveLength(1)
    expect(mocks.store.upsertConversationState).not.toHaveBeenCalled()
  })

  it('never infers a contract from a positive reply: agreed value requires a won lead', async () => {
    const fake = fakeWith({ leads: [leadRow({ status: 'replied' })] })
    mocks.store.getLead.mockResolvedValue({ id: 'lead-1', organizationId: ORG, ownerRepId: REP, senderProfileId: null, status: 'replied' })
    mocks.store.getSupabaseClient.mockReturnValue(fake.client)

    const { POST } = await import('@/app/api/leads/[id]/commercial/route')
    const res = await POST(
      new Request('http://x/api/leads/lead-1/commercial', { method: 'POST', body: JSON.stringify({ event: 'contract_value', amount: 5000, currency: 'USD' }) }),
      { params: Promise.resolve({ id: 'lead-1' }) },
    )
    expect(res.status).toBe(400)
    expect(fake.tables.client_contracts ?? []).toHaveLength(0)
  })

  it('records agreed value for a won lead and is idempotent for a repeated submit', async () => {
    const fake = fakeWith({
      leads: [leadRow({ status: 'won' })],
      conversation_states: [{ lead_id: 'lead-1', won_at: AT }],
    })
    mocks.store.getLead.mockResolvedValue({ id: 'lead-1', organizationId: ORG, ownerRepId: REP, senderProfileId: null, status: 'won' })
    mocks.store.getSupabaseClient.mockReturnValue(fake.client)

    const { POST } = await import('@/app/api/leads/[id]/commercial/route')
    const body = JSON.stringify({ event: 'contract_value', amount: 5000, currency: 'USD' })
    const first = await POST(new Request('http://x/api/leads/lead-1/commercial', { method: 'POST', body }), { params: Promise.resolve({ id: 'lead-1' }) })
    const second = await POST(new Request('http://x/api/leads/lead-1/commercial', { method: 'POST', body }), { params: Promise.resolve({ id: 'lead-1' }) })
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(fake.tables.client_contracts).toHaveLength(1)
  })

  it('rejects an unknown event', async () => {
    const fake = fakeWith()
    mocks.store.getLead.mockResolvedValue({ id: 'lead-1', organizationId: ORG, ownerRepId: REP, senderProfileId: null, status: 'replied' })
    mocks.store.getSupabaseClient.mockReturnValue(fake.client)
    const { POST } = await import('@/app/api/leads/[id]/commercial/route')
    const res = await POST(
      new Request('http://x/api/leads/lead-1/commercial', { method: 'POST', body: JSON.stringify({ event: 'won' }) }),
      { params: Promise.resolve({ id: 'lead-1' }) },
    )
    expect(res.status).toBe(400)
  })
})

function funnelFromActionEvents(actionEvents: Array<Record<string, unknown>>): FunnelEvidence {
  return {
    messages: [],
    leads: [{ id: 'lead-1' }, { id: 'lead-2' }],
    outcomes: [],
    conversations: [],
    actionEvents: actionEvents.map((row) => ({
      leadId: row.lead_id as string | null,
      actionType: row.action_type as string | null,
      executionStatus: row.execution_status as string | null,
    })),
    contracts: [],
  }
}
