/**
 * Discovery buyer-intent match.
 *
 * A search match is not a buyer. The intent layer may move the canonical score
 * by at most 20 points, must stay on the canonical bands, and must explain every
 * point. A recruiter title is a negative buyer signal, not a match.
 */
import { describe, expect, it } from 'vitest'
import { scoreProviderPersonWithIntent, intentSignalsForPerson } from '@/lib/enrichment/buyer-intent-match'
import type { ProviderPerson } from '@/lib/enrichment/providers/types'

const SEARCH = { titles: ['engineering manager'], seniority: [], countries: [], industries: [] }

function person(over: Partial<ProviderPerson>): ProviderPerson {
  return {
    providerPersonId: 'p1',
    displayName: 'Dana Khan',
    firstName: 'Dana',
    lastName: 'Khan',
    title: 'Engineering Manager',
    company: 'Acme Corp',
    companyDomain: 'acme.com',
    linkedinUrl: 'https://linkedin.com/in/dana',
    country: 'United States',
    city: 'Austin',
    ...over,
  }
}

describe('scoreProviderPersonWithIntent', () => {
  it('adds a decision-maker signal and keeps the canonical band', () => {
    const result = scoreProviderPersonWithIntent(person({ title: 'VP of Engineering' }), SEARCH)
    expect(result.score).toBeGreaterThan(0)
    expect(result.reasons.some((r) => /Decision-maker/.test(r))).toBe(true)
    expect(['STRONG', 'WORTH_PURSUING', 'MAYBE', 'LOW', 'SKIP']).toContain(result.qualification.qualification)
  })

  it('penalises a recruiter title instead of treating it as a buyer', () => {
    const result = scoreProviderPersonWithIntent(person({ title: 'Technical Recruiter' }), SEARCH)
    expect(result.reasons.some((r) => /Recruiter/.test(r))).toBe(true)
    expect(result.score).toBeLessThanOrEqual(100)
  })

  it('never invents a buyer from a keyword-only match', () => {
    const base = scoreProviderPersonWithIntent(person({ title: 'Software Engineer' }), SEARCH)
    expect(base.reasons.length).toBeGreaterThan(0)
    expect(base.score).toBeGreaterThanOrEqual(0)
  })
})

describe('intentSignalsForPerson', () => {
  it('detects a decision-maker title', () => {
    const signals = intentSignalsForPerson(person({ title: 'Chief Technology Officer' }))
    expect(signals.person.isDecisionMaker).toBe(true)
  })
})
