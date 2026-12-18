/**
 * Screening-question state is tri-state. `unknown` must never be collapsed to
 * "none", or Proposal Studio invents (or silently drops) client questions.
 */
import { describe, expect, it } from 'vitest'
import { resolveScreeningQuestions } from '@/lib/upwork/screening-state'

describe('resolveScreeningQuestions', () => {
  it('keeps an explicit known-absent even when the list is empty', () => {
    expect(resolveScreeningQuestions('known_absent', [])).toEqual({ state: 'known_absent', asked: [] })
  })

  it('answers exactly the recorded questions when present', () => {
    expect(resolveScreeningQuestions('known_present', ['Q1?', 'Q2?'])).toEqual({
      state: 'known_present',
      asked: ['Q1?', 'Q2?'],
    })
  })

  it('never answers questions while the state is unknown', () => {
    // A stale/partial capture may still carry a question-shaped line; without a
    // confirmed form it must not be treated as the client's actual list.
    expect(resolveScreeningQuestions('unknown', [])).toEqual({ state: 'unknown', asked: [] })
  })

  it('upgrades a legacy row that has questions but no recorded state', () => {
    expect(resolveScreeningQuestions(undefined, ['Q1?'])).toEqual({ state: 'known_present', asked: ['Q1?'] })
  })

  it('leaves a legacy empty row unknown rather than promising there are none', () => {
    expect(resolveScreeningQuestions(null, [])).toEqual({ state: 'unknown', asked: [] })
    expect(resolveScreeningQuestions(undefined, undefined)).toEqual({ state: 'unknown', asked: [] })
  })
})
