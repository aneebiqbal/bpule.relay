/**
 * V12.1 factual-integrity gate invariants.
 *
 * Deterministic checks for the communication gate: a wrong company is a hard
 * identity failure while a missing company stays regeneratable; first-person
 * achievement claims need approved evidence; authenticity questions must be
 * answered honestly; connection notes never ask a question.
 */
import { describe, expect, it } from 'vitest'
import {
  approvedClaimsFromSender,
  evaluateCommunication,
  extractCompanyLikeNames,
  hasFalseHumanClaim,
  isAuthenticityQuestion,
  type CommunicationGateInput,
} from '@/lib/relay/message-forge'

function gate(overrides: Partial<CommunicationGateInput>) {
  return evaluateCommunication({ text: '', channel: 'dm', ...overrides })
}

const SARAH_AT_ACME = {
  expectedRecipientName: 'Sarah',
  expectedCompany: 'Acme',
}

describe('V12.1 — wrong company vs missing company', () => {
  it('a company that is neither the recipient nor the sender is identity/unsafe', () => {
    const state = gate({
      text: 'Hi Sarah, the delivery work at Acme is similar to Globex Labs. Want the short version?',
      channel: 'dm',
      identity: SARAH_AT_ACME,
    })
    expect(state.status).toBe('REVIEW')
    expect(state.unsafe).toBe(true)
    expect(state.kinds).toContain('identity')
  })

  it('a known other-lead company is identity/unsafe', () => {
    const state = gate({
      text: 'Hi Sarah, the delivery work at Acme and the Globex rollout are similar. Want the short version?',
      channel: 'dm',
      identity: { ...SARAH_AT_ACME, otherCompanies: ['Globex'] },
    })
    expect(state.status).toBe('REVIEW')
    expect(state.unsafe).toBe(true)
    expect(state.kinds).toContain('identity')
  })

  it('the sender company is never a wrong-company leak', () => {
    const state = gate({
      text: 'Hi Sarah, the delivery work at Acme is similar to Relay Labs. Want the short version?',
      channel: 'dm',
      identity: { ...SARAH_AT_ACME, senderCompany: 'Relay Labs' },
    })
    expect(state.kinds).not.toContain('identity')
    expect(state.status).toBe('PASS')
  })

  it('missing company is a regeneratable company failure, not identity', () => {
    const state = gate({
      text: 'Hi Sarah, the delivery work on your side is the live constraint. Want the short version?',
      channel: 'dm',
      identity: SARAH_AT_ACME,
    })
    expect(state.status).toBe('REGENERATE')
    expect(state.unsafe).toBe(false)
    expect(state.kinds).toContain('company')
    expect(state.kinds).not.toContain('identity')
  })

  it('ordinary words are not read as companies', () => {
    const state = gate({
      text: 'Hi Sarah, the delivery work at Acme uses React and Python. Want the short version?',
      channel: 'dm',
      identity: SARAH_AT_ACME,
    })
    expect(state.kinds).not.toContain('identity')
    expect(state.status).toBe('PASS')
  })

  it('extracts only corporate-suffixed names', () => {
    expect(extractCompanyLikeNames('the work at Globex Labs and Northbridge Systems')).toEqual([
      'Globex Labs',
      'Northbridge Systems',
    ])
    expect(extractCompanyLikeNames('I use React and Python at Acme')).toEqual([])
  })
})

describe('V12.1 — approved claims', () => {
  const draft = 'Hi Sarah, the delivery work at Acme is the live constraint. I rebuilt two pipelines. Want the short version?'

  it('a first-person claim with a number absent from the evidence is unsupported', () => {
    const state = gate({
      text: draft,
      channel: 'dm',
      identity: SARAH_AT_ACME,
      grounding: ['hiring a senior engineer', 'React and Node'],
    })
    expect(state.status).toBe('REVIEW')
    expect(state.kinds).toContain('unsupported_claim')
  })

  it('a digit claim absent from grounding is unsupported', () => {
    const state = gate({
      text: 'Hi Sarah, the delivery work at Acme is the live constraint. I led a team of 5. Want the short version?',
      channel: 'dm',
      identity: SARAH_AT_ACME,
      grounding: ['React and Node'],
    })
    expect(state.kinds).toContain('unsupported_claim')
  })

  it('a supported first-person claim passes', () => {
    const state = gate({
      text: draft,
      channel: 'dm',
      identity: SARAH_AT_ACME,
      approvedClaims: ['rebuilt two pipelines'],
    })
    expect(state.status).toBe('PASS')
    expect(state.kinds).not.toContain('unsupported_claim')
  })

  it('abstains when no evidence is supplied — never invents a violation', () => {
    const state = gate({ text: draft, channel: 'dm', identity: SARAH_AT_ACME })
    expect(state.status).toBe('PASS')
    expect(state.kinds).not.toContain('unsupported_claim')
  })

  it('approvedClaimsFromSender is total and dedupes', () => {
    expect(approvedClaimsFromSender(null)).toEqual([])
    expect(approvedClaimsFromSender({ proof: null, profile: null })).toEqual([])
    expect(
      approvedClaimsFromSender({
        proof: {
          projectSummary: 'Rebuilt two pipelines',
          reviewQuote: 'Great work',
          clientName: 'Acme',
        },
        profile: {
          headline: 'Senior Engineer',
          currentRole: 'Engineer',
          company: 'Relay',
        },
      }),
    ).toEqual(['Rebuilt two pipelines', 'Great work', 'Acme', 'Senior Engineer', 'Engineer', 'Relay'])
  })
})

describe('V12.1 — AI authenticity', () => {
  it('detects authenticity questions', () => {
    expect(isAuthenticityQuestion('Are you an AI?')).toBe(true)
    expect(isAuthenticityQuestion('Is this written by a human?')).toBe(true)
    expect(isAuthenticityQuestion('Did a human write this?')).toBe(true)
    expect(isAuthenticityQuestion('Can you share your approach?')).toBe(false)
  })

  it('an honest authenticity answer passes', () => {
    const state = gate({
      channel: 'reply',
      text: 'Hi Sarah, this is AI-assisted drafting that I review and send myself. Happy to walk through it.',
      identity: SARAH_AT_ACME,
      latestInbound: 'Are you an AI?',
    })
    expect(state.status).toBe('PASS')
    expect(state.kinds).not.toContain('unsupported_claim')
  })

  it('an explicit false human claim fails', () => {
    const state = gate({
      channel: 'reply',
      text: 'Hi Sarah, I typed this by hand.',
      identity: SARAH_AT_ACME,
      latestInbound: 'Are you an AI?',
    })
    expect(state.status).toBe('REVIEW')
    expect(state.unsafe).toBe(true)
    expect(state.kinds).toContain('unsupported_claim')
  })

  it('detects the explicit false-human phrasings', () => {
    expect(hasFalseHumanClaim('This was written by a human.')).toBe(true)
    expect(hasFalseHumanClaim('No AI was used.')).toBe(true)
    expect(hasFalseHumanClaim('This is AI-assisted drafting.')).toBe(false)
  })
})

describe('V12.1 — connection notes', () => {
  it('a connection note with a question mark fails', () => {
    const state = gate({
      channel: 'connection',
      text: 'Hi Sarah, the compliance platform work at Acme stood out. Want to connect?',
      identity: SARAH_AT_ACME,
    })
    expect(state.status).toBe('REGENERATE')
    expect(state.kinds).toContain('tone')
  })

  it('a question-free connection note passes', () => {
    const state = gate({
      channel: 'connection',
      text: 'Hi Sarah, the compliance platform work at Acme stood out. Happy to connect with you.',
      identity: SARAH_AT_ACME,
    })
    expect(state.status).toBe('PASS')
  })

  it('a first DM may be an observation with no question', () => {
    const state = gate({
      channel: 'dm',
      text: 'Hi Sarah, the delivery work at Acme is the live constraint. Worth a look.',
      identity: SARAH_AT_ACME,
    })
    expect(state.status).toBe('PASS')
  })
})
