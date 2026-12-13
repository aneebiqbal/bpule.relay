/**
 * Forward-path conversation invariant.
 *
 * A persisted inbound/outbound message must never leave a conversation
 * unusable: `conversation_states` is a best-effort projection, so the guard
 * derives the missing timestamps from the message, and the read fallback
 * derives them from `messages` when the projection is still incomplete.
 */
import { describe, expect, it } from 'vitest'
import {
  conversationStateAfterMessage,
  ensureUsableConversationState,
  isTerminalConversation,
  isUsableConversationState,
} from '@/lib/conversation/forward-path'
import {
  deriveConversationRow,
  loadConversationRows,
  loadConversationStateFallback,
} from '@/lib/operations/conversations'
import type { ConversationState } from '@/lib/domain/types'
import { createFakeSupabase } from './helpers/fake-supabase'

const ORG = 'org-1'
const LEAD = '11111111-1111-1111-1111-111111111111'
const NOW = Date.parse('2026-12-14T12:00:00.000Z')

function state(overrides: Partial<ConversationState> = {}): ConversationState {
  return {
    id: 'cs-1',
    organizationId: ORG,
    leadId: LEAD,
    stage: 'contacted',
    lastSentAt: null,
    lastSentMessageId: null,
    lastReplyAt: null,
    senderProfileId: null,
    lastStrategy: null,
    lastAngle: null,
    lastCta: null,
    followupCount: 0,
    nextFollowupAt: null,
    wonAt: null,
    lostAt: null,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  }
}

describe('isUsableConversationState', () => {
  it('is usable when either side has a timestamp', () => {
    expect(isUsableConversationState(null)).toBe(false)
    expect(isUsableConversationState(state())).toBe(false)
    expect(isUsableConversationState(state({ lastSentAt: '2026-12-14T10:00:00Z' }))).toBe(true)
    expect(isUsableConversationState(state({ lastReplyAt: '2026-12-14T10:00:00Z' }))).toBe(true)
  })
})

describe('conversationStateAfterMessage', () => {
  it('an outbound message with no projection produces a usable contacted row', () => {
    const patch = conversationStateAfterMessage(null, {
      id: 'm1',
      direction: 'outbound',
      sentAt: '2026-12-14T10:00:00Z',
      type: 'dm',
    })
    expect(patch).not.toBeNull()
    expect(patch!.lastSentAt).toBe('2026-12-14T10:00:00Z')
    expect(patch!.lastReplyAt).toBeNull()
    expect(patch!.stage).toBe('contacted')
    expect(isUsableConversationState({ lastSentAt: patch!.lastSentAt, lastReplyAt: patch!.lastReplyAt })).toBe(true)
  })

  it('an inbound message with no projection produces a usable replied row', () => {
    const patch = conversationStateAfterMessage(null, {
      id: 'm2',
      direction: 'inbound',
      sentAt: '2026-12-14T10:00:00Z',
      type: 'reply',
    })
    expect(patch!.lastReplyAt).toBe('2026-12-14T10:00:00Z')
    expect(patch!.stage).toBe('replied')
    expect(isUsableConversationState({ lastSentAt: patch!.lastSentAt, lastReplyAt: patch!.lastReplyAt })).toBe(true)
  })

  it('preserves the other side and a human-advanced stage', () => {
    const existing = state({ stage: 'meeting', lastReplyAt: '2026-12-13T10:00:00Z' })
    const patch = conversationStateAfterMessage(existing, {
      id: 'm3',
      direction: 'outbound',
      sentAt: '2026-12-14T10:00:00Z',
      type: 'reply',
    })
    expect(patch!.stage).toBe('meeting')
    expect(patch!.lastReplyAt).toBe('2026-12-13T10:00:00Z')
    expect(patch!.lastSentAt).toBe('2026-12-14T10:00:00Z')
  })

  it('counts a follow-up send without double-counting the guard', () => {
    const patch = conversationStateAfterMessage(state({ followupCount: 1 }), {
      id: 'm4',
      direction: 'outbound',
      sentAt: '2026-12-14T10:00:00Z',
      type: 'followup',
    })
    expect(patch!.followupCount).toBe(2)
  })

  it('never resurrects a terminal lead or a won/lost projection', () => {
    const message = { id: 'm5', direction: 'outbound' as const, sentAt: '2026-12-14T10:00:00Z', type: 'dm' }
    expect(conversationStateAfterMessage(null, message, 'won')).toBeNull()
    expect(conversationStateAfterMessage(null, message, 'lost')).toBeNull()
    expect(conversationStateAfterMessage(null, message, 'dead')).toBeNull()
    expect(conversationStateAfterMessage(state({ wonAt: '2026-12-01T00:00:00Z' }), message, 'replied')).toBeNull()
    expect(isTerminalConversation('no', null)).toBe(true)
    expect(isTerminalConversation('replied', state({ lostAt: '2026-12-01T00:00:00Z' }))).toBe(true)
  })

  it('cannot make a row usable from a message without sent_at', () => {
    expect(conversationStateAfterMessage(null, { direction: 'outbound', sentAt: null })).toBeNull()
  })
})

describe('ensureUsableConversationState', () => {
  function fakeStore(existing: ConversationState | null) {
    const writes: Array<Record<string, unknown>> = []
    const store = {
      getConversationState: async () => existing,
      upsertConversationState: async (input: Record<string, unknown>) => {
        writes.push(input)
        return { ...existing, ...input } as ConversationState
      },
    }
    return { store: store as never, writes }
  }

  it('leaves a healthy projection untouched (idempotent)', async () => {
    const healthy = state({ lastSentAt: '2026-12-14T10:00:00Z' })
    const { store, writes } = fakeStore(healthy)
    const result = await ensureUsableConversationState(store, LEAD, {
      id: 'm6',
      direction: 'outbound',
      sentAt: '2026-12-14T11:00:00Z',
    })
    expect(writes).toHaveLength(0)
    expect(result?.lastSentAt).toBe('2026-12-14T10:00:00Z')
  })

  it('repairs a null-timestamp projection from the persisted message', async () => {
    const { store, writes } = fakeStore(state())
    const result = await ensureUsableConversationState(store, LEAD, {
      id: 'm7',
      direction: 'inbound',
      sentAt: '2026-12-14T11:00:00Z',
      type: 'reply',
    })
    expect(writes).toHaveLength(1)
    // An existing stage is preserved; the guard never demotes or re-derives it.
    expect(writes[0]).toMatchObject({ leadId: LEAD, lastReplyAt: '2026-12-14T11:00:00Z', stage: 'contacted' })
    expect(isUsableConversationState(result)).toBe(true)
  })

  it('repairs a missing projection', async () => {
    const { store, writes } = fakeStore(null)
    await ensureUsableConversationState(store, LEAD, {
      id: 'm8',
      direction: 'outbound',
      sentAt: '2026-12-14T11:00:00Z',
      type: 'dm',
    })
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ leadId: LEAD, lastSentAt: '2026-12-14T11:00:00Z', lastSentMessageId: 'm8' })
  })

  it('never writes for a terminal lead', async () => {
    const { store, writes } = fakeStore(state())
    await ensureUsableConversationState(store, LEAD, {
      id: 'm9',
      direction: 'outbound',
      sentAt: '2026-12-14T11:00:00Z',
    }, 'lost')
    expect(writes).toHaveLength(0)
  })
})

describe('read fallback keeps a legitimate conversation discoverable', () => {
  it('derives scalar state from messages when the projection is missing', async () => {
    const fake = createFakeSupabase({
      leads: [{ id: LEAD, organization_id: ORG, owner_rep_id: 'rep-1', status: 'replied', archived: false, is_test: false, contact_name: 'Sarah', company: 'Acme', company_key: 'acme', revenue_identity_id: null, sender_profile_id: null }],
      messages: [
        { id: 'm1', organization_id: ORG, lead_id: LEAD, direction: 'outbound', type: 'dm', sent_at: '2026-12-13T10:00:00Z' },
        { id: 'm2', organization_id: ORG, lead_id: LEAD, direction: 'inbound', type: 'reply', sent_at: '2026-12-14T10:00:00Z' },
      ],
      conversation_states: [],
    })
    const fallback = await loadConversationStateFallback(fake.client as never, ORG, [LEAD])
    expect(fallback.get(LEAD)).toEqual({
      lastSentAt: '2026-12-13T10:00:00Z',
      lastReplyAt: '2026-12-14T10:00:00Z',
      lastSentMessageId: 'm1',
      followupCount: 0,
    })

    const rows = await loadConversationRows(fake.client as never, { orgId: ORG, repIds: null }, NOW)
    expect(rows).toHaveLength(1)
    expect(rows[0].leadId).toBe(LEAD)
    // The client moved last, so the rep owes the reply.
    expect(rows[0].state).toBe('waiting_on_rep')
  })

  it('derives scalar state when the projection row exists but both timestamps are null', async () => {
    const fake = createFakeSupabase({
      leads: [{ id: LEAD, organization_id: ORG, owner_rep_id: 'rep-1', status: 'contacted', archived: false, is_test: false, contact_name: 'Sarah', company: 'Acme', company_key: 'acme', revenue_identity_id: null, sender_profile_id: null }],
      messages: [
        { id: 'm1', organization_id: ORG, lead_id: LEAD, direction: 'outbound', type: 'dm', sent_at: '2026-12-13T10:00:00Z' },
      ],
      conversation_states: [{ id: 'cs1', organization_id: ORG, lead_id: LEAD, stage: 'contacted', last_sent_at: null, last_reply_at: null, followup_count: 0, next_followup_at: null, won_at: null, lost_at: null }],
    })
    const rows = await loadConversationRows(fake.client as never, { orgId: ORG, repIds: null }, NOW)
    expect(rows).toHaveLength(1)
    expect(rows[0].lastOutboundAt).toBe('2026-12-13T10:00:00Z')
  })

  it('a terminal lead stays closed even when its projection is incomplete', async () => {
    const fake = createFakeSupabase({
      leads: [{ id: LEAD, organization_id: ORG, owner_rep_id: 'rep-1', status: 'won', archived: false, is_test: false, contact_name: 'Sarah', company: 'Acme', company_key: 'acme', revenue_identity_id: null, sender_profile_id: null }],
      messages: [
        { id: 'm1', organization_id: ORG, lead_id: LEAD, direction: 'outbound', type: 'dm', sent_at: '2026-12-13T10:00:00Z' },
      ],
      conversation_states: [],
    })
    const rows = await loadConversationRows(fake.client as never, { orgId: ORG, repIds: null }, NOW)
    expect(rows).toHaveLength(1)
    expect(rows[0].state).toBe('closed')
  })

  it('preserves a stored terminal marker when the timestamps are null', async () => {
    const fake = createFakeSupabase({
      leads: [{ id: LEAD, organization_id: ORG, owner_rep_id: 'rep-1', status: 'replied', archived: false, is_test: false, contact_name: 'Sarah', company: 'Acme', company_key: 'acme', revenue_identity_id: null, sender_profile_id: null }],
      messages: [
        { id: 'm1', organization_id: ORG, lead_id: LEAD, direction: 'outbound', type: 'dm', sent_at: '2026-12-13T10:00:00Z' },
      ],
      conversation_states: [{ id: 'cs1', organization_id: ORG, lead_id: LEAD, stage: 'won', last_sent_at: null, last_reply_at: null, followup_count: 0, next_followup_at: null, won_at: '2026-12-01T00:00:00Z', lost_at: null }],
    })
    const rows = await loadConversationRows(fake.client as never, { orgId: ORG, repIds: null }, NOW)
    expect(rows).toHaveLength(1)
    expect(rows[0].state).toBe('closed')
  })

  it('the fallback is never consulted for a healthy row', async () => {
    const fake = createFakeSupabase({
      leads: [{ id: LEAD, organization_id: ORG, owner_rep_id: 'rep-1', status: 'replied', archived: false, is_test: false, contact_name: 'Sarah', company: 'Acme', company_key: 'acme', revenue_identity_id: null, sender_profile_id: null }],
      messages: [],
      conversation_states: [{ id: 'cs1', organization_id: ORG, lead_id: LEAD, stage: 'replied', last_sent_at: '2026-12-13T10:00:00Z', last_reply_at: '2026-12-14T10:00:00Z', followup_count: 0, next_followup_at: null, won_at: null, lost_at: null }],
    })
    const rows = await loadConversationRows(fake.client as never, { orgId: ORG, repIds: null }, NOW)
    expect(rows).toHaveLength(1)
    expect(rows[0].state).toBe('waiting_on_rep')
  })
})

describe('end-to-end invariant', () => {
  it('no message insert can leave the conversation unusable', async () => {
    const message = { id: 'm-inv', direction: 'inbound' as const, sentAt: '2026-12-14T10:00:00Z', type: 'reply' }
    for (const existing of [null, state(), state({ lastSentAt: '2026-12-13T10:00:00Z' })]) {
      const { store } = (() => {
        const writes: Array<Record<string, unknown>> = []
        return {
          store: {
            getConversationState: async () => existing,
            upsertConversationState: async (input: Record<string, unknown>) => {
              writes.push(input)
              return { ...existing, ...input } as ConversationState
            },
          } as never,
          writes,
        }
      })()
      const result = await ensureUsableConversationState(store, LEAD, message)
      expect(isUsableConversationState(result)).toBe(true)
      const row = deriveConversationRow(
        { id: LEAD, contactName: 'Sarah', company: 'Acme', companyKey: 'acme', ownerRepId: 'rep-1', profileName: null, status: 'replied' },
        { stage: result?.stage ?? 'replied', lastSentAt: result?.lastSentAt ?? null, lastReplyAt: result?.lastReplyAt ?? null, nextFollowupAt: null, wonAt: null, lostAt: null },
        null,
        NOW,
      )
      expect(row).not.toBeNull()
    }
  })
})
