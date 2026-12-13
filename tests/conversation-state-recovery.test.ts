import { describe, expect, it } from 'vitest'
import { createFakeSupabase } from './helpers/fake-supabase'
import { recoverConversationState, scanConversationStateDrift } from '@/lib/conversations/state-recovery'

const ORG = 'org-1'
const LEAD = '11111111-1111-1111-1111-111111111111'
const REP = 'rep-1'

function seed() {
  return createFakeSupabase({
    leads: [
      { id: LEAD, organization_id: ORG, owner_rep_id: REP, status: 'replied', archived: false, sender_profile_id: null },
      { id: '22222222-2222-2222-2222-222222222222', organization_id: ORG, owner_rep_id: REP, status: 'lost', archived: false, sender_profile_id: null },
      // A lead with no messages must never be touched.
      { id: '33333333-3333-3333-3333-333333333333', organization_id: ORG, owner_rep_id: REP, status: 'new', archived: false, sender_profile_id: null },
    ],
    messages: [
      { id: 'm1', organization_id: ORG, lead_id: LEAD, direction: 'outbound', type: 'connection', sent_at: '2026-12-10T10:00:00Z' },
      { id: 'm2', organization_id: ORG, lead_id: LEAD, direction: 'inbound', type: 'reply', sent_at: '2026-12-11T10:00:00Z' },
      { id: 'm3', organization_id: ORG, lead_id: '22222222-2222-2222-2222-222222222222', direction: 'outbound', type: 'dm', sent_at: '2026-12-09T10:00:00Z' },
    ],
    conversation_states: [
      // The lost lead already has a row; recovery must preserve it.
      { id: 'cs2', organization_id: ORG, lead_id: '22222222-2222-2222-2222-222222222222', stage: 'lost', last_sent_at: '2026-12-09T10:00:00Z', last_reply_at: null, followup_count: 0, commercial_state: {}, memory: { stage: 'lost' } },
    ],
  })
}

describe('conversation-state recovery', () => {
  it('detects a lead with messages but no state row', async () => {
    const fake = seed()
    const scan = await scanConversationStateDrift(fake.client as never, ORG)
    expect(scan.counts.missing_state).toBe(1)
    const finding = scan.findings.find((f) => f.leadId === LEAD)!
    expect(finding.outboundCount).toBe(1)
    expect(finding.inboundCount).toBe(1)
    expect(finding.proposed.stage).toBe('replied')
  })

  it('dry-run writes nothing', async () => {
    const fake = seed()
    const result = await recoverConversationState(fake.client as never, ORG, { apply: false })
    expect(result.dryRun).toBe(true)
    expect(result.written).toEqual([])
    expect(fake.tables.conversation_states).toHaveLength(1)
  })

  it('recovers the missing row and is idempotent', async () => {
    const fake = seed()
    const first = await recoverConversationState(fake.client as never, ORG, { apply: true, limit: 50 })
    expect(first.written).toEqual([LEAD])
    const row = fake.tables.conversation_states.find((r) => r.lead_id === LEAD)!
    expect(row.stage).toBe('replied')
    expect(row.last_sent_at).toBe('2026-12-10T10:00:00Z')
    expect(row.last_reply_at).toBe('2026-12-11T10:00:00Z')

    const second = await recoverConversationState(fake.client as never, ORG, { apply: true, limit: 50 })
    expect(second.written).toEqual([])
  })

  it('does not call a healthy row stale for sub-second write skew', async () => {
    const fake = createFakeSupabase({
      leads: [{ id: LEAD, organization_id: ORG, owner_rep_id: REP, status: 'contacted', archived: false, sender_profile_id: null }],
      messages: [{ id: 'm1', organization_id: ORG, lead_id: LEAD, direction: 'outbound', type: 'dm', sent_at: '2026-12-10T10:00:00.000Z' }],
      conversation_states: [{
        id: 'cs1', organization_id: ORG, lead_id: LEAD, stage: 'contacted',
        // Written 1s after the message: the normal send order, not drift.
        last_sent_at: '2026-12-10T10:00:01.000Z', last_reply_at: null, followup_count: 0,
        last_sent_message_id: 'm1', commercial_state: {},
      }],
    })
    const scan = await scanConversationStateDrift(fake.client as never, ORG)
    expect(scan.findings).toEqual([])
  })

  it('flags a state row whose timestamp is meaningfully older than the latest message', async () => {
    const fake = createFakeSupabase({
      leads: [{ id: LEAD, organization_id: ORG, owner_rep_id: REP, status: 'contacted', archived: false, sender_profile_id: null }],
      messages: [{ id: 'm1', organization_id: ORG, lead_id: LEAD, direction: 'outbound', type: 'dm', sent_at: '2026-12-10T10:00:10.000Z' }],
      conversation_states: [{
        id: 'cs1', organization_id: ORG, lead_id: LEAD, stage: 'contacted',
        last_sent_at: '2026-12-10T10:00:00.000Z', last_reply_at: null, followup_count: 0,
        last_sent_message_id: 'm1', commercial_state: {},
      }],
    })
    const scan = await scanConversationStateDrift(fake.client as never, ORG)
    expect(scan.findings[0]?.issues).toContain('stale_timestamps')
  })

  it('never reopens a terminal lead or overwrites its stored memory', async () => {
    const fake = seed()
    await recoverConversationState(fake.client as never, ORG, { apply: true, limit: 50 })
    const lost = fake.tables.conversation_states.find((r) => r.lead_id === '22222222-2222-2222-2222-222222222222')!
    expect(lost.stage).toBe('lost')
    expect(lost.memory).toEqual({ stage: 'lost' })
    const lead = fake.tables.leads.find((l) => l.id === '22222222-2222-2222-2222-222222222222')!
    expect(lead.status).toBe('lost')
  })
})
