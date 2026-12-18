/**
 * Upwork opportunity → developer match.
 *
 * One call answers "should we pursue this, and who is the best developer to
 * send?" The job score and the profile match stay independent (upwork_score_v1):
 * the job score never depends on which profile is chosen, and the profile match
 * reuses the canonical sender routing engine. No AI call, no new ranking.
 */
import type { UpworkJob } from '@/lib/domain/types'
import type { SenderProfile } from '@/lib/relay/sender-routing-engine'
import { readUpworkJobFacts, type UpworkJobFacts } from './facts'
import { matchProfilesToJob, scoreUpworkFacts, type UpworkJobScore } from './score'

export interface UpworkJobMatchItem {
  profileId: string
  name: string
  role: string | null
  platform: string | null
  /** Relative ranking score (0–100) within this candidate set. */
  matchScore: number
  /** Absolute suitability (0–100) for this role, independent of candidate count. */
  suitability: number
  /** False when a mandatory requirement is not evidenced. */
  eligible: boolean
  confidence: number
  reasons: string[]
  risks: string[]
  primaryProof: string | null
  knowledgeReady: boolean
  accessibleToRep: boolean
}

export interface UpworkJobMatch {
  jobId: string
  title: string
  status: UpworkJob['status']
  score: UpworkJobScore
  matches: UpworkJobMatchItem[]
  bestProfileId: string | null
  comparisonReady: boolean
  generatedAt: string
}

export function upworkJobFacts(job: UpworkJob): UpworkJobFacts {
  const raw = job.rawInput ?? [job.title, job.description].filter(Boolean).join('\n')
  return readUpworkJobFacts(raw)
}

/**
 * Rank the eligible Upwork profiles for one job. `eligibleProfileIds` is the
 * acting rep's assigned Upwork profiles — the assignment is the authority, so a
 * profile's platform column is not used to filter here.
 */
export function matchUpworkJob(
  job: UpworkJob,
  senders: SenderProfile[],
  eligibleProfileIds?: Set<string> | null,
  currentSenderId?: string | null,
): UpworkJobMatch {
  const facts = upworkJobFacts(job)
  const score = scoreUpworkFacts(facts, {
    overrides: {
      hourlyRateMin: job.hourlyRateMin,
      hourlyRateMax: job.hourlyRateMax,
      fixedBudget: job.budgetMin ?? job.budgetMax ?? null,
      proposalCount: job.proposalCount,
      skills: job.requiredSkills.length ? job.requiredSkills : null,
      description: job.description || null,
      title: job.title || null,
    },
  })
  const routing = matchProfilesToJob(facts, senders, currentSenderId ?? null, eligibleProfileIds ?? null)
  return {
    jobId: job.id,
    title: job.title,
    status: job.status,
    score,
    matches: routing.rankings.map((entry) => ({
      profileId: entry.senderId,
      name: entry.name ?? entry.senderId,
      role: entry.role,
      platform: entry.platform,
      matchScore: Math.round(entry.profileMatch ?? 0),
      suitability: Math.round(entry.suitability ?? 0),
      eligible: entry.eligible !== false,
      confidence: Math.round((entry.confidence ?? 0) * 100) / 100,
      reasons: entry.reasons,
      risks: entry.risks,
      primaryProof: entry.primaryProof,
      knowledgeReady: entry.knowledgeReady,
      accessibleToRep: entry.accessibleToRep,
    })),
    bestProfileId: routing.bestSenderId,
    comparisonReady: routing.comparisonReady,
    generatedAt: routing.generatedAt,
  }
}
