/**
 * Recommendation feedback — pure state machine and bounded weighting.
 *
 * No I/O, no clocks, no AI. Deterministic so the same rows always produce the
 * same weights, counts and stale set.
 *
 * Hard rule: a feedback event NEVER mutates a preference. `applyFeedbackWeights`
 * is advisory output for the digest only — turning it into policy requires an
 * explicit, reversible preference proposal. One rejection must not silently
 * rewrite communication policy, so every event is capped at ±0.05 and the
 * result is clamped to 0..1.
 */

export const FEEDBACK_STATES = ['accepted', 'edited', 'dismissed', 'rejected'] as const
export type FeedbackState = (typeof FEEDBACK_STATES)[number]

export function isFeedbackState(value: unknown): value is FeedbackState {
  return typeof value === 'string' && (FEEDBACK_STATES as readonly string[]).includes(value)
}

/**
 * Allowed follow-up states for one recommendation.
 *
 *   null       → any state (first signal)
 *   accepted   → terminal (the action was taken)
 *   edited     → terminal (a variant was taken)
 *   dismissed  → accepted | edited | rejected (soft signal, can be revisited)
 *   rejected   → terminal (explicit no)
 */
const TRANSITIONS: Record<FeedbackState, readonly FeedbackState[]> = {
  accepted: [],
  edited: [],
  dismissed: ['accepted', 'edited', 'rejected'],
  rejected: [],
}

export function canTransition(
  state: FeedbackState | null,
  next: FeedbackState,
): boolean {
  if (!isFeedbackState(next)) return false
  if (state === null) return true
  if (!isFeedbackState(state)) return false
  return TRANSITIONS[state].includes(next)
}

/**
 * Per-event weight delta. Bounded by construction: the largest single-event
 * move is ±0.05, and `applyFeedbackWeights` clamps to 0..1 after every step.
 */
export const FEEDBACK_WEIGHT_DELTA: Record<FeedbackState, number> = {
  accepted: 0.05,
  edited: 0.02,
  dismissed: -0.05,
  rejected: -0.05,
}

export interface WeightedFeedbackRow {
  recommendationKey: string
  state: FeedbackState
}

/**
 * Fold feedback rows into per-recommendation-key weights.
 *
 * Unknown keys start at 0.5 (neutral). Rows are applied in the order given, so
 * callers must pass a stable order (newest-last or oldest-first) — the service
 * passes ascending created_at.
 */
export function applyFeedbackWeights(
  weights: Record<string, number>,
  feedbackRows: readonly WeightedFeedbackRow[],
): Record<string, number> {
  const next: Record<string, number> = { ...weights }
  for (const row of feedbackRows) {
    if (!row || typeof row.recommendationKey !== 'string') continue
    const current = typeof next[row.recommendationKey] === 'number' ? next[row.recommendationKey] : 0.5
    const delta = FEEDBACK_WEIGHT_DELTA[row.state]
    if (!delta) continue
    next[row.recommendationKey] = clamp01(current + delta)
  }
  return next
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5
  return Math.min(1, Math.max(0, value))
}

export type OutcomeKind = 'won' | 'lost' | 'replied'

export interface OutcomeRow {
  recommendationKey: string
  outcome: string
}

export interface OutcomeSummary {
  won: number
  lost: number
  replied: number
  total: number
}

/**
 * Link a recommendation key to real outcomes. Unknown outcome strings are
 * counted in `total` only, so the summary never fabricates a won/lost signal.
 */
export function summarizeOutcomes(
  rows: readonly OutcomeRow[],
): Record<string, OutcomeSummary> {
  const out: Record<string, OutcomeSummary> = {}
  for (const row of rows) {
    if (!row || typeof row.recommendationKey !== 'string') continue
    const summary = out[row.recommendationKey] ?? { won: 0, lost: 0, replied: 0, total: 0 }
    if (row.outcome === 'won') summary.won += 1
    else if (row.outcome === 'lost') summary.lost += 1
    else if (row.outcome === 'replied') summary.replied += 1
    summary.total += 1
    out[row.recommendationKey] = summary
  }
  return out
}
