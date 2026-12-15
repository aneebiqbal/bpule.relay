/**
 * Canonical outreach eligibility — a confirmed negative commercial intent must
 * never be presented as an actionable follow-up, while a deferral, a reopened
 * question and an ambiguous reply stay distinct.
 */
import { describe, expect, it } from 'vitest'
import { deriveConversationRow } from '@/lib/operations/conversations'
import { resolveConversationIntent } from '@/lib/conversation/intent'
import { determineFollowup } from '@/lib/relay/followup-engine'
import { leadClosedForOutreach } from '@/lib/relay/queue-engine'
import type { Lead, Message } from '@/lib/domain/types'

const NOW = Date.parse('2026-12-15T12:00:00Z')
const LAST_OUT = '2026-12-01T12:00:00.000Z' // 14 days: the 3-day cadence has elapsed

function derive(clientMessages: string[], lastReplyAt: string | null = null) {
  return deriveConversationRow(
    { id: 'l1', contactName: 'Sam', company: 'Acme', companyKey: 'acme', ownerRepId: 'r1', profileName: null, status: 'contacted' },
    {
      stage: 'contacted',
      lastSentAt: LAST_OUT,
      lastReplyAt,
      nextFollowupAt: null,
      followupCount: 0,
      wonAt: null,
      lostAt: null,
    },
    'Rep',
    NOW,
    resolveConversationIntent(clientMessages),
  )
}

const msg = (over: Partial<Message> & { direction: 'inbound' | 'outbound'; sentText: string }): Message => ({
  id: 'm1', organizationId: 'org', leadId: 'l', repId: 'r', type: 'reply',
  draftText: null, sentAt: '2026-12-01T12:00:00.000Z', modelUsed: null, createdAt: '2026-12-01',
  ...over,
} as Message)

const lead = { id: 'l', status: 'contacted' } as Lead

describe('outreach eligibility at the presentation boundary', () => {
  it('a confirmed decline is closed, never follow_up_due', () => {
    const row = derive(['Not interested, thanks for asking'])
    expect(row?.state).toBe('closed')
    expect(row?.nextAction).toBe('None')
  })

  it('an explicit opt-out is closed', () => {
    expect(derive(['Please stop messaging me'])?.state).toBe('closed')
  })

  it('a deferral is not actionable but stays visible as waiting', () => {
    const row = derive(['Not now, maybe later'])
    expect(row?.state).not.toBe('follow_up_due')
    expect(row?.state).toBe('waiting_on_prospect')
  })

  it('a later genuine question reopens the thread', () => {
    const row = derive(['Not interested', 'Wait, what is your rate?'])
    expect(row?.state).toBe('follow_up_due')
  })

  it('an ambiguous reply stays actionable', () => {
    expect(derive(['Thanks, will get back to you'])?.state).toBe('follow_up_due')
    expect(derive([])?.state).toBe('follow_up_due')
  })

  it('a decline the rep then answered is still closed', () => {
    // The rep sent after the refusal: the last outbound is newer, so without the
    // intent authority this would read as a due follow-up.
    const row = derive(['Not interested, thanks for asking'], '2026-12-02T12:00:00.000Z')
    expect(row?.state).toBe('closed')
  })
})

describe('outreach eligibility at the action boundary', () => {
  it('leadClosedForOutreach distinguishes decline, opt-out, deferral and reopen', () => {
    const closed = (texts: string[]) => leadClosedForOutreach(lead, texts.map((t) => msg({ direction: 'inbound', sentText: t })))
    expect(closed(['Not interested'])).toBe(true)
    expect(closed(['Please stop messaging me'])).toBe(true)
    expect(closed(['Not now, maybe later'])).toBe(true)
    expect(closed(['Not interested', 'Wait, what is your rate?'])).toBe(false)
    expect(closed([])).toBe(false)
  })

  it('determineFollowup refuses a deferral as well as a decline', () => {
    const base = {
      lead,
      conversationStage: 'replied',
      senderProfileId: null,
      followupCount: 0,
      lastSentAt: LAST_OUT,
      lastReplyAt: null,
      now: new Date(NOW),
    }
    const declined = determineFollowup({
      ...base,
      priorMessages: [msg({ direction: 'inbound', sentText: 'Not interested' })],
    })
    expect(declined.shouldFollowUp).toBe(false)
    const deferred = determineFollowup({
      ...base,
      priorMessages: [msg({ direction: 'inbound', sentText: 'Not now, maybe later' })],
    })
    expect(deferred.shouldFollowUp).toBe(false)
    expect(deferred.waitReason).toMatch(/talk later/i)
  })
})
