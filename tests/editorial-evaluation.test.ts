/**
 * Editorial evaluation suite.
 *
 * Runs every scenario through critiquePost, checkEvidence and
 * detectInventedClaims and asserts the exact verdict a human reviewer would
 * reach. Also covers revision guarantees: regenerated angles differ, manual
 * edits outside a selection survive, and honest revision removes unsupported
 * claims without inventing new ones.
 */
import { describe, expect, it } from 'vitest'
import {
  checkEvidence,
  checkPersonaAlignment,
  checkVisualPrompt,
  critiquePost,
  detectInventedClaims,
  isVisualPromptUsable,
  revisePost,
} from '@/lib/content/editorial'
import { extractMetricClaims, splitSentences } from '@/lib/content/intelligence/v2/post-quality'
import {
  CLEAN_SCENARIOS,
  EDITORIAL_SCENARIOS,
  type EditorialScenario,
} from './fixtures/editorial-scenarios'
import { PROFESSION_FIXTURES } from './fixtures/professions'
import {
  OVERENGINEERING_APPROVED_FACTS,
  OVERENGINEERING_EVIDENCE,
  OVERENGINEERING_POST,
} from './fixtures/overengineering-post'

function evaluate(scenario: EditorialScenario) {
  const profile = PROFESSION_FIXTURES[scenario.profession]
  const facts = profile.approvedFacts
  return {
    profile,
    critique: critiquePost(scenario.text),
    evidence: checkEvidence(scenario.text, { persona: profile.role, facts }),
    invented: detectInventedClaims(scenario.text, facts),
    persona: checkPersonaAlignment(scenario.text, profile),
    visual: checkVisualPrompt(scenario.visualPrompt),
  }
}

describe('editorial scenario corpus', () => {
  it('has at least 30 scenarios and at least 8 that pass cleanly', () => {
    expect(EDITORIAL_SCENARIOS.length).toBeGreaterThanOrEqual(30)
    expect(CLEAN_SCENARIOS.length).toBeGreaterThanOrEqual(8)
  })

  it('covers all eight professions', () => {
    const keys = new Set(EDITORIAL_SCENARIOS.map((scenario) => scenario.profession))
    expect(keys).toEqual(new Set(Object.keys(PROFESSION_FIXTURES)))
  })
})

describe('every scenario verdict', () => {
  for (const scenario of EDITORIAL_SCENARIOS) {
    it(`[${scenario.id}] ${scenario.title}`, () => {
      const { critique, evidence, invented, persona, visual } = evaluate(scenario)
      const expected = scenario.expected

      expect([...critique.labels].sort(), `${scenario.id} labels`).toEqual(
        [...expected.labels].sort(),
      )

      if (expected.inventedCount !== undefined) {
        expect(invented.length, `${scenario.id} invented count`).toBe(expected.inventedCount)
      }
      if (expected.inventedKinds) {
        const kinds = invented.map((claim) => claim.kind)
        for (const kind of expected.inventedKinds) {
          expect(kinds, `${scenario.id} invented kind ${kind}`).toContain(kind)
        }
      }
      if (expected.unsupportedCount !== undefined) {
        expect(evidence.unsupported, `${scenario.id} unsupported`).toBe(expected.unsupportedCount)
      }
      if (expected.needsCitationCount !== undefined) {
        expect(evidence.needsCitation, `${scenario.id} needs citation`).toBe(
          expected.needsCitationCount,
        )
      }
      if (expected.excerptIncludes) {
        const excerpts = critique.issues.map((issue) => issue.excerpt).join(' | ')
        expect(excerpts, `${scenario.id} excerpt`).toContain(expected.excerptIncludes)
      }
      if (expected.personaAligned !== undefined) {
        expect(persona.aligned, `${scenario.id} persona: ${persona.reasons.join(' ')}`).toBe(
          expected.personaAligned,
        )
      }
      if (expected.visual === 'clean') {
        expect(visual, `${scenario.id} visual`).toEqual([])
      } else if (expected.visual === 'empty') {
        expect(visual.map((issue) => issue.label)).toContain('EMPTY_VISUAL_PROMPT')
      } else if (expected.visual === 'broken') {
        expect(visual.length, `${scenario.id} visual`).toBeGreaterThan(0)
      }
    })
  }
})

describe('cross-cutting editorial guarantees', () => {
  it('a clean scenario has no invented claim, no unsupported number and no visual defect', () => {
    for (const scenario of CLEAN_SCENARIOS) {
      const { critique, evidence, invented, persona, visual } = evaluate(scenario)
      expect(critique.gate.passed, scenario.id).toBe(true)
      expect(critique.labels, scenario.id).toEqual([])
      expect(invented, scenario.id).toEqual([])
      expect(evidence.unsupported, scenario.id).toBe(0)
      expect(evidence.needsCitation, scenario.id).toBe(0)
      expect(persona.aligned, scenario.id).toBe(true)
      expect(visual, scenario.id).toEqual([])
    }
  })

  it('no scenario marked clean carries an unsupported personal achievement', () => {
    for (const scenario of CLEAN_SCENARIOS) {
      const { invented } = evaluate(scenario)
      expect(
        invented.map((claim) => claim.kind),
        scenario.id,
      ).not.toContain('achievement')
      expect(
        invented.map((claim) => claim.kind),
        scenario.id,
      ).not.toContain('client_story')
    }
  })

  it('every dropped-word scenario is flagged as an incomplete sentence', () => {
    const dropped = EDITORIAL_SCENARIOS.filter((scenario) =>
      scenario.expected.labels.includes('INCOMPLETE_SENTENCE'),
    )
    expect(dropped.length).toBeGreaterThan(0)
    for (const scenario of dropped) {
      const { critique } = evaluate(scenario)
      expect(critique.issues.some((issue) => issue.label === 'INCOMPLETE_SENTENCE')).toBe(true)
    }
  })

  it('every malformed statistic scenario is flagged', () => {
    const malformed = EDITORIAL_SCENARIOS.filter((scenario) =>
      scenario.expected.labels.includes('MALFORMED_NUMBER'),
    )
    expect(malformed.length).toBeGreaterThan(0)
    for (const scenario of malformed) {
      const { critique } = evaluate(scenario)
      expect(critique.issues.some((issue) => issue.excerpt.length > 0)).toBe(true)
    }
  })

  it('a repetitive generic hook is flagged for both, not just one', () => {
    const both = EDITORIAL_SCENARIOS.filter(
      (scenario) =>
        scenario.expected.labels.includes('REPETITION') &&
        scenario.expected.labels.includes('GENERIC_HOOK'),
    )
    expect(both.length).toBeGreaterThan(0)
    for (const scenario of both) {
      const { critique } = evaluate(scenario)
      expect(critique.labels).toContain('GENERIC_HOOK')
      expect(critique.labels).toContain('REPETITION')
    }
  })
})

describe('over-engineering post regression', () => {
  it('is flagged by critique, evidence and invention detection', () => {
    const critique = critiquePost(OVERENGINEERING_POST)
    expect(critique.gate.passed).toBe(false)
    expect(critique.labels).toContain('INCOMPLETE_SENTENCE')
    expect(critique.labels).toContain('MALFORMED_NUMBER')
    expect(critique.labels).toContain('UNSUPPORTED_METRIC')

    const report = checkEvidence(OVERENGINEERING_POST, OVERENGINEERING_EVIDENCE)
    expect(report.unsupported).toBeGreaterThan(0)

    const invented = detectInventedClaims(OVERENGINEERING_POST, OVERENGINEERING_APPROVED_FACTS)
    expect(invented.some((claim) => claim.sentence.includes('event bus'))).toBe(true)
  })

  it('honest revision removes the unsupported claims and invents no numbers', () => {
    const result = revisePost(OVERENGINEERING_POST, 'make it honest', {
      evidence: OVERENGINEERING_EVIDENCE,
      approvedFacts: OVERENGINEERING_APPROVED_FACTS,
    })
    expect(result.applied).toContain('honest')
    expect(result.text).not.toContain('30%')
    expect(result.text).not.toContain('two months')
    expect(result.text).not.toContain('event bus')
    expect(extractMetricClaims(result.text)).toEqual([])
  })
})

describe('revision guarantees', () => {
  const ANGLE_POST = [
    'We rebuilt the deploy pipeline last quarter.',
    'The old script took 40 minutes per deploy and failed silently.',
    'We measured the new path at 6 minutes per deploy.',
    'The lesson: measure before you change.',
  ].join('\n\n')

  const MULTI_LINE_OPENER =
    'We rebuilt the deploy pipeline last quarter. It now takes 6 minutes per deploy.\n\n' +
    'The old script failed silently.\n\n' +
    'Measure the baseline first.'

  const openingOf = (text: string): string => splitSentences(text)[0]?.text ?? ''
  const sentenceBag = (text: string): string[] =>
    splitSentences(text)
      .map((span) => span.text)
      .sort()

  it('a regenerated angle changes the opening and keeps every sentence', () => {
    const result = revisePost(ANGLE_POST, 'different angle')
    expect(result.changed).toBe(true)
    expect(result.text).not.toBe(ANGLE_POST)
    expect(openingOf(result.text)).not.toBe(openingOf(ANGLE_POST))
    expect(sentenceBag(result.text)).toEqual(sentenceBag(ANGLE_POST))
  })

  it('a multi-sentence opener is re-ordered, not duplicated', () => {
    const result = revisePost(MULTI_LINE_OPENER, 'different angle')
    expect(openingOf(result.text)).toBe('It now takes 6 minutes per deploy.')
    expect(sentenceBag(result.text)).toEqual(sentenceBag(MULTI_LINE_OPENER))
  })

  it('never overwrites a manual edit outside the selection', () => {
    const base = EDITORIAL_SCENARIOS.find((scenario) => scenario.id === 'swe-clean-pipeline')!.text
    const marker = 'EDITED BY HUMAN.'
    const edited = base.replace(
      'The expensive part was the week nobody noticed a failed deploy.',
      `The expensive part was the week nobody noticed a failed deploy. ${marker}`,
    )
    const selection = { start: 0, end: edited.indexOf(marker) }
    const facts = PROFESSION_FIXTURES['software-engineer'].approvedFacts

    const shortened = revisePost(edited, 'shorten', { selection, maxWords: 30, approvedFacts: facts })
    expect(shortened.unchangedOutsideSelection).toBe(true)
    expect(shortened.text).toContain(marker)
    expect(shortened.text.endsWith(edited.slice(selection.end))).toBe(true)

    const reangled = revisePost(edited, 'different angle', { selection })
    expect(reangled.unchangedOutsideSelection).toBe(true)
    expect(reangled.text).toContain(marker)
  })

  it('honest revision removes an invented number without inventing support', () => {
    const scenario = EDITORIAL_SCENARIOS.find(
      (entry) => entry.id === 'recruiting-unsupported-metric',
    )!
    const profile = PROFESSION_FIXTURES[scenario.profession]
    const result = revisePost(scenario.text, 'make it honest', {
      evidence: { persona: profile.role, facts: profile.approvedFacts },
      approvedFacts: profile.approvedFacts,
    })
    expect(result.applied).toContain('honest')
    expect(result.text).not.toContain('120')
    const before = extractMetricClaims(scenario.text).map((claim) => claim.text)
    const after = extractMetricClaims(result.text).map((claim) => claim.text)
    expect(after.every((text) => before.includes(text))).toBe(true)
  })
})

describe('visual prompt review', () => {
  const CLEAN =
    'Minimal editorial illustration of a deploy pipeline: a tangled manual script on the left, a short automated path on the right, dark graphite background, warm off-white lines, one amber accent, no text, 1.91:1.'

  it('accepts a specific prompt', () => {
    expect(checkVisualPrompt(CLEAN)).toEqual([])
    expect(isVisualPromptUsable(CLEAN)).toBe(true)
  })

  it('flags an empty prompt', () => {
    expect(checkVisualPrompt('').map((issue) => issue.label)).toEqual(['EMPTY_VISUAL_PROMPT'])
    expect(checkVisualPrompt(null).map((issue) => issue.label)).toEqual(['EMPTY_VISUAL_PROMPT'])
    expect(isVisualPromptUsable('   ')).toBe(false)
  })

  it('flags a placeholder prompt', () => {
    const labels = checkVisualPrompt(
      'Minimal illustration of [insert concept here], dark graphite background, no text, 1.91:1.',
    ).map((issue) => issue.label)
    expect(labels).toContain('VISUAL_PROMPT_TEMPLATE')
  })

  it('flags a prompt that stops mid-thought', () => {
    const labels = checkVisualPrompt(
      'Minimal editorial illustration of a deploy pipeline with a tangled manual script',
    ).map((issue) => issue.label)
    expect(labels).toContain('VISUAL_PROMPT_TRUNCATED')
  })

  it('flags a prompt that names a medium but no subject', () => {
    const labels = checkVisualPrompt('An image.').map((issue) => issue.label)
    expect(labels).toContain('VISUAL_PROMPT_TOO_GENERIC')
    expect(labels).toContain('VISUAL_PROMPT_TOO_SHORT')
  })

  it('flags unbalanced quotes or parentheses', () => {
    const labels = checkVisualPrompt(
      'Minimal illustration of a deploy pipeline (dark graphite background, warm off-white lines, no text, 1.91:1.',
    ).map((issue) => issue.label)
    expect(labels).toContain('VISUAL_PROMPT_UNBALANCED')
  })
})
