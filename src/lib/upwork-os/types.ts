/**
 * Upwork Revenue OS — shared types.
 *
 * The OS is a presentation and decision layer over the canonical Upwork
 * authorities (upwork_jobs, upwork_applications, upwork_messages,
 * upwork_proposal_versions). It never redefines a job score, a lifecycle
 * status or an application; it adds capture history, freshness, org-wide
 * matching, referrals, profile intelligence and commercial outcomes.
 */
import type { UpworkJob, UpworkJobStatus } from '@/lib/domain/types'

export type FreshnessState = 'fresh' | 'priority' | 'stale' | 'unverified'

export interface FreshnessPolicy {
  enabled: boolean
  freshMinutes: number
  priorityMinutes: number
}

/**
 * Configurable internal Connects budgets. These are Relay-side accounting
 * limits — Upwork does not provide an organizational spend cap.
 */
export interface ConnectsBudgetPolicy {
  dailyBudget: number | null
  weeklyBudget: number | null
  monthlyBudget: number | null
  /** Warn when confirmed spend crosses this percentage of the active budget. */
  warningPercent: number | null
  /** Spend above this requires an authorized exception before further work. */
  approvalThreshold: number | null
}

export interface ProfileBudget {
  profileId: string
  dailyBudget: number | null
  weeklyBudget: number | null
  monthlyBudget: number | null
}

export interface ConnectsException {
  id: string
  profileId: string | null
  repId: string | null
  reason: string
  amount: number | null
  approvedBy: string | null
  expiresAt: string | null
  createdAt: string
}

export type OrgPolicy = FreshnessPolicy & ConnectsBudgetPolicy

/** The profile version a confirmed submission actually used. */
export interface SubmissionProfile {
  id: string
  jobId: string
  applicationId: string | null
  profileId: string | null
  profileVariantId: string | null
  proposalVersionId: string | null
  proposalApproach: string | null
  connectsSpent: number | null
  submittedAt: string
  applicantProfileId: string | null
  preparerRepId: string | null
  agencyName: string | null
  agencyAuthorized: boolean
  deliveryProfileId: string | null
  attributionNote: string | null
}

export interface Freshness {
  state: FreshnessState
  /** Minutes since the source-reported posting time; null when unknown. */
  ageMinutes: number | null
  /** Source-reported posting time, when the paste stated one. */
  postedAt: string | null
  /** Capture time — never used as the posting time. */
  capturedAt: string | null
  reason: string
  /** Minutes until the rapid cutoff closes; null when unknown or already past. */
  minutesRemaining: number | null
}

export type MatchRecommendation = 'apply' | 'consider' | 'weak' | 'no_match'

/** The three independent concepts the OS keeps separate. */
export interface OrgCandidateMatch {
  profileId: string
  name: string
  /** Job attractiveness: the canonical job score, independent of any profile. */
  attractiveness: number
  /** Professional profile suitability for THIS role, 0–100. */
  suitability: number
  /** Confidence in the supporting evidence, 0–1. */
  confidence: number
  recommendation: MatchRecommendation
  /** True when the overlap is keywords only and role evidence is weak. */
  keywordOnly: boolean
  reasons: string[]
  evidence: string[]
  missing: string[]
  risks: string[]
  eligible: boolean
  eligibilityBlockers: string[]
}

export interface OrgMatchReport {
  jobId: string
  candidates: OrgCandidateMatch[]
  bestProfileId: string | null
  bestReason: string | null
  /** True when at least two candidates carry real knowledge. */
  comparisonReady: boolean
  generatedAt: string
}

export interface CaptureVersion {
  id: string
  jobId: string
  sourceUrl: string | null
  sourceKey: string
  sourceHash: string
  extractedFields: Record<string, unknown>
  extractionVersion: string | null
  provider: string | null
  degraded: boolean
  capturedAt: string
  firstSeenAt: string
  lastSeenAt: string
  isDuplicate: boolean
}

export interface RepAction {
  id: string
  kind:
    | 'client_reply'
    | 'interview'
    | 'offer'
    | 'fresh_opportunity'
    | 'referral'
    | 'approved_proposal'
    | 'profile_input'
    | 'profile_optimization'
    | 'research'
  jobId: string | null
  jobTitle: string | null
  profileId: string | null
  profileName: string | null
  title: string
  why: string
  deadline: string | null
  evidence: string
  cta: string
  href: string
  priority: number
}

export interface CommercialOutcome {
  jobId: string
  stage: 'offer' | 'negotiation' | 'won' | 'lost'
  agreedRate: number | null
  currency: string
  agreedScope: string | null
  revenueAgreed: number | null
  revenueInvoiced: number | null
  revenueCollected: number | null
  confirmedAt: string | null
  notes: string | null
}

export interface ConversationContext {
  jobId: string
  relationshipState: string
  agreedRequirements: string[]
  unresolvedQuestions: string[]
  promises: string[]
  updatedAt: string
}

export interface JobDetailBundle {
  job: UpworkJob
  status: UpworkJobStatus
  freshness: Freshness
  captures: CaptureVersion[]
  matches: OrgMatchReport
  referrals: unknown[]
  conversation: ConversationContext | null
  outcome: CommercialOutcome | null
}
