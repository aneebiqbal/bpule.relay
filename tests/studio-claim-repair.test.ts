/**
 * Studio claim repair — a post must never ship an invented statistic.
 *
 * The over-engineering regression fixture and the "20% of candidates" style
 * fabrications are pinned here so a model drift cannot silently reintroduce
 * invented numbers.
 */
import { describe, expect, it } from 'vitest'
import { removeUnsupportedMetricSentences } from '@/lib/content/intelligence/v2/daily-brief-engine'
import { evaluatePostQuality } from '@/lib/content/intelligence/v2/post-quality'

describe('Studio claim repair', () => {
  it('drops a sentence that asserts a percentage with no anchor', () => {
    const input = [
      'We reworked our interview loop last quarter.',
      'Only 20% of tech candidates actually meet the initial job description.',
      'That number came from our own applicant tracking data.',
    ].join(' ')

    const repaired = removeUnsupportedMetricSentences(input)

    expect(repaired).not.toContain('20%')
    expect(repaired).toContain('interview loop')
  })

  it('keeps a metric the persona measured themselves', () => {
    const input = 'We measured 6 minutes per deploy, down from 40 after the change.'
    expect(removeUnsupportedMetricSentences(input)).toBe(input)
  })

  it('keeps a metric anchored to a cited source', () => {
    const input = 'According to the SHRM 2025 report, 63% of hires are sourced from referrals.'
    expect(removeUnsupportedMetricSentences(input)).toBe(input)
  })

  it('removes the invented 30% / two-month claims from the over-engineering fixture', () => {
    const fixture = [
      'We deleted half our Kubernetes cluster on a Tuesday.',
      'The old script took 40 minutes and failed silently half the time.',
      'We measured the new path at 6 minutes and stopped the silent failures.',
      'Teams that adopt this see 30% faster delivery within two months.',
    ].join(' ')

    const repaired = removeUnsupportedMetricSentences(fixture)
    expect(repaired).not.toContain('30%')
    expect(repaired).not.toContain('two months')
    expect(repaired).toContain('6 minutes')
  })

  it('drops a malformed sentence with a dropped word instead of shipping it', () => {
    const input = [
      'We reworked our interview loop.',
      'We were using an ATS that to streamline our process, but it was too impersonal.',
      'The fix was a shorter loop.',
    ].join(' ')

    const repaired = removeUnsupportedMetricSentences(input)
    expect(repaired).not.toContain('that to streamline')
    expect(repaired).toContain('shorter loop')
  })

  it('drops a sentence that has no finite verb', () => {
    const input = [
      'We reworked our interview loop.',
      'One candidate, two different. Same company same.',
      'The fix was a shorter loop.',
    ].join(' ')
    const repaired = removeUnsupportedMetricSentences(input)
    expect(repaired).not.toContain('One candidate, two different')
    expect(repaired).toContain('shorter loop')
  })

  it('the quality gate flags the unsupported metric in that fixture', () => {
    const result = evaluatePostQuality(
      'We rebuilt our deploy pipeline.\n\nThe old script took 40 minutes.\n\nWe measured the new path at 6 minutes.\n\nTeams that adopt this see 30% faster delivery within two months.',
    )
    expect(result.failures).toContain('UNVERIFIED_METRIC')
  })

  it('the repaired fixture no longer carries an unsupported metric', () => {
    const fixture = [
      'We rebuilt our deploy pipeline.',
      'The old script took 40 minutes.',
      'We measured the new path at 6 minutes.',
      'Teams that adopt this see 30% faster delivery within two months.',
    ].join(' ')
    const result = evaluatePostQuality(removeUnsupportedMetricSentences(fixture))
    expect(result.failures).not.toContain('UNVERIFIED_METRIC')
  })
})
