/**
 * V14.1 outcome integrity.
 *
 * 1. IDEMPOTENT_RECORDING — a double submit of the same reply on the same day
 *    creates one canonical outcome row; a later day is a new event.
 * 2. MEETING_IS_NOT_A_WIN — the status route records a meeting without touching
 *    lead status, and a win is the separate outcome route that emits CLIENT_WON.
 * 3. FUNNEL_DENOMINATORS — distinct counts over one cohort, with missing
 *    tracking separated from an actual zero.
 *
 * Fixtures are synthetic and masked; no production rows are committed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createFakeSupabase } from './helpers/fake-supabase'
import { SupabaseStore } from '@/lib/store/supabase-store'
import { recordOutcomeEvent, outcomeEventKey } from '@/lib/sales/outcome-events'
import { MEETING_EVENT, WIN_EVENT, statusTypeRecord } from '@/lib/sales/meetings'
import { buildCanonicalFunnel, type FunnelEvidence } from '@/lib/sales/funnel'
import { revenueFunnel } from '@/lib/admin/evaluations'
import type { Organization, Rep } from '@/lib/domain/types'

const rep: Rep = {
  id: 'rep-1', name: 'Rep One', role: 'rep', organizationId: 'org-1',
  createdAt: '2026-12-01T00:00:00.000Z', timezone: 'UTC',
}
const organization: Organization = {
  id: 'org-1', name: 'Org One', plan: 'active', billingCustomerId: null,
  timezone: 'UTC', workingDays: [1, 2, 3, 4, 5], holidays: [],
  createdAt: '2026-12-01T00:00:00.000Z',
}

const leadRow = {
  id: 'lead-1',
  organization_id: 'org-1',
  owner_rep_id: 'rep-1',
  status: 'contacted',
  sender_profile_id: null,
  revenue_identity_id: null,
}

function seededFake() {
  return createFakeSupabase({ leads: [leadRow] })
}

// ─── 1. Idempotent recording ─────────────────────────────────────────────────

describe('IDEMPOTENT_RECORDING', () => {
  it('one canonical outcome per lead/stage/UTC day, even with different timestamps', async () => {
    const fake = seededFake()
    const store = new SupabaseStore(rep, fake.client as never, organization)

    await store.recordProspectReply('lead-1', 'Thanks!', { receivedAt: '2026-12-07T13:27:25.000Z' })
    await store.recordProspectReply('lead-1', 'Thanks!', { receivedAt: '2026-12-07T13:28:38.000Z' })
    await store.recordProspectReply('lead-1', 'Thanks!', { receivedAt: '2026-12-07T13:30:19.000Z' })

    expect(fake.tables.outcomes).toHaveLength(1)
    expect(fake.tables.outcomes[0]).toMatchObject({ lead_id: 'lead-1', stage: 'replied' })
    // The reply itself is still recorded every time; only the outcome dedupes.
    expect(fake.tables.messages).toHaveLength(3)
  })

  it('a later day is a legitimate new event, and a different stage is too', async () => {
    const fake = seededFake()
    const store = new SupabaseStore(rep, fake.client as never, organization)

    await store.recordProspectReply('lead-1', 'Thanks!', { receivedAt: '2026-12-07T13:27:25.000Z' })
    await store.recordProspectReply('lead-1', 'Thanks!', { receivedAt: '2026-12-08T09:00:00.000Z' })
    expect(fake.tables.outcomes).toHaveLength(2)

    await store.recordProspectReply('lead-1', 'What is your pricing?', { receivedAt: '2026-12-08T09:05:00.000Z' })
    expect(fake.tables.outcomes).toHaveLength(3)
    expect(fake.tables.outcomes.map((o) => o.stage).sort()).toEqual(['positive_commercial_reply', 'replied', 'replied'])
  })

  it('recordOutcomeEvent is a no-op on a repeated key and rejects a raw duplicate insert', async () => {
    const fake = createFakeSupabase()
    const input = { organizationId: 'org-1', leadId: 'lead-1', stage: 'replied', occurredAt: '2026-12-07T13:27:25.000Z' }

    await recordOutcomeEvent(fake.client as never, input)
    await recordOutcomeEvent(fake.client as never, { ...input, occurredAt: '2026-12-07T13:28:38.000Z' })
    expect(fake.tables.outcomes).toHaveLength(1)
    expect(fake.tables.outcomes[0].event_key).toBe(outcomeEventKey('lead-1', 'replied', input.occurredAt))

    const duplicate = await fake.client
      .from('outcomes')
      .insert({ organization_id: 'org-1', lead_id: 'lead-1', stage: 'replied', occurred_at: '2026-12-07T13:29:00.000Z', event_key: fake.tables.outcomes[0].event_key })
    expect((duplicate.error as { code?: string }).code).toBe('23505')
  })

  it('migration adds a partial unique index and documents its rollback', () => {
    const migration = readdirSync(join(process.cwd(), 'supabase/migrations'))
      .find((name) => name.endsWith('_v141_outcome_event_key.sql'))
    expect(migration).toBeTruthy()
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations', migration!), 'utf8')
    expect(sql).toContain('alter table outcomes add column if not exists event_key text')
    expect(sql).toContain('create unique index if not exists outcomes_org_event_key_idx')
    expect(sql).toContain('where event_key is not null')
    expect(sql).toContain('drop index if exists outcomes_org_event_key_idx')
  })
})

// ─── 2. Meeting is not a win ─────────────────────────────────────────────────

const mocks = vi.hoisted(() => {
  const emitted: string[] = []
  return {
    emitted,
    store: {
      getLead: vi.fn(),
      updateLeadStatus: vi.fn(async () => undefined),
      upsertConversationState: vi.fn(async () => undefined),
      getSupabaseClient: vi.fn(() => ({})),
    },
    auth: vi.fn(),
    scope: vi.fn(),
    canOpen: vi.fn(),
    emit: vi.fn(async (params: { actionType: string }) => {
      emitted.push(params.actionType)
      return 'event-1'
    }),
  }
})

vi.mock('@/lib/store', () => ({ createScoutStore: async () => mocks.store }))
vi.mock('@/lib/action-ledger', () => ({ emitAction: mocks.emit }))
vi.mock('@/lib/auth/organization', () => ({ getAuthContext: mocks.auth }))
vi.mock('@/lib/operations/scope', () => ({
  resolveOperationalScope: mocks.scope,
  canOpenLead: mocks.canOpen,
}))

describe('MEETING_IS_NOT_A_WIN', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.emitted.length = 0
    mocks.auth.mockResolvedValue({ repId: 'rep-1', orgId: 'org-1', organizationRole: 'ADMIN', isAdmin: true, capabilities: new Set() })
    mocks.scope.mockResolvedValue({ mode: 'team', orgId: 'org-1', actorRepId: 'rep-1', repIds: ['rep-1'] })
    mocks.canOpen.mockReturnValue(true)
    mocks.store.getLead.mockResolvedValue({
      id: 'lead-1', organizationId: 'org-1', ownerRepId: 'rep-1', senderProfileId: null, status: 'replied',
    })
    // A real fake client so dataset/outcome writes resolve instead of throwing.
    mocks.store.getSupabaseClient.mockReturnValue(createFakeSupabase().client)
  })

  it('the canonical record keeps a meeting and a win apart', () => {
    const meeting = statusTypeRecord('meeting_booked')
    expect(meeting).toMatchObject({ leadStatus: null, conversationStage: 'meeting', actionType: MEETING_EVENT })
    expect(statusTypeRecord('proposal_sent')).toMatchObject({ leadStatus: null, conversationStage: 'proposal', actionType: 'PROPOSAL_SENT' })
    expect(MEETING_EVENT).not.toBe(WIN_EVENT)
  })

  it('meeting_booked leaves lead status alone and emits MEETING_BOOKED, never CLIENT_WON', async () => {
    const { POST } = await import('@/app/api/leads/[id]/status/route')
    const res = await POST(
      new Request('http://x/api/leads/lead-1/status', { method: 'POST', body: JSON.stringify({ status_type: 'meeting_booked' }) }),
      { params: Promise.resolve({ id: 'lead-1' }) },
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ lead_status: 'replied' })
    expect(mocks.store.updateLeadStatus).not.toHaveBeenCalled()
    expect(mocks.store.upsertConversationState).toHaveBeenCalledWith(expect.objectContaining({ leadId: 'lead-1', stage: 'meeting' }))
    expect(mocks.emitted).toEqual([MEETING_EVENT])
    expect(mocks.emitted).not.toContain(WIN_EVENT)
  })

  it('a win emits CLIENT_WON and records the won stage', async () => {
    const { POST } = await import('@/app/api/leads/[id]/outcome/route')
    const res = await POST(
      new Request('http://x/api/leads/lead-1/outcome', { method: 'POST', body: JSON.stringify({ outcome: 'won' }) }),
      { params: Promise.resolve({ id: 'lead-1' }) },
    )
    expect(res.status).toBe(200)
    const events = (await res.text())
      .split('\n').filter((line) => line.startsWith('data: ')).map((line) => JSON.parse(line.slice(6)))
    expect(events.at(-1)).toMatchObject({ type: 'done', outcome: 'won', stage: 'won' })
    expect(mocks.emitted).toContain(WIN_EVENT)
    expect(mocks.emitted).not.toContain(MEETING_EVENT)
    expect(mocks.store.updateLeadStatus).toHaveBeenCalledWith('lead-1', 'won', 'rep-1')
  })
})

// ─── 3. Funnel denominators ──────────────────────────────────────────────────

const funnelEvidence: FunnelEvidence = {
  leads: [
    { id: 'L1', connectionAcceptedAt: '2026-12-01T00:00:00.000Z' },
    { id: 'L2', connectionAcceptedAt: null },
    { id: 'L3', connectionAcceptedAt: null },
    { id: 'L4', connectionAcceptedAt: null },
  ],
  messages: [
    { leadId: 'L1', direction: 'outbound' },
    { leadId: 'L1', direction: 'outbound' },
    { leadId: 'L2', direction: 'outbound' },
    { leadId: 'L3', direction: 'outbound' },
    { leadId: 'L1', direction: 'inbound' },
    { leadId: 'L2', direction: 'inbound' },
    { leadId: 'L4', direction: 'inbound' },
  ],
  outcomes: [
    { leadId: 'L1', stage: 'replied' },
    { leadId: 'L1', stage: 'positive_commercial_reply' },
    { leadId: 'L1', stage: 'meeting' },
    { leadId: 'L2', stage: 'connection_accepted' },
    { leadId: 'L2', stage: 'replied' },
    { leadId: 'L3', stage: 'proposal' },
    { leadId: 'L4', stage: 'replied' },
  ],
  conversations: [
    { leadId: 'L1', stage: 'meeting' },
    { leadId: 'L2', stage: 'replied' },
  ],
  actionEvents: [
    { leadId: 'L1', actionType: MEETING_EVENT, executionStatus: 'sent' },
    { leadId: 'L2', actionType: 'OPPORTUNITY_CREATED', executionStatus: 'sent' },
    { leadId: 'L3', actionType: MEETING_EVENT, executionStatus: 'failed' },
  ],
  contracts: [
    { leadId: 'L2', status: 'won', contractValue: 500, collectedValue: 200 },
  ],
}

describe('FUNNEL_DENOMINATORS', () => {
  it('counts distinct prospects with one consistent cohort', () => {
    const funnel = buildCanonicalFunnel(funnelEvidence)
    expect(funnel.messagesSent).toBe(4)
    expect(funnel.uniqueContacted).toBe(3)
    expect(funnel.connectionsAccepted).toBe(2)
    expect(funnel.inboundMessages).toBe(3)
    expect(funnel.uniqueReplyProspects).toBe(3)
    expect(funnel.meaningfulConversations).toBe(3)
    expect(funnel.positiveCommercialReplies).toBe(1)
    expect(funnel.qualifiedOpportunities).toBe(1)
    expect(funnel.meetingsScheduled).toBe(1)
    expect(funnel.proposals).toBe(1)
    expect(funnel.contractsWon).toBe(1)
    expect(funnel.agreedValue).toBe(500)
    expect(funnel.collectedRevenue).toBe(200)
    expect(funnel.cohort).toEqual({ leads: 4, contacted: 3, accepted: 2, replied: 3 })
  })

  it('separates missing tracking from an actual zero', () => {
    const funnel = buildCanonicalFunnel(funnelEvidence)
    // The V14.2 lifecycle gives proposed/completed meetings a real authority.
    expect(funnel.meetingsProposed).toBe(0)
    expect(funnel.meetingsCompleted).toBe(0)
    expect(funnel.meetingsScheduled).toBe(1)
    // No invoice has been recorded, so invoiced value is missing, not zero.
    expect(funnel.invoicedValue).toBeNull()
    expect(funnel.missingTracking).toEqual(['invoicedValue'])

    const empty = buildCanonicalFunnel({ messages: [], leads: [], outcomes: [], conversations: [], actionEvents: [], contracts: [] })
    expect(empty.meetingsScheduled).toBe(0)
    expect(empty.contractsWon).toBe(0)
    expect(empty.agreedValue).toBeNull()
    expect(empty.collectedRevenue).toBeNull()
    expect(empty.missingTracking).toContain('invoicedValue')
  })

  it('a meeting is not counted as a win and a win is not counted as a meeting', () => {
    const funnel = buildCanonicalFunnel(funnelEvidence)
    expect(funnel.meetingsScheduled).toBe(1)
    expect(funnel.contractsWon).toBe(1)
    // L1 reached a meeting only; L2 won without a meeting.
    const meetingOnly = buildCanonicalFunnel({
      messages: [], leads: [{ id: 'L1' }], outcomes: [{ leadId: 'L1', stage: 'meeting' }],
      conversations: [], actionEvents: [], contracts: [],
    })
    expect(meetingOnly.meetingsScheduled).toBe(1)
    expect(meetingOnly.contractsWon).toBe(0)
  })

  it('revenueFunnel exposes the canonical funnel beside the legacy fields', async () => {
    const fake = createFakeSupabase({
      outcomes: [
        { id: 'o1', organization_id: 'org-1', lead_id: 'L1', stage: 'meeting', occurred_at: '2026-12-07T00:00:00.000Z' },
        { id: 'o2', organization_id: 'org-1', lead_id: 'L2', stage: 'won', occurred_at: '2026-12-08T00:00:00.000Z' },
      ],
    })
    const funnel = await revenueFunnel(fake.client as never, 'org-1')
    expect(funnel.won).toBe(1)
    expect(funnel.meeting).toBe(2)
    expect(funnel.canonical).toMatchObject({
      meetingsScheduled: 1,
      contractsWon: 1,
      uniqueContacted: 0,
      missingTracking: ['invoicedValue'],
    })
  })
})
