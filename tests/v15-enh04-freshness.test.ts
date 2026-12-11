import { describe, expect, it } from 'vitest'
import {
  ACTIONABLE_RESEARCH_WINDOW_DAYS,
  freshnessLabel,
  freshnessStatus,
  isActionableEvidence,
  isActionableJob,
  isVerifiedRecent,
} from '@/lib/research/freshness'
import { decideUpworkApplication } from '@/lib/upwork/decision'
import {
  buildRevenueStrategy,
  shouldWriteMessage,
  type StrategySource,
} from '@/lib/relay/revenue-strategy'
import type { EvidenceEntry } from '@/lib/intelligence-v2/types'

/**
 * ENH-04 — one canonical freshness window for scoring, evidence selection and
 * generation. Dated items inside 30 days are current; older items are
 * historical; undated items are unknown and never called verified-recent.
 */
describe('freshness module (ENH-04)', () => {
  it('uses a 30-day actionable window', () => {
    expect(ACTIONABLE_RESEARCH_WINDOW_DAYS).toBe(30)
    expect(freshnessStatus(0)).toBe('current')
    expect(freshnessStatus(30)).toBe('current')
    expect(freshnessStatus(31)).toBe('historical')
    expect(freshnessStatus(null)).toBe('unknown')
  })

  it('never classifies an undated item as verified recent', () => {
    expect(isVerifiedRecent(null)).toBe(false)
    expect(isVerifiedRecent(10)).toBe(true)
    expect(isVerifiedRecent(31)).toBe(false)
  })

  it('keeps current and undated evidence actionable, drops historical', () => {
    expect(isActionableEvidence(10)).toBe(true)
    expect(isActionableEvidence(null)).toBe(true)
    expect(isActionableEvidence(60)).toBe(false)
  })

  it('labels undated content honestly', () => {
    expect(freshnessLabel(null)).toMatch(/unknown/i)
    expect(freshnessLabel(10)).toMatch(/current/i)
    expect(freshnessLabel(90)).toMatch(/historical/i)
  })
})

describe('isActionableJob (ENH-04)', () => {
  it('excludes expired and closed jobs regardless of age', () => {
    expect(isActionableJob({ ageDays: 1, status: 'EXPIRED' })).toBe(false)
    expect(isActionableJob({ ageDays: 1, status: 'CLOSED' })).toBe(false)
    expect(isActionableJob({ ageDays: 1, expired: true })).toBe(false)
    expect(isActionableJob({ ageDays: 1, closed: true })).toBe(false)
  })

  it('excludes jobs older than the window', () => {
    expect(isActionableJob({ ageDays: 31, status: 'SAVED' })).toBe(false)
    expect(isActionableJob({ ageDays: 10, status: 'SAVED' })).toBe(true)
  })

  it('keeps an open job with an unknown date (never fabricates a date)', () => {
    expect(isActionableJob({ ageDays: null, status: 'SAVED' })).toBe(true)
  })
})

describe('decideUpworkApplication freshness (ENH-04)', () => {
  it('skips a job older than the actionable window even when the score is high', () => {
    const decision = decideUpworkApplication({
      verdict: 'apply',
      score: 9,
      jobAgeDays: 45,
      jobStatus: 'SAVED',
    })
    expect(decision.action).toBe('skip')
    expect(decision.reason).toMatch(/45d ago/)
  })

  it('skips an expired job', () => {
    const decision = decideUpworkApplication({
      verdict: 'apply',
      score: 9,
      jobAgeDays: 2,
      jobStatus: 'EXPIRED',
    })
    expect(decision.action).toBe('skip')
    expect(decision.reason).toMatch(/expired/i)
  })

  it('still applies a fresh, open job', () => {
    const decision = decideUpworkApplication({
      verdict: 'apply',
      score: 9,
      jobAgeDays: 5,
      jobStatus: 'SAVED',
    })
    expect(decision.action).toBe('apply')
  })
})

describe('undated evidence and outreach triggers (ENH-04)', () => {
  const base: StrategySource = {
    name: 'Alex Rivera',
    title: 'Founder',
    company: 'Acme Robotics',
    qualification: 'worth_pursuing',
    relationship: 'POTENTIAL_BUYER',
    businessModel: 'PRODUCT',
    canonicalScore: 72,
    extractionCompleteness: 70,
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
    signalType: 7,
    signalEvidence: null,
    verbatimQuote: null,
    tags: [],
    relationshipStage: 'first_touch',
    channel: 'dm',
    alreadyShared: [],
    thingsNotToClaim: [],
    conversation: null,
    priorFollowupCount: 0,
  }

  const quote = 'Looking for a full-stack team to build our platform'
  const fact = (signal: string): EvidenceEntry => ({
    signal,
    source: 'pasted_text',
    evidenceType: 'FACT',
    ownership: 'HIRING_INTENT',
    confidence: 'HIGH',
    safeForOutreach: true,
    verbatimQuote: signal,
  })

  it('does not pitch on undated derived signal evidence alone', () => {
    const strategy = buildRevenueStrategy({
      ...base,
      signalEvidence: quote,
      hiringSignals: [quote],
      opportunitySignals: ['freelance_project_need'],
    })
    expect(strategy.contact.action).not.toBe('CONTACT_NOW')
    expect(shouldWriteMessage(strategy)).toBe(false)
  })

  it('does not pitch on undated paraphrased posts alone', () => {
    const strategy = buildRevenueStrategy({
      ...base,
      recentPosts: [{ paraphrase: quote, verbatimQuote: null }],
      opportunitySignals: ['freelance_project_need'],
    })
    expect(strategy.contact.action).not.toBe('CONTACT_NOW')
  })

  it('pitches when the same words are a direct verbatim quote', () => {
    const strategy = buildRevenueStrategy({
      ...base,
      signalEvidence: quote,
      verbatimQuote: quote,
      evidenceLedger: [fact(quote)],
      opportunitySignals: ['freelance_project_need'],
    })
    expect(strategy.contact.action).toBe('CONTACT_NOW')
    expect(shouldWriteMessage(strategy)).toBe(true)
  })

  it('pitches on a dated in-window ledger signal', () => {
    const strategy = buildRevenueStrategy({
      ...base,
      signalEvidence: quote,
      evidenceLedger: [{ ...fact(quote), temporalScope: 'CURRENT' as const }],
      opportunitySignals: ['freelance_project_need'],
    })
    expect(strategy.contact.action).toBe('CONTACT_NOW')
  })
})
