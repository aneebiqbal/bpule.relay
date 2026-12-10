import { describe, expect, it, vi } from 'vitest'

/** The composer is the second live writer; prove it runs the canonical guard. */
let composePayload: { message?: string } = {}

vi.mock('@/lib/ai/runtime', () => ({
  generate: vi.fn(async () => ({ data: composePayload, trace: { model: 'mock-model' } })),
}))

import { composeMessage, type ComposeContext } from '@/lib/conversation/composer'
import { emptyMemory } from '@/lib/conversation/types'
import type { LeadDetail } from '@/lib/store/types'

function makeLead(contactName: string): LeadDetail {
  return {
    id: 'lead-1',
    contactName,
    contactTitle: 'CTO',
    company: 'Northwind Cloud',
    canonicalIntelligence: null,
    commercialState: { objective: 'service_opportunity', lastAngle: 'question' },
    tags: [],
    messages: [],
  } as unknown as LeadDetail
}

function makeCtx(lead: LeadDetail): ComposeContext {
  return {
    lead,
    thread: [],
    memory: emptyMemory(),
    profile: null,
    styleCard: {
      contractions: 'sometimes',
      formality: 3,
      sentence_length: 'short',
      punctuation: 'relaxed',
      openers: 'statement',
      emoji_use: 'none',
      greeting: 'Hi Dawood',
      sign_off: '',
      never_words: [],
      preferred_words: [],
      summary: 'Direct, specific, no corporate speak.',
    },
    proof: [],
    edits: [],
  }
}

describe('composer recipient identity guard', () => {
  it('corrects a sender-name greeting produced by the model', async () => {
    composePayload = { message: 'Hi Dawood Pieter, i build web and API products.' }
    const result = await composeMessage(makeCtx(makeLead('Pieter Vanden')), { intent: 'dm' })
    expect(result.text).toBe('Hi Pieter, i build web and API products.')
    expect(result.recipientGreeting.action).toBe('corrected')
    expect(result.recipientGreeting.reason).toBe('wrong_recipient_name')
  })

  it('keeps a shared sender/recipient first name usable', async () => {
    composePayload = { message: 'Hi Dawood, thanks for the reply.' }
    const result = await composeMessage(makeCtx(makeLead('Dawood Raza')), { intent: 'reply' })
    expect(result.text).toBe('Hi Dawood, thanks for the reply.')
    expect(result.recipientGreeting.action).toBe('ok')
  })

  it('never rewrites a recipient name elsewhere in the body', async () => {
    composePayload = { message: "Hi Dawood, I enjoyed Pieter's post on multi-region clusters." }
    const result = await composeMessage(makeCtx(makeLead('Pieter Vanden')), { intent: 'dm' })
    expect(result.text).toBe("Hi Pieter, I enjoyed Pieter's post on multi-region clusters.")
  })
})
