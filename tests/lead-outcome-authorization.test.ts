/**
 * ENH-01 — Lead Lost must persist, be attributed correctly and be auditable.
 *
 * Three defects: the route authorized only "signed in" (any rep could mark any
 * org lead), `updateLeadStatus` filtered on the ACTOR so a manager/admin action
 * silently matched zero rows, and a lost outcome emitted no action event at
 * all — so it never appeared in Activity History.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  // Models action_events_idempotency_key_uniq: a repeated key is not re-inserted.
  const emitted = new Set<string>()
  return {
    emitted,
    store: {
      getLead: vi.fn(),
      getConversationState: vi.fn(),
      upsertConversationState: vi.fn(),
      updateLeadStatus: vi.fn(),
      getSupabaseClient: vi.fn(),
    },
    auth: vi.fn(),
    scope: vi.fn(),
    canOpen: vi.fn(),
    emit: vi.fn(async (params: { idempotencyKey?: string }) => {
      if (!params.idempotencyKey) return 'event-1'
      if (emitted.has(params.idempotencyKey)) return 'duplicate'
      emitted.add(params.idempotencyKey)
      return 'event-1'
    }),
  }
})

vi.mock('@/lib/store', () => ({ createScoutStore: async () => mocks.store }))
vi.mock('@/lib/auth/organization', () => ({ getAuthContext: mocks.auth }))
vi.mock('@/lib/operations/scope', () => ({
  resolveOperationalScope: mocks.scope,
  canOpenLead: mocks.canOpen,
}))
vi.mock('@/lib/action-ledger', () => ({ emitAction: mocks.emit }))

import { POST } from '@/app/api/leads/[id]/outcome/route'

const LEAD = {
  id: 'lead-1',
  organizationId: 'org-1',
  ownerRepId: 'rep-owner',
  senderProfileId: 'profile-1',
}

function post(outcome: 'won' | 'lost', reason?: string) {
  return new Request('http://localhost/api/leads/lead-1/outcome', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reason ? { outcome, reason } : { outcome }),
  })
}

async function run(outcome: 'won' | 'lost', reason?: string) {
  const response = await POST(post(outcome, reason) as never, { params: Promise.resolve({ id: 'lead-1' }) })
  const text = await response.text()
  const events = text
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)))
  return { status: response.status, events }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.emitted.clear()
  mocks.auth.mockResolvedValue({
    repId: 'rep-manager',
    orgId: 'org-1',
    organizationRole: 'MANAGER',
    isManager: true,
    isAdmin: false,
    isOwner: false,
    capabilities: new Set(['VIEW_TEAM_WORK']),
  })
  mocks.scope.mockResolvedValue({ mode: 'team', orgId: 'org-1', actorRepId: 'rep-manager', repIds: ['rep-manager', 'rep-owner'] })
  mocks.canOpen.mockReturnValue(true)
  mocks.store.getLead.mockResolvedValue(LEAD)
  mocks.store.getConversationState.mockResolvedValue({ id: 'cs-1', leadId: 'lead-1', stage: 'replied' })
  mocks.store.upsertConversationState.mockResolvedValue({})
  mocks.store.updateLeadStatus.mockResolvedValue(undefined)
  mocks.store.getSupabaseClient.mockReturnValue({})
  mocks.emit.mockResolvedValue('event-1')
})

describe('lead outcome (ENH-01)', () => {
  it('refuses a lead outside the actor’s scope without writing', async () => {
    mocks.canOpen.mockReturnValue(false)
    const { status, events } = await run('lost')
    expect(status).toBe(404)
    expect(mocks.store.upsertConversationState).not.toHaveBeenCalled()
    expect(mocks.store.updateLeadStatus).not.toHaveBeenCalled()
    expect(mocks.emit).not.toHaveBeenCalled()
    expect(events).toEqual([])
  })

  it('persists a lost outcome for the lead OWNER, not the actor', async () => {
    const { events } = await run('lost', 'No budget')
    expect(mocks.store.updateLeadStatus).toHaveBeenCalledWith('lead-1', 'lost', 'rep-owner')
    expect(mocks.store.upsertConversationState).toHaveBeenCalledWith(
      expect.objectContaining({ leadId: 'lead-1', stage: 'lost', lostReason: 'No budget', nextFollowupAt: null }),
    )
    expect(events.at(-1)).toMatchObject({ type: 'done', outcome: 'lost', stage: 'lost' })
  })

  it('emits an auditable LEAD_LOST event with a stable key', async () => {
    await run('lost')
    expect(mocks.emit).toHaveBeenCalledTimes(1)
    expect(mocks.emit.mock.calls[0][0]).toMatchObject({
      actionType: 'LEAD_LOST',
      actorId: 'rep-owner',
      leadId: 'lead-1',
      idempotencyKey: 'lead_lost:lead-1',
    })
  })

  it('emits CLIENT_WON for a win, still once per lead', async () => {
    await run('won')
    expect(mocks.emit).toHaveBeenCalledWith(expect.objectContaining({ actionType: 'CLIENT_WON', idempotencyKey: 'client_won:lead-1' }))
  })

  it('clears the scheduled follow-up when the lead is decided', async () => {
    await run('lost')
    expect(mocks.store.upsertConversationState).toHaveBeenCalledWith(expect.objectContaining({ nextFollowupAt: null }))
  })

  it('does not suppress a later legitimate transition (lost → won → lost)', async () => {
    await run('lost')
    await run('won')
    await run('lost')
    const keys = mocks.emit.mock.calls.map((call) => call[0].idempotencyKey).sort()
    expect(keys).toEqual(['client_won:lead-1', 'lead_lost:lead-1', 'lead_lost:lead-1'])
  })

  it('repeated Lost requests present one idempotency key (the unique index stores one)', async () => {
    await run('lost')
    await run('lost')
    const keys = mocks.emit.mock.calls.map((call) => call[0].idempotencyKey)
    expect(keys).toEqual(['lead_lost:lead-1', 'lead_lost:lead-1'])
    expect(new Set(keys)).toHaveLength(1)
  })

  it('a manager outside the lead owner’s scope is denied', async () => {
    mocks.scope.mockResolvedValue({ mode: 'team', orgId: 'org-1', actorRepId: 'rep-manager', repIds: ['rep-manager'] })
    mocks.canOpen.mockReturnValue(false)
    const { status } = await run('lost')
    expect(status).toBe(404)
    expect(mocks.emit).not.toHaveBeenCalled()
  })
})
