/**
 * Daily digest — pure aggregation.
 *
 * The service fetches rows and calls `buildDigest`; nothing here touches the
 * database, so the aggregation is deterministic and directly testable.
 */

import {
  FEEDBACK_STATES,
  summarizeOutcomes,
  type FeedbackState,
  type OutcomeRow,
  type OutcomeSummary,
} from './feedback'

export const DIGEST_WINDOW_DAYS = 7
export const DAY_MS = 86_400_000

export interface DigestDecisionRow {
  subjectType: string
  subjectId: string
  decision: string
  rationale?: string | null
  source?: string | null
  actorRepId?: string | null
  createdAt: string
}

export interface DigestFeedbackRow {
  recommendationKey: string
  state: FeedbackState
  subjectType?: string | null
  subjectId?: string | null
  createdAt: string
}

export interface StaleRecommendation {
  recommendationKey: string
  subjectType: string | null
  subjectId: string | null
  lastTouchedAt: string
}

export interface DigestInput {
  orgId: string
  generatedAt: string
  windowDays: number
  decisions: readonly DigestDecisionRow[]
  feedback: readonly DigestFeedbackRow[]
  staleRecommendations: readonly StaleRecommendation[]
  researchCacheReuses: number
  researchRuns: number
  outcomes?: readonly OutcomeRow[]
}

export interface DigestPayload {
  orgId: string
  generatedAt: string
  windowDays: number
  decisionCount: number
  recentDecisions: DigestDecisionRow[]
  feedback: {
    total: number
    byState: Record<FeedbackState, number>
    acceptanceRate: number
  }
  staleRecommendations: StaleRecommendation[]
  researchCache: {
    runs: number
    reuses: number
    reuseRate: number
  }
  outcomes: Record<string, OutcomeSummary>
}

/**
 * A recommendation is stale when its last feedback signal is older than the
 * window. Deterministic: max created_at per key, oldest first in the output.
 *
 * shortcut: "subject changed" staleness is not detected — it would need the
 * live recommendation payload. Upgrade when the next-action surface exposes a
 * recommendation version.
 */
export function computeStaleRecommendations(
  feedbackRows: readonly DigestFeedbackRow[],
  windowDays: number,
  nowIso: string,
): StaleRecommendation[] {
  const now = Date.parse(nowIso)
  const cutoff = now - windowDays * DAY_MS
  const lastTouched = new Map<string, { lastTouchedAt: string; subjectType: string | null; subjectId: string | null }>()

  for (const row of feedbackRows) {
    if (!row || typeof row.recommendationKey !== 'string' || !row.createdAt) continue
    const parsed = Date.parse(row.createdAt)
    if (!Number.isFinite(parsed)) continue
    const existing = lastTouched.get(row.recommendationKey)
    if (!existing || parsed > Date.parse(existing.lastTouchedAt)) {
      lastTouched.set(row.recommendationKey, {
        lastTouchedAt: row.createdAt,
        subjectType: row.subjectType ?? null,
        subjectId: row.subjectId ?? null,
      })
    }
  }

  return [...lastTouched.entries()]
    .filter(([, value]) => Date.parse(value.lastTouchedAt) < cutoff)
    .map(([recommendationKey, value]) => ({ recommendationKey, ...value }))
    .sort((a, b) => a.lastTouchedAt.localeCompare(b.lastTouchedAt))
}

export function buildDigest(input: DigestInput): DigestPayload {
  const byState: Record<FeedbackState, number> = {
    accepted: 0,
    edited: 0,
    dismissed: 0,
    rejected: 0,
  }
  for (const state of FEEDBACK_STATES) byState[state] = 0
  for (const row of input.feedback) {
    if (row && isState(row.state)) byState[row.state] += 1
  }
  const total = input.feedback.length
  const accepted = byState.accepted + byState.edited
  const runs = Math.max(0, input.researchRuns)

  return {
    orgId: input.orgId,
    generatedAt: input.generatedAt,
    windowDays: input.windowDays,
    decisionCount: input.decisions.length,
    recentDecisions: [...input.decisions],
    feedback: {
      total,
      byState,
      acceptanceRate: total === 0 ? 0 : accepted / total,
    },
    staleRecommendations: [...input.staleRecommendations],
    researchCache: {
      runs,
      reuses: Math.max(0, input.researchCacheReuses),
      reuseRate: runs === 0 ? 0 : Math.max(0, input.researchCacheReuses) / runs,
    },
    outcomes: summarizeOutcomes(input.outcomes ?? []),
  }
}

function isState(value: unknown): value is FeedbackState {
  return typeof value === 'string' && (FEEDBACK_STATES as readonly string[]).includes(value)
}
