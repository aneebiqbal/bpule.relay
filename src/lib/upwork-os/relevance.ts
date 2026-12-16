/**
 * Job relevance — delegated to the canonical qualification bands.
 *
 * No surface may keep its own canonical-score cut-off; "relevant" is the
 * canonical WORTH_PURSUING band or better, so the threshold lives in one
 * authority (`qualifyCanonicalScore`).
 */
import { qualifyCanonicalScore } from '@/lib/scoring/qualification'

export function isRelevantCanonicalScore(canonicalScore: number | null | undefined): boolean {
  if (canonicalScore == null || !Number.isFinite(canonicalScore)) return false
  const qualification = qualifyCanonicalScore(canonicalScore).qualification
  return qualification === 'STRONG' || qualification === 'WORTH_PURSUING'
}

/** A job is relevant when its stored canonical score reaches the canonical band. */
export function isRelevantJob(job: { canonicalScore?: number | null; score?: number | null }): boolean {
  const canonical = job.canonicalScore ?? (job.score != null ? Math.round(job.score * 10) : null)
  return isRelevantCanonicalScore(canonical)
}
