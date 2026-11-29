/**
 * Editorial intelligence pipeline — critique, evidence, invention, revision.
 * Deterministic and browser-safe; no AI runtime involved.
 */
import { describe, expect, it } from 'vitest'
import {
  checkEvidence,
  critiquePost,
  detectInventedClaims,
  revisePost,
} from '@/lib/content/editorial'
import {
  CRITIQUE_LABELS,
  evaluatePostQuality,
  extractMetricClaims,
  findIncompleteSentences,
  findMalformedNumbers,
  findRepetition,
  findUnsupportedMetrics,
  splitSentences,
} from '@/lib/content/intelligence/v2/post-quality'
import {
  OVERENGINEERING_APPROVED_FACTS,
  OVERENGINEERING_EVIDENCE,
  OVERENGINEERING_POST,
} from './fixtures/overengineering-post'

const CLEAN = `We rebuilt our deploy pipeline last quarter.

The old script took 40 minutes and failed silently half the time.

We measured the new path at 6 minutes and stopped the silent failures.

The silent failures were the expensive part because nobody noticed them for a week.

If you run a similar setup, the same measurement approach works.`

describe('critiquePost', () => {
  it('returns no labels for a clean, grounded post', () => {
    const critique = critiquePost(CLEAN)
    expect(critique.labels).toEqual([])
    expect(critique.gate.passed).toBe(true)
  })

  it('flags a generic hook', () => {
    const critique = critiquePost('Today I want to talk about deploy pipelines.\n\nThey fail silently.\n\nMeasure before you change.')
    expect(critique.labels).toContain('GENERIC_HOOK')
  })

  it('flags near-duplicate sentences', () => {
    const critique = critiquePost(
      'The deploy failed because the config was stale.\n\nThe deploy failed because the config was stale.\n\nCheck the config first.',
    )
    expect(critique.labels).toContain('REPETITION')
  })

  it('flags an incomplete sentence', () => {
    const critique = critiquePost('We kept adding layers until the codebase was\n\nunder 10 modules and nobody could trace a request.')
    expect(critique.labels).toContain('INCOMPLETE_SENTENCE')
    expect(findIncompleteSentences('We kept adding layers until the codebase was')).toEqual([
      'We kept adding layers until the codebase was',
    ])
  })

  it('flags malformed numbers', () => {
    const critique = critiquePost('We had under10 services and 30percent of them were idle.')
    expect(critique.labels).toContain('MALFORMED_NUMBER')
    expect(findMalformedNumbers('under10 services and 30percent')).toEqual(['under10', '30percent'])
  })

  it('flags an unsupported outcome metric', () => {
    const critique = critiquePost('Deploy time dropped 30%.')
    expect(critique.labels).toContain('UNSUPPORTED_METRIC')
    expect(findUnsupportedMetrics('Deploy time dropped 30%.').length).toBe(1)
  })

  it('does not flag a plain duration without an outcome claim', () => {
    expect(findUnsupportedMetrics('The old script took 40 minutes.')).toEqual([])
  })

  it('flags a weak conclusion', () => {
    const critique = critiquePost('We rebuilt the pipeline.\n\nIt now takes 6 minutes.\n\nWhat do you think?')
    expect(critique.labels).toContain('WEAK_CONCLUSION')
  })

  it('flags a listicle', () => {
    const critique = critiquePost(
      'Here are 5 tips for faster deploys.\n\n1. **Measure the baseline** before you change anything.\n\n2. **Cut the slow step** and automate it.\n\n3. **Add an alert** so failures are visible.',
    )
    expect(critique.labels).toContain('LISTICLE')
  })

  it('flags a banned phrase via the gate', () => {
    const critique = critiquePost('We rebuilt the pipeline.\n\nIt now takes 6 minutes.\n\nLet that sink in.')
    expect(critique.labels).toContain('BANNED_PHRASE')
  })
})

describe('checkEvidence', () => {
  it('marks a number supported when the approved facts contain it', () => {
    const report = checkEvidence('Deployment time dropped 30%.', {
      facts: ['Deployment time dropped 30%.'],
    })
    expect(report.claims).toHaveLength(1)
    expect(report.claims[0].verdict).toBe('supported')
    expect(report.unsupported).toBe(0)
  })

  it('marks a number unsupported when the facts do not contain it', () => {
    const report = checkEvidence('Deployment time dropped 30%.', {
      facts: ['Rebuilt the deploy pipeline last quarter.'],
    })
    expect(report.claims[0].verdict).toBe('unsupported')
  })

  it('marks a first-person metric needs-citation when evidence is silent', () => {
    const report = checkEvidence('We measured 30% faster deploys.', { facts: [] })
    expect(report.claims[0].verdict).toBe('needs-citation')
  })

  it('matches number words to digits in the facts', () => {
    const report = checkEvidence('Onboarding went from two months to three days.', {
      facts: ['Onboarding went from two months to three days.'],
    })
    expect(report.unsupported).toBe(0)
    expect(report.supported).toBe(2)
  })

  it('flags every number that has no anchor', () => {
    const report = checkEvidence('It saved 12 hours and $4k.', { facts: [] })
    expect(report.unsupported).toBe(2)
  })

  it('supports a firsthand claim that matches the facts', () => {
    const report = checkEvidence('We rebuilt the deploy pipeline last quarter.', {
      facts: ['Rebuilt the deploy pipeline last quarter.'],
    })
    expect(report.needsCitation).toBe(0)
    expect(report.supported).toBe(1)
  })
})

describe('detectInventedClaims', () => {
  it('flags a firsthand achievement absent from the approved facts', () => {
    const claims = detectInventedClaims('We grew the pipeline team to 10 engineers.', [])
    expect(claims).toHaveLength(1)
    expect(claims[0].kind).toBe('achievement')
  })

  it('flags a firsthand story absent from the approved facts', () => {
    const claims = detectInventedClaims('I rebuilt the pipeline in a week.', [])
    expect(claims.length).toBeGreaterThan(0)
    expect(claims[0].kind).toBe('firsthand_story')
  })

  it('does not flag a firsthand claim present in the approved facts', () => {
    const claims = detectInventedClaims('We rebuilt the deploy pipeline last quarter.', [
      'Rebuilt the deploy pipeline last quarter.',
    ])
    expect(claims).toEqual([])
  })

  it('never asserts the claim is true or false', () => {
    const claims = detectInventedClaims('We grew revenue 3x.', [])
    expect(claims[0].reason).toContain('Confirm')
    expect(claims[0].reason).not.toMatch(/false|incorrect|wrong claim/i)
  })
})

describe('revisePost', () => {
  it('shortens to the word budget while keeping the opening', () => {
    const long = [
      'We rebuilt the deploy pipeline last quarter.',
      'The old script took 40 minutes and failed silently half the time.',
      'We measured the new path at 6 minutes and stopped the silent failures.',
      'The silent failures were the expensive part because nobody noticed them for a week.',
      'We added alerts for every failed deploy so the team sees the problem immediately.',
      'The alert noise dropped after we grouped failures by service and severity.',
      'Now the on-call engineer gets one message instead of twenty during an incident.',
      'If you run a similar setup, the same measurement approach works.',
    ].join('\n\n')
    const result = revisePost(long, 'shorten this', { maxWords: 60 })
    expect(result.changed).toBe(true)
    expect(result.text.split(/\s+/).length).toBeLessThanOrEqual(60)
    expect(result.text.startsWith('We rebuilt the deploy pipeline last quarter.')).toBe(true)
  })

  it('expands a compound sentence without adding claims', () => {
    const result = revisePost(
      'We rebuilt the pipeline last quarter, and we cut the deploy time from 40 minutes to 6 minutes because the old script failed silently half the time and nobody noticed the failures for a full week.',
      'expand this',
    )
    expect(result.text).toContain('We rebuilt the pipeline last quarter.')
    expect(result.text).toContain('We cut the deploy time')
  })

  it('applies more-technical substitutions', () => {
    const result = revisePost('We fixed the pipeline and looked at the results.', 'make it more technical')
    expect(result.text).toContain('resolved the pipeline')
    expect(result.text).toContain('measured the results')
  })

  it('applies more-personal substitutions when a first-person author exists', () => {
    const result = revisePost('We shipped it. The team measured the change. The results were good.', 'more personal')
    expect(result.text).toContain('Our team')
    expect(result.text).toContain('Our results')
  })

  it('moves the strongest line to the front for a different hook', () => {
    const result = revisePost(
      'We rebuilt the pipeline last quarter. It now takes 6 minutes per deploy.\n\nThe old script failed silently.',
      'different hook',
    )
    expect(result.text.split('\n')[0]).toContain('6 minutes')
  })

  it('adjusts tone to casual', () => {
    const result = revisePost('We do not use the old path. It is slower.', 'make the tone more casual')
    expect(result.text).toContain("don't")
    expect(result.text).toContain("It's")
  })

  it('preserves everything outside a selection byte-for-byte', () => {
    const text = `${'word '.repeat(200)}tail that must survive.`
    const selection = { start: 10, end: 60 }
    const result = revisePost(text, 'shorten', { selection, maxWords: 10 })
    expect(result.unchangedOutsideSelection).toBe(true)
    expect(result.text.startsWith(text.slice(0, 10))).toBe(true)
    expect(result.text.endsWith(text.slice(60))).toBe(true)
  })

  it('leaves text unchanged when there is nothing to apply', () => {
    const result = revisePost(CLEAN, '')
    expect(result.changed).toBe(false)
    expect(result.text).toBe(CLEAN)
  })
})

describe('over-engineering fixture regression', () => {
  it('critiques the incomplete codebase-size claim', () => {
    const critique = critiquePost(OVERENGINEERING_POST)
    expect(critique.labels).toContain('INCOMPLETE_SENTENCE')
    expect(critique.issues.some((issue) => issue.excerpt.includes('codebase was'))).toBe(true)
  })

  it('critiques the malformed number', () => {
    const critique = critiquePost(OVERENGINEERING_POST)
    expect(critique.labels).toContain('MALFORMED_NUMBER')
    expect(critique.issues.some((issue) => issue.excerpt.includes('under10'))).toBe(true)
  })

  it('critiques both unsupported improvements', () => {
    const critique = critiquePost(OVERENGINEERING_POST)
    expect(critique.labels).toContain('UNSUPPORTED_METRIC')
    const excerpts = critique.issues.filter((issue) => issue.label === 'UNSUPPORTED_METRIC').map((issue) => issue.excerpt)
    expect(excerpts.some((text) => text.includes('30%'))).toBe(true)
    expect(excerpts.some((text) => text.includes('two months') || text.includes('three days'))).toBe(true)
  })

  it('flags the 30% and two-month improvements as unsupported by evidence', () => {
    const report = checkEvidence(OVERENGINEERING_POST, OVERENGINEERING_EVIDENCE)
    const unsupported = report.claims.filter((claim) => claim.verdict === 'unsupported')
    expect(unsupported.some((claim) => claim.claim.includes('30%'))).toBe(true)
    expect(unsupported.some((claim) => claim.claim.includes('two months'))).toBe(true)
  })

  it('flags the invented event-bus achievement', () => {
    const claims = detectInventedClaims(OVERENGINEERING_POST, OVERENGINEERING_APPROVED_FACTS)
    expect(claims.some((claim) => claim.sentence.includes('event bus'))).toBe(true)
  })

  it('revises honestly: removes the unsupported claims without inventing support', () => {
    const result = revisePost(OVERENGINEERING_POST, 'make it honest', {
      evidence: OVERENGINEERING_EVIDENCE,
      approvedFacts: OVERENGINEERING_APPROVED_FACTS,
    })
    expect(result.applied).toContain('honest')
    expect(result.text).not.toContain('30%')
    expect(result.text).not.toContain('two months')
    expect(result.text).not.toContain('three days')
    expect(result.text).not.toContain('under10')
    expect(result.text).not.toContain('until the codebase was')
    expect(result.text).not.toContain('event bus')

    const before = extractMetricClaims(OVERENGINEERING_POST).map((claim) => claim.text)
    const after = extractMetricClaims(result.text).map((claim) => claim.text)
    expect(after.every((text) => before.includes(text))).toBe(true)
  })

  it('keeps the honest revision free of new numbers', () => {
    const result = revisePost(OVERENGINEERING_POST, 'honest', {
      evidence: OVERENGINEERING_EVIDENCE,
      approvedFacts: OVERENGINEERING_APPROVED_FACTS,
    })
    expect(extractMetricClaims(result.text)).toEqual([])
  })
})

describe('post-quality additive exports', () => {
  it('exports the critique label set', () => {
    expect(CRITIQUE_LABELS).toContain('INCOMPLETE_SENTENCE')
    expect(CRITIQUE_LABELS).toContain('UNSUPPORTED_METRIC')
    expect(CRITIQUE_LABELS).toContain('INVENTED_OUTCOME')
  })

  it('keeps the existing gate behavior intact', () => {
    expect(evaluatePostQuality(CLEAN).passed).toBe(true)
    expect(splitSentences('One. Two!')[1].text).toBe('Two!')
  })

  it('exposes repetition and metric forensics', () => {
    expect(findRepetition('Same exact sentence here. Same exact sentence here.')).toHaveLength(1)
    expect(extractMetricClaims('30% and two months')).toHaveLength(2)
  })
})
