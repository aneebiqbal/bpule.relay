/**
 * V12.1 — communication modes.
 *
 * Personal mode carries no predetermined pitch; commercial mode requires an
 * explicit, approved objective. 'auto' resolves to one of them, and neither
 * suppression nor an opt-out is ever overridden by a mode.
 */
import { describe, expect, it } from 'vitest'
import { resolveConversationIntent } from '@/lib/conversation/intent'
import {
  recommendCommunicationMode,
  type CommunicationModeInput,
} from '@/lib/sales/relationship-intelligence'

function intentFor(text: string) {
  return resolveConversationIntent([text])
}

function recommend(over: Partial<CommunicationModeInput> & Pick<CommunicationModeInput, 'objective'>) {
  return recommendCommunicationMode({ intent: intentFor('Send me the details.'), ...over })
}

describe('V12.1 — communication mode resolution', () => {
  it('resolves auto to commercial for an approved commercial objective', () => {
    const r = recommend({ mode: 'auto', objective: 'service_opportunity' })
    expect(r.mode).toBe('commercial')
    expect(r.outreachAllowed).toBe(true)
    expect(r.rationale).toMatch(/service opportunity/i)
  })

  it('keeps a peer, technical or referral exchange personal', () => {
    for (const objective of ['peer_partnership', 'technical_exchange', 'referral']) {
      const r = recommend({ mode: 'auto', objective })
      expect(r.mode, objective).toBe('personal')
      expect(r.outreachAllowed).toBe(true)
    }
  })

  it('commercial mode needs an approved commercial objective', () => {
    const r = recommend({ mode: 'commercial', objective: 'technical_exchange' })
    expect(r.mode).toBe('personal')
    expect(r.rationale).toMatch(/no pitch/i)
  })

  it('honours an explicit personal mode', () => {
    const r = recommend({ mode: 'personal', objective: 'service_opportunity' })
    expect(r.mode).toBe('personal')
    expect(r.rationale).toMatch(/no predetermined pitch/i)
  })

  it('a declined thread is personal even when a commercial objective is stored', () => {
    const r = recommend({ objective: 'service_opportunity', intent: intentFor('Not interested.') })
    expect(r.mode).toBe('personal')
    expect(r.outreachAllowed).toBe(true)
  })

  it('suppression overrides any mode and forbids outreach', () => {
    const r = recommend({ mode: 'commercial', objective: 'service_opportunity', suppressed: true })
    expect(r.mode).toBe('personal')
    expect(r.outreachAllowed).toBe(false)
  })

  it('an opt-out overrides any mode and forbids outreach', () => {
    const r = recommend({
      mode: 'commercial',
      objective: 'service_opportunity',
      intent: intentFor('Please stop messaging me.'),
      communicationPermission: 'opted_out',
    })
    expect(r.mode).toBe('personal')
    expect(r.outreachAllowed).toBe(false)
  })

  it('an opt-out is honoured even when only the intent is passed', () => {
    const r = recommend({ objective: 'service_opportunity', intent: intentFor('Please stop messaging me.') })
    expect(r.outreachAllowed).toBe(false)
  })
})
