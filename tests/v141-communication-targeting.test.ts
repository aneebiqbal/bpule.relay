/**
 * V14.1 — communication targeting.
 *
 * Two deterministic contracts:
 *
 * 1. First-contact gate. The canonical ContactDecision is the only authority
 *    for "is there a credible reason to write". A SKIP / NO_ACTION / CLOSE
 *    action, a NO_CREDIBLE_REASON reason, or a `messageRecommended: false`
 *    decision must suppress outreach inside the generation path, before any
 *    model call — not only on the draft route that already pre-checks it.
 *
 * 2. Reply next-action priority. The actual conversational need wins: a direct
 *    question is answered before an objection keyword, a technical peer gets a
 *    natural reply with no forced pitch, and a client-stated commercial need
 *    earns evidence-backed value instead of a discovery question.
 *
 * No live model calls: the runtime is mocked, and the gate test asserts the
 * runtime is never reached.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { generateMock } = vi.hoisted(() => ({ generateMock: vi.fn() }))

vi.mock('@/lib/ai/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/runtime')>()
  return { ...actual, generate: generateMock }
})

vi.mock('@/lib/ai/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/config')>()
  return { ...actual, hasProvider: () => true }
})

import { streamDraft, type DraftStreamEvent } from '@/lib/ai/draft-stream'
import type { DraftInput, DraftResult } from '@/lib/ai/draft'
import type { Message, OutreachStrategy, Profile } from '@/lib/domain/types'
import { noContactReason, emptyConversationKnowledge, type ContactAction, type ContactReason } from '@/lib/relay/revenue-strategy'
import {
  analyzeReply,
  buildReplyStrategy,
  chooseConversationMove,
  type ReplyContext,
} from '@/lib/relay/conversation-engine'
import { SCORING_VERSION } from '@/lib/intelligence-v3/versions'

const PROFILE: Profile = {
  id: 'profile-1',
  repId: 'rep-1',
  organizationId: 'org-1',
  platform: 'linkedin',
  label: 'Aneeb',
  profileUrl: null,
  headline: null,
  cvPath: null,
  createdAt: '2026-01-01T00:00:00.000Z',
}

function contact(
  overrides: Partial<{
    reason: ContactReason
    action: ContactAction
    why: string
    messageRecommended: boolean
    noMessageReason: string | null
  }> = {},
) {
  return {
    reason: 'STRONG_FIT' as ContactReason,
    action: 'CONTACT_NOW' as ContactAction,
    why: 'A current, explicit need.',
    messageRecommended: true,
    noMessageReason: null,
    ...overrides,
  }
}

function strategyWith(c: ReturnType<typeof contact>): OutreachStrategy {
  return {
    leadContext: 'Company: Acme. Commercial objective: service_opportunity.',
    safeTrigger: 'They are hiring.',
    probableNeed: 'delivery capacity',
    sender: 'Aneeb',
    relevantProof: [],
    messageGoal: 'CONFIRM_RELEVANCE',
    relationshipStage: 'first_touch',
    channel: 'dm',
    tone: 'direct, specific',
    risk: 'low',
    ctaStrategy: 'one specific question',
    mode: 'relevant_question',
    contact: c,
    messageJob: 'CONFIRM_RELEVANCE',
  }
}

function draftInput(overrides: Partial<DraftInput> = {}): DraftInput {
  return {
    leadId: 'lead-1',
    lead: {
      id: 'lead-1',
      organizationId: 'org-1',
      ownerRepId: 'rep-1',
      company: 'Acme',
      companyKey: 'acme',
      contactName: 'Sam',
      contactTitle: 'CTO',
      url: null,
      rawInput: 'Acme is hiring a senior engineer.',
      signalType: 1,
      signalEvidence: 'We are hiring a senior engineer.',
      verbatimQuote: null,
      score: 70,
      verdict: 'send',
      status: 'new',
      playId: null,
      tags: ['ai'],
      createdAt: '2026-12-01T00:00:00.000Z',
      canonicalScore: 70,
      scoreVersion: SCORING_VERSION,
      scoredAt: new Date().toISOString(),
    },
    extracted: {
      name: 'Sam',
      title: 'CTO',
      company: 'Acme',
      url: null,
      signalType: 1,
      signalEvidence: 'We are hiring a senior engineer.',
      verbatimQuote: null,
      tags: ['ai'],
    },
    score: { total: 70, verdict: 'send', breakdown: [] },
    type: 'dm',
    styleCard: null,
    facts: [],
    plays: [],
    profile: PROFILE,
    strategy: strategyWith(contact()),
    ...overrides,
  }
}

function ctx(replyText: string, priorMessages: Message[] = []): ReplyContext {
  return {
    leadId: 'lead-1',
    leadCompany: 'Acme',
    contactName: 'Sam',
    replyText,
    priorMessages,
    conversationStage: 'replied',
    senderProfileId: 'profile-1',
  }
}

beforeEach(() => {
  generateMock.mockReset()
  generateMock.mockRejectedValue(new Error('the no-reason gate must prevent this call'))
})

describe('V14.1 — first-contact no-reason gate', () => {
  it('reads the canonical ContactReason / ContactAction', () => {
    expect(noContactReason(strategyWith(contact()))).toBeNull()
    expect(noContactReason(null)).toBeNull()

    expect(noContactReason(strategyWith(contact({
      reason: 'NO_CREDIBLE_REASON',
      action: 'SKIP',
      messageRecommended: false,
      noMessageReason: 'No credible reason to contact.',
    })))).toBe('No credible reason to contact.')

    expect(noContactReason(strategyWith(contact({
      action: 'NO_ACTION',
      messageRecommended: true,
      why: 'They declined.',
      noMessageReason: null,
    })))).toBe('They declined.')

    expect(noContactReason(strategyWith(contact({
      action: 'CLOSE',
      messageRecommended: false,
      why: 'Close the loop.',
    })))).toBe('Close the loop.')
  })

  it('suppresses outreach inside streamDraft before any model call', async () => {
    const events: DraftStreamEvent[] = []
    const result: DraftResult = await streamDraft(
      draftInput({
        strategy: strategyWith(contact({
          reason: 'NO_CREDIBLE_REASON',
          action: 'SKIP',
          messageRecommended: false,
          noMessageReason: 'No credible reason to contact. Silence is the correct result.',
        })),
      }),
      (e) => events.push(e),
      null,
      PROFILE,
    )

    expect(result.draftText).toBe('')
    expect(result.passed).toBe(false)
    const block = events.find((e) => e.type === 'generation_block')
    expect(block && block.type === 'generation_block' && block.block.kind).toBe('no_action')
    expect(block && block.type === 'generation_block' && block.block.reason).toMatch(/no credible reason/i)
    // Terminal event so the composer never shows a silent blank (QA RQA-012).
    expect(events.some((e) => e.type === 'done')).toBe(true)
    expect(generateMock).not.toHaveBeenCalled()
  })

  it('lets a credible reason through to generation', async () => {
    generateMock.mockResolvedValue({
      data: {
        draft: 'Hi Sam, noticed the platform work at Acme. What is the hardest part of scaling it right now?',
        test_1_reply_or_delete: true,
        test_1_note: 'specific',
        test_2_not_generic: true,
        test_2_note: 'tied to Acme',
      },
      trace: { costTier: 'tier1', provider: 'mock', estimatedCostUsd: 0 },
    })
    const result = await streamDraft(draftInput(), () => {}, null, PROFILE)
    expect(result.draftText.length).toBeGreaterThan(0)
    expect(generateMock).toHaveBeenCalledTimes(1)
  })
})

describe('V14.1 — reply next-action priority', () => {
  it('answers a direct question before an objection keyword', () => {
    const analysis = analyzeReply('Not sure how this works, can you explain the process?', ctx('Not sure how this works, can you explain the process?'))
    expect(analysis.intents[0]).toBe('objection')
    expect(analysis.knowledge.nextMove).toBe('ANSWER')
    expect(analysis.knowledge.messageJob).toBe('CLARIFY_NEXT_STEP')
  })

  it('gives a client-stated commercial need evidence-backed value', () => {
    const text = 'My biggest challenge is keeping our AI usage cost down.'
    const analysis = analyzeReply(text, ctx(text))
    expect(analysis.objective).toBe('service_opportunity')
    expect(analysis.knowledge.fields.need.status).toBe('known')
    expect(analysis.knowledge.nextMove).toBe('PROVIDE_VALUE')
    expect(analysis.knowledge.messageJob).toBe('ASSESS_OPPORTUNITY')

    const strategy = buildReplyStrategy(analysis, ctx(text), null)
    expect(strategy.messageJob).toBe('ASSESS_OPPORTUNITY')
    expect(strategy.nextMove).toBe('PROVIDE_VALUE')
    expect(strategy.approach).toMatch(/evidence/i)
    expect(strategy.ctaStrategy).not.toBe('None')
  })

  it('gives a technical peer a natural reply with no forced pitch', () => {
    const text = 'We are migrating our dispatch pipeline to Kafka.'
    const analysis = analyzeReply(text, ctx(text))
    expect(analysis.intents[0]).toBe('technical_discussion')
    expect(analysis.objective).toBe('technical_exchange')

    const strategy = buildReplyStrategy(analysis, ctx(text), null)
    expect(strategy.objective).toBe('technical_exchange')
    expect(strategy.ctaStrategy).toMatch(/no (service offer|meeting or proposal ask)/i)
  })

  it('still closes a decline before any value or question', () => {
    const text = 'Not interested.'
    const analysis = analyzeReply(text, ctx(text))
    expect(analysis.knowledge.nextMove).toBe('CLOSE')
    expect(analysis.knowledge.messageJob).toBe('CLOSE_LOOP')

    const strategy = buildReplyStrategy(analysis, ctx(text), null)
    expect(strategy.messageJob).toBe('CLOSE_LOOP')
    expect(strategy.ctaStrategy).toBe('None')
  })

  it('keeps the stated-need move pure in chooseConversationMove', () => {
    const knowledge = emptyConversationKnowledge()
    knowledge.fields.need = { value: 'My biggest challenge is keeping AI usage cost down', status: 'known' }
    expect(chooseConversationMove(
      { intent: 'unclear', questions: [], objections: [], buyingSignal: false },
      knowledge,
    )).toEqual({ move: 'PROVIDE_VALUE', job: 'PROVIDE_PROOF' })

    // A decline stored in the need field is not a stated need.
    knowledge.fields.need = { value: 'They are not interested right now', status: 'known' }
    expect(chooseConversationMove(
      { intent: 'not_interested', questions: [], objections: [], buyingSignal: false },
      knowledge,
    ).move).toBe('CLOSE')
  })
})
