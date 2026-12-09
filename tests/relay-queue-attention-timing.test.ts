/**
 * ATTENTION TIMING
 *
 * Today's "Do this next", the /tasks overdue rules and the follow-up schedule
 * all read a task's `createdAt` as the moment the wait started. These tests pin
 * that the queue engine uses the real conversation event — the reply, the last
 * send, the connection acceptance — and never the lead's creation date.
 */
import { describe, expect, it } from 'vitest'
import { buildRelayQueue } from '@/lib/relay/queue-engine'
import { rankNextActions } from '@/lib/relay/next-best-action'
import type { Lead, Message } from '@/lib/domain/types'
import type { ConversationState, QueueData } from '@/lib/domain/types'

const DAY = 24 * 60 * 60 * 1000

function lead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: 'lead-1',
    organizationId: 'org-1',
    ownerRepId: 'rep-1',
    company: 'Acme',
    companyKey: 'acme',
    contactName: 'Sara',
    contactTitle: 'CTO',
    url: null,
    rawInput: null,
    signalType: null,
    signalEvidence: null,
    verbatimQuote: null,
    score: null,
    verdict: 'send',
    status: 'new',
    playId: null,
    tags: [],
    direction: 'outbound',
    source: 'linkedin',
    inboundMessage: null,
    senderProfileId: null,
    connectionAcceptedAt: null,
    lockedUntil: null,
    lockedReason: null,
    archived: false,
    archivedAt: null,
    createdAt: new Date(Date.now() - 30 * DAY).toISOString(),
    canonicalScore: 80,
    ...overrides,
  } as Lead
}

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    organizationId: 'org-1',
    leadId: 'lead-1',
    repId: 'rep-1',
    type: 'dm',
    draftText: null,
    sentText: 'Hello',
    sentAt: new Date().toISOString(),
    modelUsed: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  } as Message
}

function queueData(leads: Lead[]): QueueData {
  return {
    todaySends: 0,
    dailyLimit: 20,
    queue: leads.filter((l) => l.status === 'new' || l.status === 'contacted'),
    replies: leads.filter((l) => l.status === 'replied'),
  } as QueueData
}

function build(
  leads: Lead[],
  messagesByLead = new Map<string, Message[]>(),
  followupsDue: Array<{ lead: Lead; daysSinceContact: number }> = [],
) {
  return buildRelayQueue({
    roleContext: { role: 'bd', repId: 'rep-1', repName: 'Rep', organizationId: 'org-1', organizationName: 'Org' } as never,
    queueData: queueData(leads),
    followupsDue,
    upwork: { queue: [], todayApplies: 0 } as never,
    conversations: new Map<string, ConversationState>(),
    messagesByLead,
    messagesByJob: new Map(),
    assignedProfiles: [],
    allLeads: [],
  })
}

describe('reply timing', () => {
  it('measures the wait from the inbound reply, not the lead creation date', () => {
    const repliedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    const queue = build(
      [lead({ status: 'replied', createdAt: new Date(Date.now() - 30 * DAY).toISOString() })],
      new Map([['lead-1', [message({ direction: 'inbound', sentText: 'Interested!', sentAt: repliedAt, createdAt: repliedAt })]]]),
    )
    const task = queue.tasks.find((t) => t.kind === 'reply_needed')
    expect(task).toBeTruthy()
    expect(task!.createdAt).toBe(repliedAt)
  })

  it('ranks the older reply first', () => {
    const older = new Date(Date.now() - 2 * DAY).toISOString()
    const newer = new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString()
    const queue = build(
      [
        lead({ id: 'lead-old', company: 'Old', companyKey: 'old', status: 'replied' }),
        lead({ id: 'lead-new', company: 'New', companyKey: 'new', status: 'replied' }),
      ],
      new Map([
        ['lead-old', [message({ id: 'm-old', leadId: 'lead-old', direction: 'inbound', sentText: 'Hi', sentAt: older, createdAt: older })]],
        ['lead-new', [message({ id: 'm-new', leadId: 'lead-new', direction: 'inbound', sentText: 'Hi', sentAt: newer, createdAt: newer })]],
      ]),
    )
    const actions = rankNextActions({ queue, leads: [], messagesByLead: new Map() })
    expect(actions.map((a) => a.leadId)).toEqual(['lead-old', 'lead-new'])
  })
})

describe('follow-up timing', () => {
  it('measures the wait from the last outbound send', () => {
    const sentAt = new Date(Date.now() - 5 * DAY).toISOString()
    const queue = build(
      [lead({ status: 'contacted', createdAt: new Date(Date.now() - 30 * DAY).toISOString() })],
      new Map([['lead-1', [message({ type: 'dm', sentAt, createdAt: sentAt })]]]),
      [{ lead: lead({ status: 'contacted' }), daysSinceContact: 5 }],
    )
    const task = queue.tasks.find((t) => t.kind === 'followup_due')
    expect(task).toBeTruthy()
    expect(task!.createdAt).toBe(sentAt)
  })
})

describe('connection message timing', () => {
  it('measures the wait from the connection acceptance', () => {
    const acceptedAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
    const sentAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    const queue = build(
      [lead({
        status: 'contacted',
        lockedReason: 'connection_note_sent',
        lockedUntil: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
        connectionAcceptedAt: acceptedAt,
      })],
      new Map([['lead-1', [message({ type: 'connection', sentAt, createdAt: sentAt })]]]),
    )
    const task = queue.tasks.find((t) => t.kind === 'connection_dm_due')
    expect(task).toBeTruthy()
    expect(task!.createdAt).toBe(acceptedAt)
  })
})

describe('cold-lead timing', () => {
  it('does not call a recently-contacted lead cold just because the lead is old', () => {
    const recentSend = new Date(Date.now() - 1 * DAY).toISOString()
    const queue = build(
      [lead({ id: 'lead-a', status: 'contacted', createdAt: new Date(Date.now() - 30 * DAY).toISOString() })],
      new Map([['lead-a', [message({ id: 'm-a', leadId: 'lead-a', sentAt: recentSend, createdAt: recentSend })]]]),
    )
    expect(queue.tasks.some((t) => t.entityId === 'lead-a' && t.kind === 'lead_going_cold')).toBe(false)
  })

  it('calls a lead cold from the last send, not from its creation date', () => {
    const staleSend = new Date(Date.now() - 20 * DAY).toISOString()
    const queue = build(
      [lead({ id: 'lead-b', status: 'contacted', createdAt: new Date(Date.now() - 2 * DAY).toISOString() })],
      new Map([['lead-b', [message({ id: 'm-b', leadId: 'lead-b', sentAt: staleSend, createdAt: staleSend })]]]),
    )
    const task = queue.tasks.find((t) => t.entityId === 'lead-b' && t.kind === 'lead_going_cold')
    expect(task).toBeTruthy()
    expect(task!.whatHappened).toMatch(/20 days/)
    expect(task!.createdAt).toBe(staleSend)
  })
})
