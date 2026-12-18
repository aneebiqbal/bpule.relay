/**
 * Screening-question state is tri-state.
 *
 * `unknown` means the source never showed the application form, so an empty
 * question list must not be read as "the client asked nothing" — Proposal Studio
 * would otherwise drop answers the client actually required, or invent some.
 */
import type { ScreeningQuestionsState } from '@/lib/domain/types'

export interface ResolvedScreeningQuestions {
  state: ScreeningQuestionsState
  /** The questions the generator may answer; empty unless they are known present. */
  asked: string[]
}

export function resolveScreeningQuestions(
  state: ScreeningQuestionsState | null | undefined,
  questions: string[] | null | undefined,
): ResolvedScreeningQuestions {
  const stored = state ?? 'unknown'
  const list = questions ?? []
  // A legacy row carrying questions but no recorded state still counts as present.
  const resolved: ScreeningQuestionsState = stored !== 'unknown'
    ? stored
    : list.length > 0 ? 'known_present' : 'unknown'
  return { state: resolved, asked: resolved === 'known_present' ? list : [] }
}
