/**
 * V14.1 opportunity recovery — canonical projection.
 *
 * Fixtures are real-shaped but sanitized: real lead UUIDs, initials for people,
 * and paraphrased or generic (never identifying) message text. They prove the
 * six product behaviours the recovery queue exists for.
 */
import { describe, expect, it } from 'vitest'
import {
  buildRecoveryQueue,
  type RecoveryInput,
  type RecoveryLead,
  type RecoveryMessage,
  type RecoveryOpportunity,
} from '@/lib/opportunities/recovery'

const NOW = '2026-12-11T12:00:00.000Z'
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

// Real lead UUIDs (retained so the queue is actionable); people are initials.
const MEETING_LEAD = '82e776e8-c9c2-49f5-85a4-1318ab3513ba' // S.S.
const SONICVOX_LEAD = '8ac22688-e4cc-44e9-b881-8248d83a9532' // K.W.
const TONY_LEAD = 'f8e32136-f5e4-4764-8582-8d0dbe6a7beb' // T.R.
const AHMED_LEAD = 'f714ba0e-4214-47c0-928a-8ec998e94de8' // A.F.
const DECLINED_LEAD = '84185fdb-6ced-4eff-9950-19287a495d01' // M.R.
const SUPPRESSED_LEAD = '511cc9ce-528c-41ee-b9a0-a6d5e633a510' // P.P.

function lead(overrides: Partial<RecoveryLead> = {}): RecoveryLead {
  return {
    id: 'lead-1',
    ownerRepId: 'rep-1',
    status: 'replied',
    company: 'Acme',
    contactName: 'A.B.',
    direction: 'inbound',
    archived: false,
    ...overrides,
  }
}

function message(
  id: string,
  leadId: string,
  direction: 'inbound' | 'outbound',
  sentText: string,
  sentAt: string,
): RecoveryMessage {
  return { id, leadId, direction, sentText, sentAt, createdAt: sentAt }
}

function build(leads: RecoveryLead[], messages: RecoveryMessage[], extra: Partial<RecoveryInput> = {}) {
  return buildRecoveryQueue({ leads, messages, now: NOW, ...extra })
}

function byLead(queue: RecoveryOpportunity[], leadId: string) {
  return queue.filter((row) => row.leadId === leadId)
}

describe('V14.1 recovery — meeting requests', () => {
  it('turns a fresh meeting request into urgent coordination', () => {
    const sentAt = new Date(new Date(NOW).getTime() - 2 * HOUR).toISOString()
    const queue = build(
      [lead({ id: MEETING_LEAD, ownerRepId: 'rep-9' })],
      [message('msg-meeting-live', MEETING_LEAD, 'inbound', 'Can we meet tomorrow at noon? Let me know what works.', sentAt)],
    )

    const [row] = byLead(queue, MEETING_LEAD)
    expect(row.signal).toBe('MEETING_REQUEST')
    expect(row.recommendedAction).toBe('COORDINATE_MEETING')
    expect(row.urgency).toBe('URGENT')
    expect(row.review).toBeNull()
    expect(row.mayBeExpired).toBe(false)
    expect(row.assignedBd).toBe('rep-9')
    expect(row.originalEventAt).toBe(sentAt)
    expect(row.evidence?.messageId).toBe('msg-meeting-live')
    expect(row.evidence?.quote).toContain('meet')
    expect(row.currentRelevance).toBe('CURRENT')
  })

  it('makes an expired meeting request a review entry, not a reopen', () => {
    const sentAt = new Date(new Date(NOW).getTime() - 4 * DAY).toISOString()
    const queue = build(
      [lead({ id: MEETING_LEAD })],
      [message('msg-meeting-old', MEETING_LEAD, 'inbound', 'Can we meet tomorrow at noon?', sentAt)],
    )

    const rows = byLead(queue, MEETING_LEAD)
    expect(rows).toHaveLength(1)
    expect(rows[0].review).toBe('EXPIRED')
    expect(rows[0].recommendedAction).toBe('REVIEW_ONLY')
    expect(rows[0].mayBeExpired).toBe(true)
    expect(rows.filter((row) => row.recommendedAction !== 'REVIEW_ONLY')).toEqual([])
  })

  it('does not expire an untimed "next week" meeting request', () => {
    const sentAt = new Date(new Date(NOW).getTime() - 4 * DAY).toISOString()
    const queue = build(
      [lead({ id: MEETING_LEAD })],
      [message('msg-meeting-next-week', MEETING_LEAD, 'inbound', 'Can we meet next week?', sentAt)],
    )

    const [row] = byLead(queue, MEETING_LEAD)
    expect(row.review).toBeNull()
    expect(row.signal).toBe('MEETING_REQUEST')
    expect(row.recommendedAction).toBe('COORDINATE_MEETING')
  })

  it('sorts an explicit meeting request above a direct commercial need', () => {
    const queue = build(
      [
        lead({ id: MEETING_LEAD }),
        lead({ id: TONY_LEAD, company: 'Stealth' }),
      ],
      [
        message('m-tony', TONY_LEAD, 'inbound', 'My biggest challenge is keeping the AI usage cost down.', new Date(new Date(NOW).getTime() - HOUR).toISOString()),
        message('m-meet', MEETING_LEAD, 'inbound', 'Can we meet tomorrow at noon?', new Date(new Date(NOW).getTime() - 2 * HOUR).toISOString()),
      ],
    )

    expect(queue[0].leadId).toBe(MEETING_LEAD)
    expect(queue[0].signal).toBe('MEETING_REQUEST')
  })
})

describe('V14.1 recovery — channel preference', () => {
  it('honours the K.W. channel preference over a rate question', () => {
    const at = new Date(new Date(NOW).getTime() - 2 * DAY).toISOString()
    const queue = build(
      [lead({ id: SONICVOX_LEAD, company: 'SonicVox', ownerRepId: 'rep-2' })],
      [
        message('msg-sonic-rate', SONICVOX_LEAD, 'inbound', "What's your monthly rate?", at),
        message('msg-sonic-channel', SONICVOX_LEAD, 'inbound', "Don't reply on LinkedIn — reply through my personal email.", at),
        message('msg-sonic-sent', SONICVOX_LEAD, 'outbound', 'Thanks — details follow.', new Date(new Date(at).getTime() + HOUR).toISOString()),
      ],
    )

    const [row] = byLead(queue, SONICVOX_LEAD)
    expect(row.signal).toBe('CHANNEL_PREFERENCE')
    expect(row.channel).toBe('email')
    expect(row.recommendedAction).toBe('REPLY_ON_PREFERRED_CHANNEL')
    expect(row.communicationPermission).toBe('permitted')
    expect(row.evidence?.messageId).toBe('msg-sonic-channel')
  })
})

describe('V14.1 recovery — stated problem', () => {
  it('backs the T.R. stated problem with an evidence-backed assessment', () => {
    const queue = build(
      [lead({ id: TONY_LEAD, company: 'Stealth Startup', ownerRepId: 'rep-1' })],
      [
        message('msg-tony-problem', TONY_LEAD, 'inbound', "It's completely solo right now; my biggest challenge is keeping the AI usage cost down.", new Date(new Date(NOW).getTime() - DAY).toISOString()),
      ],
    )

    const [row] = byLead(queue, TONY_LEAD)
    expect(row.signal).toBe('STATED_PROBLEM')
    expect(row.recommendedAction).toBe('PREPARE_ASSESSMENT')
    expect(row.evidence?.messageId).toBe('msg-tony-problem')
    expect(row.evidence?.quote).toContain('challenge')
    expect(row.review).toBeNull()
  })
})

describe('V14.1 recovery — protection', () => {
  it('emits a review entry only for a declined lead', () => {
    const queue = build(
      [lead({ id: DECLINED_LEAD, company: 'Ravstacks' })],
      [message('msg-declined', DECLINED_LEAD, 'inbound', 'No thank you', new Date(new Date(NOW).getTime() - 3 * DAY).toISOString())],
    )

    const rows = byLead(queue, DECLINED_LEAD)
    expect(rows).toHaveLength(1)
    expect(rows[0].review).toBe('DO_NOT_REOPEN')
    expect(rows[0].recommendedAction).toBe('REVIEW_ONLY')
    expect(rows.filter((row) => row.recommendedAction !== 'REVIEW_ONLY')).toEqual([])
  })

  it('never emits an action for a suppressed lead, even with a live signal', () => {
    const queue = build(
      [lead({ id: SUPPRESSED_LEAD, company: 'RENUVAIT' })],
      [message('msg-supp-meeting', SUPPRESSED_LEAD, 'inbound', 'Can we meet tomorrow at noon?', new Date(new Date(NOW).getTime() - HOUR).toISOString())],
      { suppressedLeadIds: new Set([SUPPRESSED_LEAD]) },
    )

    const rows = byLead(queue, SUPPRESSED_LEAD)
    expect(rows).toHaveLength(1)
    expect(rows[0].review).toBe('DO_NOT_REOPEN')
    expect(rows[0].communicationPermission).toBe('opted_out')
    expect(rows.filter((row) => row.recommendedAction !== 'REVIEW_ONLY')).toEqual([])
  })

  it('never emits an action for a terminal lead', () => {
    const queue = build(
      [lead({ id: SUPPRESSED_LEAD, status: 'lost' })],
      [message('msg-lost', SUPPRESSED_LEAD, 'inbound', "I don't see a need right now", new Date(new Date(NOW).getTime() - 5 * DAY).toISOString())],
    )

    const rows = byLead(queue, SUPPRESSED_LEAD)
    expect(rows).toHaveLength(1)
    expect(rows[0].review).toBe('DO_NOT_REOPEN')
    expect(rows[0].communicationPermission).toBe('blocked')
  })
})

describe('V14.1 recovery — unanswered answer', () => {
  it('turns the A.F. unanswered answer into a reply action', () => {
    const askedAt = new Date(new Date(NOW).getTime() - 2 * DAY).toISOString()
    const answerAt = new Date(new Date(NOW).getTime() - 2 * DAY + HOUR).toISOString()
    const queue = build(
      [lead({ id: AHMED_LEAD, company: 'Sfax', ownerRepId: 'rep-3' })],
      [
        message('msg-ahmed-ask', AHMED_LEAD, 'outbound', 'Is most of your current work custom development?', askedAt),
        message('msg-ahmed-answer', AHMED_LEAD, 'inbound', 'Integration', answerAt),
      ],
    )

    const [row] = byLead(queue, AHMED_LEAD)
    expect(row.signal).toBe('UNANSWERED_QUESTION')
    expect(row.recommendedAction).toBe('REPLY')
    expect(row.urgency).toBe('HIGH')
    expect(row.review).toBeNull()
    expect(row.originalEventAt).toBe(answerAt)
    expect(row.evidence?.messageId).toBe('msg-ahmed-answer')
    expect(row.assignedBd).toBe('rep-3')
  })
})
