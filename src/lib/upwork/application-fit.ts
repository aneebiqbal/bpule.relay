/**
 * Qualification evidence persisted with an Upwork application.
 *
 * Deterministic and pure: the job's stored canonical score/breakdown plus the
 * chosen sender's profile match. The retrospective backfill uses the same
 * builder so a historical row can never disagree with a fresh one — it is only
 * labelled `fit_evidence_retrospective` to stay honest about when it was
 * computed.
 */
import type { UpworkJob } from '@/lib/domain/types'
import type { UpworkJobMatchItem } from './match'

export interface ApplicationFitEvidence {
  fitScore: number | null
  fitReason: string | null
  risks: string[]
  profileMatch: UpworkJobMatchItem | null
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

export function buildApplicationFitEvidence(
  job: UpworkJob,
  profileMatch: UpworkJobMatchItem | null,
): ApplicationFitEvidence {
  const breakdown = (job.scoreBreakdown ?? null) as { reasons?: unknown; watchOut?: unknown } | null
  const reasons = stringArray(breakdown?.reasons)
  const watchOut = stringArray(breakdown?.watchOut)
  // `score` is the legacy 0–10 projection of the 0–100 canonical score.
  const fitScore = job.canonicalScore ?? (job.score != null ? Math.round(job.score * 10) : null)
  const fitReason = reasons[0] ?? (job.verdict ? `Verdict: ${job.verdict}` : null)
  return { fitScore, fitReason, risks: watchOut, profileMatch }
}
