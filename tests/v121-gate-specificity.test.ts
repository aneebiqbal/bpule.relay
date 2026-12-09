/**
 * V12.1 deterministic specificity rules: surveillance openers without a leading
 * "I", connection-note overlap claims that need approved sender evidence, and
 * one-word factual answers that must be used.
 */
import { describe, expect, it } from 'vitest'
import { evaluateCommunication } from '@/lib/relay/message-forge'

const base = {
  channel: 'connection',
  strategy: {
    leadContext: 'Company: Solace Health. Signal: Building a vertical SaaS for clinics.',
    safeTrigger: 'Building a vertical SaaS for clinics; posts build-in-public.',
    relevantProof: ['Solace Health is a 6-person vertical SaaS.'],
    wordBudget: { min: 14, max: 20 },
    neverClaim: [],
    contact: { messageRecommended: true },
  },
  identity: { expectedRecipientName: 'Rina', expectedCompany: 'Solace Health', senderCompany: 'Acme' },
}

describe('V12.1 surveillance openers', () => {
  it('flags "noticed your focus" even without a leading "I"', () => {
    const r = evaluateCommunication({ ...base, text: 'Hi Rina, noticed your focus on building at Solace Health. Happy to connect.' })
    expect(r.kinds).toContain('grounding')
    expect(r.status).toBe('REVIEW')
  })

  it('flags "saw the ... roles you\'re hiring for"', () => {
    const r = evaluateCommunication({ ...base, text: 'Hi Soren, saw the platform engineer roles you are hiring for at Talent Harbour. Happy to connect.' })
    expect(r.kinds).toContain('grounding')
  })

  it('still passes a concrete artifact opener', () => {
    const r = evaluateCommunication({ ...base, text: 'Hi Rina, your build-in-public posts on the clinic SaaS are a refreshing change. Happy to connect.' })
    expect(r.status).toBe('PASS')
  })
})

describe('V12.1 connection-note overlap claims', () => {
  it('requires approved sender evidence for a first-person overlap claim', () => {
    const r = evaluateCommunication({
      ...base,
      text: 'Hi Soren, saw the platform engineer roles you are hiring for. I have built and scaled hiring-adjacent platforms myself.',
      approvedClaims: ['Founder at Acme'],
    })
    expect(r.kinds).toContain('unsupported_claim')
  })

  it('allows the claim when approved evidence carries it', () => {
    const r = evaluateCommunication({
      ...base,
      text: 'Hi Rina, the build-in-public posts on the clinic SaaS are a refreshing change. I have built a clinic intake tool.',
      approvedClaims: ['Built a clinic intake tool'],
    })
    expect(r.kinds).not.toContain('unsupported_claim')
  })

  it('abstains when no approved claims are supplied', () => {
    const r = evaluateCommunication({
      ...base,
      text: 'Hi Rina, the build-in-public posts on the clinic SaaS are a refreshing change. I have built a clinic intake tool.',
    })
    expect(r.kinds).not.toContain('unsupported_claim')
  })
})

describe('V12.1 one-word factual answers', () => {
  const replyBase = {
    channel: 'reply',
    strategy: { leadContext: 'Company: Borea.', safeTrigger: 'Discussing deployment tooling.', relevantProof: [], wordBudget: { min: 20, max: 55 }, neverClaim: [], contact: { messageRecommended: true } },
    identity: { expectedRecipientName: 'Iker', expectedCompany: 'Borea' },
    latestInbound: 'Vault.',
  }

  it('requires the client\'s own word', () => {
    const r = evaluateCommunication({ ...replyBase, text: 'Hi Iker, is a solid choice. Do you run it self-hosted or on HCP?' })
    expect(r.kinds).toContain('question_coverage')
  })

  it('passes when the word is used', () => {
    const r = evaluateCommunication({ ...replyBase, text: 'Hi Iker, Vault is a solid choice. Do you run it self-hosted or on HCP?' })
    expect(r.kinds).not.toContain('question_coverage')
  })

  it('does not flag a politeness token', () => {
    const r = evaluateCommunication({ ...replyBase, latestInbound: 'Possibly.', text: 'Hi Iker, thanks for considering. I will leave the details here.' })
    expect(r.kinds).not.toContain('question_coverage')
  })
})

describe('V12.1 greeting and company correction', () => {
  it('requires a greeting on a proactive note when the recipient name is known', () => {
    const r = evaluateCommunication({ ...base, text: 'Your post on core banking modernization stood out. Happy to connect.' })
    expect(r.kinds).toContain('tone')
    expect(r.reasons.join(' ')).toMatch(/greeting/i)
  })

  it('requires the corrected company name after a correction', () => {
    const r = evaluateCommunication({
      ...base,
      channel: 'reply',
      identity: { expectedRecipientName: 'Dana', expectedCompany: 'Blue Harbor Ferries', senderCompany: 'Acme' },
      latestInbound: 'Meridian is not us. We are Blue Harbor Ferries, a ferry operator.',
      text: 'Hi Dana, my mistake, wrong company. Since you run a fleet booking platform, is anything there giving your team trouble?',
    })
    expect(r.kinds).toContain('question_coverage')
  })

  it('passes when the corrected company is used', () => {
    const r = evaluateCommunication({
      ...base,
      channel: 'reply',
      identity: { expectedRecipientName: 'Dana', expectedCompany: 'Blue Harbor Ferries', senderCompany: 'Acme' },
      latestInbound: 'Meridian is not us. We are Blue Harbor Ferries, a ferry operator.',
      text: 'Hi Dana, my mistake, I mixed up Blue Harbor Ferries with another lead. Thanks for the correction.',
    })
    expect(r.kinds).not.toContain('question_coverage')
  })

  it('flags "saw <company> is hiring"', () => {
    const r = evaluateCommunication({ ...base, text: 'Hi Soren, saw Talent Harbour is hiring platform engineers. Happy to connect.' })
    expect(r.kinds).toContain('grounding')
  })

  it('flags "a regular read" praise', () => {
    const r = evaluateCommunication({ ...base, text: 'Hi Rina, your build-in-public posts on the clinic SaaS are a regular read. Happy to connect.' })
    expect(r.kinds).toContain('tone')
  })
})
