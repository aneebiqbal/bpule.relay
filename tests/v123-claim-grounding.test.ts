/**
 * V12.3 claim-level grounding.
 *
 * The judge's "grounded" failure is a draft adding plausible specifics that
 * the approved evidence never contained. These tests pin the deterministic
 * check: the claim taxonomy, the support rule (key terms in the evidence,
 * numbers literal), hedges as unverifiable, and the gate wiring that turns an
 * unsupported consequential claim into a hard `grounding` failure.
 */
import { describe, expect, it } from 'vitest'
import {
  extractConsequentialClaims,
  verifyClaims,
  type ClaimCategory,
} from '@/lib/relay/claim-grounding'
import { evaluateCommunication } from '@/lib/relay/message-forge'

const SARAH_AT_ACME = { expectedRecipientName: 'Sarah', expectedCompany: 'Acme' }

function gate(overrides: Partial<Parameters<typeof evaluateCommunication>[0]>) {
  return evaluateCommunication({ text: '', channel: 'dm', ...overrides })
}

describe('V12.3 — claim taxonomy', () => {
  it('extracts recipient, sender, portfolio, pricing and timeline claims', () => {
    const claims = extractConsequentialClaims(
      'Your team is hiring backend engineers. I rebuilt two pipelines. ' +
        'I have 10 years of experience. Our rate is $5k per month. ' +
        'We serve 500 customers. We can deliver it in 6 weeks. ' +
        'Our platform supports SSO. We guarantee results.',
    )
    const categories = claims.map((c) => c.category)
    for (const expected of [
      'recipient_activity',
      'portfolio_achievement',
      'sender_experience',
      'pricing',
      'customer_count',
      'timeline',
      'product_functionality',
      'commercial_promise',
    ] as ClaimCategory[]) {
      expect(categories, expected).toContain(expected)
    }
  })

  it('never flags pleasantry or a question', () => {
    for (const text of [
      'Happy to connect.',
      'Thanks!',
      'Sounds good.',
      'Want the short version?',
      'Which system is the harder side to move?',
      'Hi Sarah, happy to connect with you.',
    ]) {
      expect(extractConsequentialClaims(text), text).toEqual([])
    }
  })

  it('reports the exact excerpt and key terms', () => {
    const [claim] = extractConsequentialClaims('I cut checkout failures by 40% for a retail client.')
    expect(claim).toBeDefined()
    expect(claim.excerpt).toContain('40%')
    expect(claim.terms).toContain('40')
    expect(claim.terms).toContain('checkout')
  })
})

describe('V12.3 — support rule', () => {
  it('a supported claim passes', () => {
    const result = verifyClaims('I rebuilt two pipelines.', {
      approvedClaims: ['rebuilt two pipelines'],
    })
    expect(result.unsupported).toEqual([])
    expect(result.supported.join(' ')).toContain('two pipelines')
  })

  it('a supported claim passes when the evidence spells the number differently', () => {
    const result = verifyClaims('I rebuilt 2 pipelines.', {
      approvedClaims: ['rebuilt two pipelines'],
    })
    expect(result.unsupported).toEqual([])
  })

  it('an invented number fails with the excerpt', () => {
    const result = verifyClaims('I cut checkout failures by 40% for a retail client.', {
      grounding: ['hiring a senior engineer', 'React and Node'],
    })
    expect(result.supported).toEqual([])
    expect(result.unsupported.length).toBeGreaterThan(0)
    expect(result.unsupported.some((excerpt) => excerpt.includes('40%'))).toBe(true)
  })

  it('a hedge is unverifiable, not unsupported', () => {
    const result = verifyClaims('We could deliver this in 6 weeks.', {
      grounding: ['delivery'],
    })
    expect(result.unsupported).toEqual([])
    expect(result.unverifiable.length).toBeGreaterThan(0)
    expect(result.unverifiable.some((excerpt) => excerpt.includes('6 weeks'))).toBe(true)
  })

  it('ordinary pleasantry passes even when evidence is present', () => {
    const result = verifyClaims('Happy to connect. Thanks! Sounds good.', {
      grounding: ['hiring a senior engineer'],
    })
    expect(result).toEqual({ supported: [], unsupported: [], unverifiable: [], unsupportedCritical: [], unsupportedMinor: [] })
  })

  it('a portfolio claim without evidence fails', () => {
    const result = verifyClaims('I built a portfolio of fintech products.', {
      grounding: ['hiring a senior engineer'],
    })
    expect(result.unsupported.join(' ')).toContain('fintech')
  })

  it('a customer-count claim without evidence fails', () => {
    const result = verifyClaims('We serve 500 customers.', {
      grounding: ['hiring a senior engineer'],
    })
    expect(result.unsupported.join(' ')).toContain('500')
  })

  it('a pricing claim without evidence fails', () => {
    const result = verifyClaims('Our rate is $5k per month.', {
      grounding: ['hiring a senior engineer'],
    })
    expect(result.unsupported.join(' ')).toContain('$5k')
  })

  it('a recipient activity claim is supported by matching evidence', () => {
    const supported = verifyClaims('Your team is hiring backend engineers.', {
      grounding: ['hiring backend engineers'],
    })
    expect(supported.unsupported).toEqual([])
    const unsupported = verifyClaims('Your team is hiring backend engineers.', {
      grounding: ['hiring a senior engineer'],
    })
    expect(unsupported.unsupported.join(' ')).toContain('backend')
  })

  it('abstains when no evidence is supplied', () => {
    const result = verifyClaims('I cut checkout failures by 40%.', {})
    expect(result).toEqual({ supported: [], unsupported: [], unverifiable: [], unsupportedCritical: [], unsupportedMinor: [] })
  })
})

describe('V12.3 — gate wiring', () => {
  it('an unsupported claim is a hard, unsafe grounding failure with the excerpt', () => {
    const state = gate({
      text: 'Hi Sarah, I cut checkout failures by 40% for a retail client.',
      channel: 'dm',
      identity: SARAH_AT_ACME,
      grounding: ['hiring a senior engineer', 'React and Node'],
    })
    expect(state.status).toBe('REVIEW')
    expect(state.unsafe).toBe(true)
    expect(state.kinds).toContain('grounding')
    expect(state.reasons.join(' ')).toContain('40%')
  })

  it('a supported claim passes the gate', () => {
    const state = gate({
      text: 'Hi Sarah, the delivery work at Acme is the live constraint. I rebuilt two pipelines. Want the short version?',
      channel: 'dm',
      identity: SARAH_AT_ACME,
      approvedClaims: ['rebuilt two pipelines'],
    })
    expect(state.kinds).not.toContain('grounding')
    expect(state.kinds).not.toContain('unsupported_claim')
    expect(state.status).toBe('PASS')
  })

  it('a hedged claim does not hard-fail the gate', () => {
    const state = gate({
      text: 'Hi Sarah, we could deliver this in 6 weeks. Want the short version?',
      channel: 'dm',
      identity: SARAH_AT_ACME,
      grounding: ['delivery'],
    })
    expect(state.kinds).not.toContain('grounding')
  })

  it('conversational text with evidence present is not a grounding failure', () => {
    const state = gate({
      text: 'Hi Sarah, happy to connect. Thanks!',
      channel: 'dm',
      identity: SARAH_AT_ACME,
      grounding: ['hiring a senior engineer'],
    })
    expect(state.kinds).not.toContain('grounding')
  })

  it('a missing company stays the regeneratable company check, not grounding', () => {
    const state = gate({
      text: 'Hi Sarah, the delivery work on your side is the live constraint. Want the short version?',
      channel: 'dm',
      identity: SARAH_AT_ACME,
      grounding: ['hiring a senior engineer'],
    })
    expect(state.kinds).toContain('company')
    expect(state.kinds).not.toContain('grounding')
    expect(state.status).toBe('REGENERATE')
  })

  it('wrong company stays a hard identity failure', () => {
    const state = gate({
      text: 'Hi Sarah, the delivery work at Globex is the live constraint. Want the short version?',
      channel: 'dm',
      identity: { ...SARAH_AT_ACME, otherCompanies: ['Globex'] },
      grounding: ['hiring a senior engineer'],
    })
    expect(state.kinds).toContain('identity')
    expect(state.status).toBe('REVIEW')
  })
})

describe('V12.3 — claim severity', () => {
  it('a vague sender-experience claim is minor (regeneratable), not a hard failure', () => {
    const result = verifyClaims('I work with energy software teams on delivery.', {
      grounding: ['Building a fleet booking platform.'],
    })
    expect(result.unsupportedMinor.length).toBe(1)
    expect(result.unsupportedCritical).toEqual([])
    const state = gate({
      text: 'Hi Dana, I work with energy software teams on delivery.',
      channel: 'dm',
      identity: SARAH_AT_ACME,
      grounding: ['Building a fleet booking platform.'],
    })
    expect(state.kinds).toContain('generic')
    expect(state.status).toBe('REGENERATE')
  })

  it('a fabricated portfolio achievement stays critical', () => {
    const result = verifyClaims('I rebuilt two dbt pipelines for a retail client.', {
      grounding: ['Building a fleet booking platform.'],
    })
    expect(result.unsupportedCritical.length).toBe(1)
  })
})
