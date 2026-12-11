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
