/**
 * Apply/skip reasoning for an Upwork job — deterministic, rep-readable.
 *
 * The score already bands the job; this turns the band plus the canonical
 * breakdown into one explicit decision with a reason. It never invents a new
 * threshold: `apply` requires the same minimum the apply route enforces, and
 * `skip` names the cap or the missing score that caused it.
 */
import type { UpworkJobVerdict } from '@/lib/domain/types'

/** Mirrors MIN_SCORE_TO_APPLY in the apply route. One source of truth for advice. */
export const UPWORK_APPLY_MIN_SCORE = 6

export interface UpworkDecisionInput {
  verdict: UpworkJobVerdict | null
  /** Legacy 0–10 score (the canonical 0–100 score divided by ten). */
  score: number | null
  reasons?: string[]
  watchOut?: string[]
  suspicious?: string[]
  profileMatchScore?: number | null
  minScore?: number
}

export interface UpworkApplySkipDecision {
  action: 'apply' | 'skip'
  /** One sentence a rep can read without opening the breakdown. */
  reason: string
  reasons: string[]
  risks: string[]
}

export function decideUpworkApplication(input: UpworkDecisionInput): UpworkApplySkipDecision {
  const min = input.minScore ?? UPWORK_APPLY_MIN_SCORE
  const score = input.score
  const watchOut = [...(input.watchOut ?? [])]
  const suspicious = [...new Set(input.suspicious ?? [])]

  if (input.verdict === 'skip') {
    return {
      action: 'skip',
      reason: `Job verdict is skip${score != null ? ` (${score}/10)` : ''}`,
      reasons: [],
      risks: dedupe([...suspicious, ...watchOut]),
    }
  }
  if (score == null) {
    return { action: 'skip', reason: 'Job is not scored — analyze it before spending a Connect.', reasons: [], risks: dedupe(watchOut) }
  }
  if (score < min) {
    return {
      action: 'skip',
      reason: `Score ${score}/10 is below the apply threshold of ${min}/10`,
      reasons: [],
      risks: dedupe(watchOut),
    }
  }

  const reasons = [...(input.reasons ?? [])]
  const matchNote = input.profileMatchScore != null ? `Best profile match ${Math.round(input.profileMatchScore)}%` : null
  if (matchNote) reasons.push(matchNote)
  if (reasons.length === 0) reasons.push(`Meets the apply threshold at ${score}/10`)

  return { action: 'apply', reason: reasons[0], reasons: dedupe(reasons), risks: dedupe([...suspicious, ...watchOut]) }
}

function dedupe(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}
