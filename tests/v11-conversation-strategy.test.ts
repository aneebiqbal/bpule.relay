import { describe, expect, it } from 'vitest'
import {
  analyzeReply,
  buildReplyStrategy,
  objectiveFromThread,
  selectReplyObjective,
  type ReplyContext,
} from '@/lib/relay/conversation-engine'
import {
  classifyClientMessage,
  extractAlreadyAskedTopics,
  extractDeferralHorizon,
  resolveConversationIntent,
} from '@/lib/conversation/intent'
import { assessRelationship } from '@/lib/sales/relationship-intelligence'
import {
  buildRevenueStrategy,
  emptyConversationKnowledge,
  shouldSuppressDraft,
  shouldWriteMessage,
  type StrategySource,
} from '@/lib/relay/revenue-strategy'
import type { Message, OutreachStrategy } from '@/lib/domain/types'

function msg(overrides: Partial<Message>): Message {
  return {
    id: crypto.randomUUID(),
    organizationId: 'org-1',
    leadId: 'lead-1',
    repId: 'rep-1',
    type: 'dm',
    draftText: null,
    sentText: '',
    sentAt: '2026-01-01T00:00:00Z',
    modelUsed: null,
    direction: 'outbound',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function outbound(text: string): Message {
  return msg({ direction: 'outbound', sentText: text })
}

function inbound(text: string, at = '2026-01-02T00:00:00Z'): Message {
  return msg({ direction: 'inbound', sentText: text, sentAt: at })
}

function ctx(replyText: string, priorMessages: Message[] = []): ReplyContext {
  return {
    leadId: 'lead-1',
    leadCompany: 'Acme',
    contactName: 'Alex',
    replyText,
    priorMessages,
    conversationStage: 'replied',
    senderProfileId: null,
  }
}

function makeSource(overrides: Partial<StrategySource> = {}): StrategySource {
  return {
    name: 'Alex',
    title: 'CTO',
    company: 'Acme',
    qualification: null,
    relationship: 'UNKNOWN',
    businessModel: 'UNKNOWN',
    recruiterProfile: false,
    externalNeed: false,
    canonicalScore: null,
    extractionCompleteness: null,
    opportunitySignals: [],
    urgency: 'unknown',
    explicitProblems: [],
    hiringSignals: [],
    technicalSignals: [],
    recentPosts: [],
    opportunityDescription: null,
    opportunityTrigger: null,
    probableNeed: null,
    unknowns: [],
    risks: [],
    evidenceLedger: [],
    hardNegatives: [],
    dimensionPoints: {},
    rawText: null,
    signalType: null,
    signalEvidence: null,
    verbatimQuote: null,
    tags: [],
    relationshipStage: 'reply',
    channel: 'reply',
    alreadyShared: [],
    thingsNotToClaim: [],
    conversation: null,
    priorFollowupCount: 0,
    connectionAccepted: true,
    ...overrides,
  } as StrategySource
}

describe('V11 — context-aware reply taxonomy', () => {
  it('"Integration" is a short answer to a prior question, not a pitch signal', () => {
    const prior = [outbound('Do you integrate with Salesforce?')]
    const analysis = analyzeReply('Integration', ctx('Integration', prior))
    expect(analysis.intents[0]).toBe('short_answer')
    expect(analysis.intents).toContain('technical_discussion')
    expect(analysis.buyingSignal).toBe(false)
    expect(analysis.knowledge.nextMove).toBe('ANSWER')
  })

  it('a buying signal outranks a short answer', () => {
    const prior = [outbound('Do you integrate with Salesforce?')]
    const analysis = analyzeReply("Integration is exactly what we need — let's proceed.", ctx('Integration is exactly what we need — let\'s proceed.', prior))
    expect(analysis.intents[0]).toBe('interest')
    expect(analysis.buyingSignal).toBe(true)
  })

  it('"I have an army of Claudes" = in-house capability + humor', () => {
    const analysis = analyzeReply('I have an army of Claudes already.', ctx('I have an army of Claudes already.'))
    expect(analysis.intents).toContain('in_house_capability')
    expect(analysis.intents).toContain('humor')
    expect(analysis.intents[0]).toBe('in_house_capability')

    const strategy = buildReplyStrategy(analysis, ctx('I have an army of Claudes already.'), null)
    expect(strategy.objective).toBe('future_relationship')
    expect(strategy.ctaStrategy).toBe('None')
    // A silent objective: acknowledge/hold only — never a service pitch.
    expect(strategy.messageJob).toBe('CLOSE_LOOP')
  })
})

describe('V11 — no pitch after decline, closure or opt-out', () => {
  it('a decline becomes a closure objective and never re-opens', () => {
    const analysis = analyzeReply('Not interested.', ctx('Not interested.'))
    expect(analysis.intents[0]).toBe('service_decline')
    expect(analysis.intent).toBe('not_interested')
    expect(analysis.objective).toBe('respectful_closure')

    const strategy = buildReplyStrategy(analysis, ctx('Not interested.'), null)
    expect(strategy.goal).toMatch(/close/i)
    expect(strategy.ctaStrategy).toBe('None')
    expect(strategy.messageJob).toBe('CLOSE_LOOP')

    const revenue = buildRevenueStrategy(makeSource(), { objective: analysis.objective })
    expect(revenue.contact.action).toBe('CLOSE')
    expect(revenue.messagingPolicy).toBe('CLOSURE')
    expect(shouldWriteMessage(revenue)).toBe(false)
    expect(shouldSuppressDraft(revenue)).toBe(true)
  })

  it('a decline stays sticky through a polite goodbye', () => {
    const prior = [inbound('Not interested.')]
    const analysis = analyzeReply('ok bye', ctx('ok bye', prior))
    expect(['service_decline', 'closure']).toContain(analysis.intents[0])
    expect(analysis.knowledge.nextMove).toBe('CLOSE')
  })

  it('an opt-out blocks all outreach', () => {
    const analysis = analyzeReply('Please stop messaging me.', ctx('Please stop messaging me.'))
    expect(analysis.intents[0]).toBe('opt_out')
    expect(analysis.objective).toBe('no_action')

    const revenue = buildRevenueStrategy(makeSource(), { objective: analysis.objective })
    expect(revenue.contact.action).toBe('NO_ACTION')
    expect(revenue.messagingPolicy).toBe('NO_ACTION')
    expect(shouldSuppressDraft(revenue)).toBe(true)
  })

  it('a prior silence decision yields to a clear reopen, but not to an ack', () => {
    const interested = analyzeReply('Tell me more about this.', ctx('Tell me more about this.'))
    const priorStrategy = {
      messageJob: 'CLOSE_LOOP',
      contact: {
        reason: 'RELATIONSHIP_CONTEXT' as const,
        action: 'NO_ACTION' as const,
        why: 'They declined.',
        messageRecommended: false,
        noMessageReason: 'They declined.',
      },
    } as OutreachStrategy

    const reopened = buildReplyStrategy(interested, ctx('Tell me more about this.'), priorStrategy)
    expect(reopened.messageJob).toBe('DISCOVER_NEED')
    expect(reopened.ctaStrategy).not.toBe('None')

    const humor = analyzeReply('lol, nice try.', ctx('lol, nice try.'))
    const held = buildReplyStrategy(humor, ctx('lol, nice try.'), priorStrategy)
    expect(held.messageJob).toBe('CLOSE_LOOP')
    expect(held.nextMove).toBe('CLOSE')
    expect(held.ctaStrategy).toBe('None')
  })
})

describe('V11 — objective selection', () => {
  it('maps each primary meaning to exactly one objective', () => {
    expect(selectReplyObjective('opt_out')).toBe('no_action')
    expect(selectReplyObjective('service_decline')).toBe('respectful_closure')
    expect(selectReplyObjective('closure')).toBe('respectful_closure')
    expect(selectReplyObjective('deferral')).toBe('future_relationship')
    expect(selectReplyObjective('in_house_capability')).toBe('future_relationship')
    expect(selectReplyObjective('existing_provider')).toBe('future_relationship')
    expect(selectReplyObjective('technical_discussion')).toBe('technical_exchange')
    expect(selectReplyObjective('partnership')).toBe('peer_partnership')
    expect(selectReplyObjective('referral')).toBe('referral')
    expect(selectReplyObjective('interest')).toBe('service_opportunity')
  })

  it('relationship objectives still allow one reply, but never a service pitch', () => {
    const revenue = buildRevenueStrategy(makeSource(), { objective: 'technical_exchange' })
    expect(shouldWriteMessage(revenue)).toBe(true)
    expect(revenue.messageJob).toBe('CLARIFY_NEXT_STEP')
    expect(revenue.contact.noMessageReason).toBeNull()
  })

  it('deterministic selection when no objective is passed', () => {
    const conversation = emptyConversationKnowledge()
    conversation.objective = 'no_action'
    const revenue = buildRevenueStrategy(makeSource({ conversation }))
    expect(revenue.objective).toBe('no_action')
    expect(shouldSuppressDraft(revenue)).toBe(true)

    const open = buildRevenueStrategy(makeSource({ conversation: emptyConversationKnowledge() }))
    expect(open.objective).toBeNull()
  })

  it('a prior decline/opt-out/deferral suppresses a later follow-up', () => {
    expect(objectiveFromThread(resolveConversationIntent(['Not interested.']))).toBe('respectful_closure')
    expect(objectiveFromThread(resolveConversationIntent(['Stop emailing me.']))).toBe('no_action')
    expect(objectiveFromThread(resolveConversationIntent(['Not right now, next quarter.']))).toBe('future_relationship')
    expect(objectiveFromThread(resolveConversationIntent(['Sounds good, send details']))).toBeNull()

    const followup = makeSource({ relationshipStage: 'followup', channel: 'followup' })
    const revenue = buildRevenueStrategy(followup, { objective: 'respectful_closure' })
    expect(shouldSuppressDraft(revenue)).toBe(true)
  })
})

describe('V11 — deferral timing and stickiness', () => {
  it('extracts the horizon from a deferral reply', () => {
    const analysis = analyzeReply("Let's revisit next quarter.", ctx("Let's revisit next quarter."))
    expect(analysis.intents[0]).toBe('deferral')
    expect(analysis.deferralHorizon).toBe('next quarter')
    expect(analysis.knowledge.fields.timeline.value).toBe('next quarter')

    expect(extractDeferralHorizon('Maybe in Q2.')).toBe('q2')
    expect(extractDeferralHorizon('Talk later.')).toBeNull()
  })

  it('keeps DEFERRED sticky until a positive/question reopens', () => {
    const deferred = resolveConversationIntent(['Not right now, maybe next quarter.'])
    expect(deferred.deferred).toBe(true)
    expect(deferred.deferralHorizon).toBe('next quarter')

    const ackKeepsIt = resolveConversationIntent(['Not right now, maybe next quarter.', 'ok thanks'])
    expect(ackKeepsIt.deferred).toBe(true)

    const reopened = resolveConversationIntent(['Not right now, maybe next quarter.', 'Actually, send me the details'])
    expect(reopened.deferred).toBe(false)
  })
})

describe('V12 — closure and referral coverage', () => {
  it('reads a paused/deprioritized engagement as a decline, not interest', () => {
    for (const text of [
      'We decided to pause all external work. Thanks anyway.',
      'We went in a different direction. No follow-ups please.',
      'We have put the project on hold.',
      'We have deprioritized this for now.',
    ]) {
      const intent = resolveConversationIntent([text])
      expect(intent.declined || intent.class === 'CLOSED', text).toBe(true)
    }
  })

  it('a decline that offers a referral is a referral, not a rejection', () => {
    const intent = resolveConversationIntent([
      'Not for us, but my co-founder brother runs a fleet company — I can intro you.',
    ])
    expect(intent.class).not.toBe('NEGATIVE')
    expect(intent.declined).toBe(false)
  })

  it('a referral does not suppress a reply', () => {
    expect(classifyClientMessage('Not for us, but I can intro you to my brother.').intent).toBe('referral')
    expect(objectiveFromThread(resolveConversationIntent([
      'Not for us, but I can intro you to my brother.',
    ]))).not.toBe('no_action')
  })
})

describe('V12.1 — recommended objective and silence', () => {
  it('a refusal recommends respectful closure and silence', () => {
    const intent = resolveConversationIntent(['Not interested.'])
    expect(intent.recommendedObjective).toBe('respectful_closure')
    expect(intent.recommendSilence).toBe(true)
  })

  it('a refusal with a referral recommends the referral objective', () => {
    const intent = resolveConversationIntent(['Not for us, but I can intro you to my brother.'])
    expect(intent.recommendedObjective).toBe('referral')
    expect(intent.recommendSilence).toBe(false)
  })

  it('a deferral keeps the door open on timing (not now)', () => {
    const intent = resolveConversationIntent(['Not right now, maybe next quarter.'])
    expect(intent.class).toBe('DEFERRED')
    expect(intent.recommendedObjective).toBe('future_relationship')
    expect(intent.recommendSilence).toBe(true)

    const relationship = assessRelationship({
      leadStatus: 'replied',
      intent,
      decidingText: intent.decidingText,
    })
    expect(relationship.responseIntent).toBe('not_now')
  })

  it('a question is discovery, not silence', () => {
    const intent = resolveConversationIntent(['What does your process look like?'])
    expect(intent.recommendedObjective).toBe('service_opportunity')
    expect(intent.recommendSilence).toBe(false)
  })

  it('an opt-out overrides the objective and stays silent', () => {
    const intent = resolveConversationIntent(['Please stop messaging me.'])
    expect(intent.recommendedObjective).toBe('no_action')
    expect(intent.recommendSilence).toBe(true)
  })

  it('extracts already-asked topics so next action can skip them', () => {
    expect(extractAlreadyAskedTopics([
      "What's your pricing?",
      'Do you integrate with Salesforce?',
    ])).toEqual(['pricing', 'tech_stack'])
  })
})
