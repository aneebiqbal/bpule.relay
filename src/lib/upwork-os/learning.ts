/**
 * Acquisition learning — observed patterns from confirmed applications only.
 *
 * A generated or copied proposal is never analysed here; only applications a
 * human confirmed as submitted. A missing reply is recorded as an observation,
 * never as proof that the proposal was poor. Every recommendation is a
 * hypothesis that a human must approve; nothing is written into a profile,
 * title or communication preference automatically.
 *
 * Pure: no database, no model call.
 */
import type { UpworkJob } from '@/lib/domain/types'
import { readUpworkJobFacts } from '@/lib/upwork/facts'
import { detectRole } from './matching'
import { reviewProposalQuality } from './quality'

export interface LearningApplication {
  applicationId: string
  job: UpworkJob
  profileId: string | null
  profileName: string | null
  profileVariantId: string | null
  proposalVersionId: string | null
  proposalText: string
  approach: string | null
  /** Proof actually cited, from the proposal version. */
  proofRefs: unknown[]
  connectsSpent: number | null
  submittedAt: string | null
  firstReplyAt: string | null
  interviewAt: string | null
  wonAt: string | null
  lostAt: string | null
  risks: string[]
}

export interface LearningFinding {
  code: string
  category: string
  severity: 'recurring' | 'isolated'
  observedCount: number
  examples: string[]
  recommendation: string
  /** The hypothesis a human is being asked to approve. */
  hypothesis: string
  learningCategory: string | null
}

export interface ApproachComparison {
  approach: string
  applications: number
  replies: number
  interviews: number
  wins: number
  replyRate: number | null
  sampleAdequate: boolean
}

export interface LearningReport {
  generatedAt: string
  applicationsConsidered: number
  confirmedSubmissions: number
  replies: number
  interviews: number
  wins: number
  connectsSpent: number
  findings: LearningFinding[]
  approaches: ApproachComparison[]
  /** Observations that are explicitly not defects. */
  observations: string[]
  /** True when the sample is too small to compare approaches. */
  sampleLimited: boolean
}

interface CodeMapping {
  category: string
  recommendation: string
  hypothesis: string
  learningCategory: string | null
}

const CODE_MAP: Record<string, CodeMapping> = {
  BANNED_PHRASE: {
    category: 'generic',
    recommendation: 'Remove banned/template openers and rewrite the opening around the client’s actual problem.',
    hypothesis: 'Generic openings reduce replies; a specific opening should perform better, but this is unproven until compared.',
    learningCategory: 'generic',
  },
  GENERIC_LANGUAGE: {
    category: 'generic',
    recommendation: 'Replace marketing shapes with a named project and the client’s own requirement.',
    hypothesis: 'Template language reads as AI output and lowers trust.',
    learningCategory: 'incorrect_tone',
  },
  NOT_SPECIFIC: {
    category: 'poor_relevance',
    recommendation: 'Name the client’s stack, problem or deliverable in the first two sentences.',
    hypothesis: 'Specific proposals are more credible than generic ones.',
    learningCategory: 'poor_relevance',
  },
  UNSUPPORTED_LEADERSHIP: {
    category: 'unsupported_claim',
    recommendation: 'Add a verified architecture/delivery example, or let a stronger profile apply.',
    hypothesis: 'Unsupported leadership claims damage credibility with senior clients.',
    learningCategory: 'unsupported_claim',
  },
  ROLE_EVIDENCE_GAP: {
    category: 'poor_relevance',
    recommendation: 'Check role suitability before spending Connects; do not present a keyword match as a role fit.',
    hypothesis: 'Role mismatches waste Connects and invite poor client experiences.',
    learningCategory: 'poor_relevance',
  },
  INVENTED_NUMBER: {
    category: 'unsupported_claim',
    recommendation: 'Delete invented metrics; quote only verified numbers from the proof block.',
    hypothesis: 'Invented numbers are a compliance and trust risk.',
    learningCategory: 'unsupported_claim',
  },
  TOO_LONG: {
    category: 'excessive_length',
    recommendation: 'Cut the proposal to the strongest proof and one next step (under ~200 words).',
    hypothesis: 'Shorter proposals are read more often by busy clients.',
    learningCategory: 'excessive_length',
  },
  TOO_SHORT: {
    category: 'generic',
    recommendation: 'Add one relevant example and a concrete first step.',
    hypothesis: 'Very thin proposals fail to establish credibility.',
    learningCategory: 'generic',
  },
  MISSING_SCREENING: {
    category: 'incorrect_next_action',
    recommendation: 'Answer every screening question the client asked.',
    hypothesis: 'Unanswered screening questions look careless.',
    learningCategory: 'incorrect_next_action',
  },
  COMMERCIAL_GAP: {
    category: 'incorrect_next_action',
    recommendation: 'Answer the rate/availability question the client asked.',
    hypothesis: 'Clients who ask about budget expect an answer.',
    learningCategory: 'incorrect_next_action',
  },
  OFF_PLATFORM: {
    category: 'compliance',
    recommendation: 'Keep pre-contract communication on Upwork; remove off-platform asks.',
    hypothesis: 'Off-platform asks violate Upwork’s requirements.',
    learningCategory: null,
  },
}

const RECURRING_THRESHOLD = 2

export interface ProfileVariantMetrics {
  profileId: string | null
  variantId: string | null
  label: string
  applications: number
  replies: number
  interviews: number
  wins: number
  connects: number
  replyRate: number | null
  firstAppliedAt: string | null
  lastAppliedAt: string | null
  observationDays: number
  sampleAdequate: boolean
}

/**
 * Compare applications, replies and interviews by profile version. This is a
 * correlated observation, never proof that a title caused a change: job
 * quality, proposal quality, sample size and market differences are called out.
 */
export function compareProfileVariants(applications: LearningApplication[], now: Date = new Date()): ProfileVariantMetrics[] {
  const groups = new Map<string, { profileId: string | null; variantId: string | null; rows: LearningApplication[] }>()
  for (const app of applications) {
    if (!app.submittedAt) continue
    const key = `${app.profileId ?? 'none'}|${app.profileVariantId ?? 'live'}`
    const row = groups.get(key) ?? { profileId: app.profileId, variantId: app.profileVariantId, rows: [] }
    row.rows.push(app)
    groups.set(key, row)
  }
  const metrics: ProfileVariantMetrics[] = [...groups.values()].map((row) => {
    const submitted = row.rows.filter((app) => app.submittedAt)
    const replies = submitted.filter((app) => app.firstReplyAt).length
    const connects = submitted.reduce((sum, app) => sum + (app.connectsSpent ?? 0), 0)
    const times = submitted.map((app) => Date.parse(app.submittedAt!)).filter((t) => Number.isFinite(t))
    const first = times.length ? new Date(Math.min(...times)) : null
    const last = times.length ? new Date(Math.max(...times)) : null
    const observationDays = first && last ? Math.max(1, Math.round((now.getTime() - first.getTime()) / 86_400_000)) : 0
    return {
      profileId: row.profileId,
      variantId: row.variantId,
      label: row.variantId ? `Variant ${row.variantId.slice(0, 8)}` : 'Live profile',
      applications: submitted.length,
      replies,
      interviews: submitted.filter((app) => app.interviewAt).length,
      wins: submitted.filter((app) => app.wonAt).length,
      connects,
      replyRate: submitted.length > 0 ? Math.round((replies / submitted.length) * 100) : null,
      firstAppliedAt: first?.toISOString() ?? null,
      lastAppliedAt: last?.toISOString() ?? null,
      observationDays,
      sampleAdequate: submitted.length >= 3 && observationDays >= 14,
    }
  })
  return metrics.sort((a, b) => b.applications - a.applications)
}

export function analyzeApplications(applications: LearningApplication[], now: Date = new Date()): LearningReport {
  const confirmed = applications.filter((app) => app.submittedAt)
  const codeCounts = new Map<string, { count: number; examples: string[] }>()
  let connectsSpent = 0
  let replies = 0
  let interviews = 0
  let wins = 0
  const noReply: string[] = []

  for (const app of confirmed) {
    connectsSpent += app.connectsSpent ?? 0
    if (app.firstReplyAt) replies += 1
    if (app.interviewAt) interviews += 1
    if (app.wonAt) wins += 1
    if (!app.firstReplyAt && app.submittedAt) {
      const ageDays = (now.getTime() - Date.parse(app.submittedAt)) / 86_400_000
      if (ageDays >= 14) noReply.push(app.job.title)
    }

    let review
    try {
      const facts = readUpworkJobFacts(app.job.rawInput ?? `${app.job.title}\n${app.job.description}`)
      review = reviewProposalQuality({
        text: app.proposalText,
        job: app.job,
        facts,
        role: detectRole(app.job.title, facts.title || app.job.description),
        evidence: app.proofRefs.map((ref) => String((ref as { safeClaim?: string; capability?: string })?.safeClaim ?? (ref as { capability?: string })?.capability ?? '')),
        roleSuitability: null,
      })
    } catch {
      review = null
    }
    for (const issue of review?.issues ?? []) {
      const entry = codeCounts.get(issue.code) ?? { count: 0, examples: [] }
      entry.count += 1
      if (entry.examples.length < 3) entry.examples.push(app.job.title)
      codeCounts.set(issue.code, entry)
    }
  }

  const findings: LearningFinding[] = [...codeCounts.entries()]
    .map(([code, value]) => {
      const mapping = CODE_MAP[code]
      if (!mapping) return null
      return {
        code,
        category: mapping.category,
        severity: value.count >= RECURRING_THRESHOLD ? 'recurring' : 'isolated',
        observedCount: value.count,
        examples: value.examples,
        recommendation: mapping.recommendation,
        hypothesis: mapping.hypothesis,
        learningCategory: mapping.learningCategory,
      } satisfies LearningFinding
    })
    .filter((row): row is LearningFinding => row !== null)
    .sort((a, b) => b.observedCount - a.observedCount)

  const byApproach = new Map<string, { applications: number; replies: number; interviews: number; wins: number }>()
  for (const app of confirmed) {
    const key = app.approach ?? 'unspecified'
    const row = byApproach.get(key) ?? { applications: 0, replies: 0, interviews: 0, wins: 0 }
    row.applications += 1
    if (app.firstReplyAt) row.replies += 1
    if (app.interviewAt) row.interviews += 1
    if (app.wonAt) row.wins += 1
    byApproach.set(key, row)
  }
  const approaches: ApproachComparison[] = [...byApproach.entries()].map(([approach, row]) => ({
    approach,
    ...row,
    replyRate: row.applications > 0 ? Math.round((row.replies / row.applications) * 100) : null,
    sampleAdequate: row.applications >= 3,
  }))

  const observations: string[] = []
  if (noReply.length > 0) {
    observations.push(`${noReply.length} confirmed application(s) have no recorded client reply after 14+ days. A missing reply is not evidence of a poor proposal.`)
  }
  const lowScore = confirmed.filter((app) => (app.job.canonicalScore ?? (app.job.score != null ? app.job.score * 10 : 55)) < 55)
  if (lowScore.length > 0) {
    observations.push(`${lowScore.length} confirmed application(s) were sent to jobs scoring below 55 — a job-selection observation, not a proposal-quality verdict.`)
  }

  return {
    generatedAt: now.toISOString(),
    applicationsConsidered: applications.length,
    confirmedSubmissions: confirmed.length,
    replies,
    interviews,
    wins,
    connectsSpent,
    findings,
    approaches,
    observations,
    sampleLimited: confirmed.length < 5,
  }
}
