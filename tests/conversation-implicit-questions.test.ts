/**
 * Natural questions typed without a trailing "?" are still questions.
 *
 * Approved policy:
 *  - curiosity / discovery phrasing ("do you have case studies") is recognised;
 *  - a genuine buying cue ("when can you start", "what is your rate") still
 *    reopens commerce;
 *  - a request for an alternative idea ("do you build mobile apps instead")
 *    stays a discovery question, never a buying signal;
 *  - an ambiguous unmarked question that follows a rejection must NOT authorize
 *    renewed outreach — the decline stands for human review;
 *  - opt-outs and explicit declines are unchanged.
 */
import { describe, expect, it } from 'vitest'
import { classifyClientMessage, extractImplicitQuestions, resolveConversationIntent } from '@/lib/conversation/intent'
import { analyzeReply } from '@/lib/relay/conversation-engine'

const ctx = {
  leadId: 'l',
  leadCompany: 'Acme',
  contactName: 'Sam',
  replyText: '',
  priorMessages: [],
  conversationStage: 'replied' as const,
  senderProfileId: null,
}

describe('implicit questions (no "?")', () => {
  it.each([
    'when can you start',
    'could we kick off next week',
    'would you be able to build this',
    'do you have case studies',
    'are you hiring right now',
    'i was wondering if you work with startups',
    'let me know what your timeline looks like',
    'do you build mobile apps instead',
  ])('recognises %s as engagement, not neutral', (text) => {
    expect(['POSITIVE', 'QUESTION']).toContain(classifyClientMessage(text).class)
    expect(extractImplicitQuestions(text).length).toBeGreaterThan(0)
  })

  it('surfaces unmarked questions to answer in the reply analysis', () => {
    const analysis = analyzeReply('Can you send over a couple of case studies', ctx)
    expect(analysis.questions.length).toBeGreaterThan(0)
    expect(analysis.intents).toContain('discovery_question')
    expect(analysis.buyingSignal).toBe(false)
    expect(analysis.nextBestAction).toBe('answer_question')
  })

  it('treats a request for an alternative idea as discovery, not buying', () => {
    const analysis = analyzeReply('do you build mobile apps instead of web apps', ctx)
    expect(analysis.intent).not.toBe('interested')
    expect(analysis.buyingSignal).toBe(false)
    expect(analysis.nextBestAction).toBe('answer_question')
  })

  it('an explicit pricing question after a decline still reopens (client re-engaged)', () => {
    expect(resolveConversationIntent(['not interested', 'Wait, what is your rate?']).declined).toBe(false)
  })

  it('an ambiguous unmarked question after a decline does not authorize outreach', () => {
    for (const text of [
      'can you send a deck',
      'do you have case studies',
      'do you build mobile apps instead',
    ]) {
      const conv = resolveConversationIntent(['not interested', text])
      expect(conv.declined).toBe(true)
      expect(conv.recommendSilence).toBe(true)
      const analysis = analyzeReply(text, ctx)
      expect(analysis.buyingSignal).toBe(false)
    }
  })

  it('a clear proceed cue in a new message still reopens after a decline', () => {
    expect(resolveConversationIntent(['not interested', "actually, let's proceed"]).declined).toBe(false)
  })

  it('preserves opt-outs and explicit declines verbatim', () => {
    for (const text of ['please stop messaging me', 'unsubscribe', 'not interested', 'we are all set']) {
      const result = classifyClientMessage(text)
      expect(result.class).toBe('NEGATIVE')
      expect(result.explicit).toBe(true)
    }
  })
})
