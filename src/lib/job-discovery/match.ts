/**
 * Job Intelligence v2 — deterministic profile matching.
 *
 * Reuses the existing transparent ranker (`scoreJob`) so a score still
 * decomposes into visible factors. Hard eligibility is applied first: a
 * semantically similar job cannot become a high-confidence recommendation
 * when the seeker is confidently ineligible.
 */

import type { Job, JobMatch, JobSearchParams, JobSource, CvProfile, SalaryInfo } from '@/lib/jobs/types'
import { scoreJob } from '@/lib/jobs/rank-jobs'
import { estimateSeniority } from '@/lib/jobs/search-query'
import type { ProfileEvidence } from '@/lib/generation/sales-context'
import { countryFromLocation, evaluateEligibility, type JobEligibility, type SeekerPreferences } from './eligibility'
import { extractJobRequirements } from './requirements'
import { tokenizeSkill } from '@/lib/jobs/rank-jobs'
import type { DiscoveryJob } from './types'

export const MATCH_SCORE_VERSION = 4

export interface MatchProfile {
  profileId: string
  headline?: string | null
  location?: string | null
  timezone?: string | null
  preferredEngagementTypes?: string[]
  revision?: number | null
  yearsExperience?: number | null
  evidence: ProfileEvidence
}

export interface ComputedMatch {
  score: number
  category: 'excellent' | 'strong' | 'possible' | 'stretch' | 'not_eligible' | 'requires_verification'
  breakdown: JobMatch['breakdown']
  evidence: {
    matchedSkills: string[]
    missingSkills: string[]
    eligibility: JobEligibility | null
    eligibilityReasons: string[]
    proofUsed: Array<{ id: string; title: string; claim: string }>
  }
  explanation: string
}

function toJob(job: DiscoveryJob, skillsOverride?: string[]): Job {
  return {
    id: job.sourceJobId,
    source: job.sourceId as JobSource,
    sourceJobId: job.sourceJobId,
    title: job.title,
    company: job.company ?? '',
    companyLogo: job.companyLogo,
    location: job.locationRaw ?? '',
    country: job.locationRaw ?? undefined,
    locations: job.locationRaw ? [job.locationRaw] : [],
    remote: job.remote,
    hybrid: job.hybrid ?? false,
    onsite: job.onsite ?? false,
    employmentType: job.employmentType,
    seniority: job.seniority,
    skills: skillsOverride ?? job.skills ?? [],
    salary: job.salaryMin || job.salaryMax
      ? {
          min: job.salaryMin,
          max: job.salaryMax,
          currency: job.salaryCurrency,
          period: job.salaryPeriod as SalaryInfo['period'],
          raw: job.salaryRaw,
          normalizable: Boolean(job.salaryMin && job.salaryCurrency),
        }
      : null,
    description: job.description,
    excerpt: job.excerpt,
    categories: job.categories,
    postedAt: job.postedAt,
    expiresAt: job.expiresAt,
    applyUrl: job.applyUrl ?? job.sourceUrl ?? '',
    sourceUrl: job.sourceUrl,
    attribution: job.attribution,
  }
}

function buildCv(profile: MatchProfile): CvProfile {
  const evidence = profile.evidence
  const ai = evidence.aiContext ?? null
  const asStringArray = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
  const skills = [
    ...evidence.proofCards.flatMap((card) => card.tags),
    ...evidence.proofCards.map((card) => card.capability),
    ...evidence.portfolioProjects.flatMap((project) => project.technologies ?? []),
    ...evidence.experience.map((experience) => experience.role).filter((role): role is string => Boolean(role)),
    // Approved AI context is part of the current dossier. A stale context is
    // null (see approvedAiContext), so it can never silently contribute.
    ...asStringArray(ai?.capabilities),
    ...asStringArray(ai?.technologies),
  ]
  const primaryRole = profile.headline?.trim() || evidence.proofCards[0]?.capability || 'Professional'
  return {
    primaryRole,
    alternativeRoles: evidence.experience.map((experience) => experience.role).filter((role): role is string => Boolean(role)).slice(0, 4),
    skills: [...new Set(skills.map((skill) => skill.trim()).filter(Boolean))].slice(0, 30),
    seniority: estimateSeniority(profile.headline ?? undefined),
    location: profile.location ?? undefined,
    country: countryFromLocation(profile.location) ?? undefined,
  }
}

/**
 * Capability tokens that carry approved evidence only: verified or strong proof
 * cards, plus recorded role history. Self-declared feed tags and unverified
 * claims are deliberately excluded from the mandatory gate.
 */
function approvedCapabilityTokens(evidence: ProfileEvidence): Set<string> {
  const tokens = new Set<string>()
  for (const card of evidence.proofCards) {
    if (!card.verified && card.strength !== 'strong') continue
    for (const token of tokenizeSkill(card.capability)) tokens.add(token)
    for (const tag of card.tags ?? []) for (const token of tokenizeSkill(tag)) tokens.add(token)
  }
  for (const role of evidence.experience) {
    if (!role.role) continue
    for (const token of tokenizeSkill(role.role)) tokens.add(token)
  }
  return tokens
}

function parseEligibility(value: unknown): JobEligibility | null {
  if (!value || typeof value !== 'object') return null
  return value as JobEligibility
}

export function computeJobMatch(job: DiscoveryJob, profile: MatchProfile, verificationStatus?: string): ComputedMatch {
  const cv = buildCv(profile)
  const params: JobSearchParams = { query: '', remote: true }
  const requirements = extractJobRequirements(job)
  const targetSkills = requirements.requiredSkills.length > 0 ? requirements.requiredSkills : (job.skills ?? [])
  const base = scoreJob(toJob(job, targetSkills), cv, params)
  const eligibility = parseEligibility((job as DiscoveryJob & { eligibility?: unknown }).eligibility)
  const prefs: SeekerPreferences = {
    country: cv.country,
    location: profile.location ?? undefined,
    timezone: profile.timezone ?? undefined,
    employmentPreference: profile.preferredEngagementTypes?.join(', '),
  }
  const verdict = eligibility ? evaluateEligibility(eligibility, prefs) : { eligible: true, confidence: 'unknown' as const, reasons: ['Eligibility was not classified.'] }

  const proofUsed = profile.evidence.proofCards
    .filter((card) => card.verified || card.strength === 'strong')
    .slice(0, 4)
    .map((card) => ({ id: card.id, title: card.capability, claim: card.safeClaim }))

  // Skill gaps use the filtered technical requirements, not the raw feed tags
  // (which contain noise like "admin", "api", "backend").
  const requiredSkills = requirements.requiredSkills.length > 0 ? requirements.requiredSkills : (job.skills ?? [])
  const cvTokens = new Set(cv.skills.flatMap(tokenizeSkill))
  const matchedSkills = requiredSkills.filter((skill) => tokenizeSkill(skill).some((token) => cvTokens.has(token)))
  const missingSkills = requiredSkills.filter((skill) => !tokenizeSkill(skill).some((token) => cvTokens.has(token)))
  // A mandatory-requirement mismatch is a hard incompatibility. Generic feed
  // vocabulary ("marketing", "business") must never rescue it.
  const mandatoryMismatch = requiredSkills.length > 0 && matchedSkills.length === 0

  // Mandatory requirement gates. A high heuristic score cannot promote a role
  // whose required skills, seniority or experience are not supported by
  // approved evidence. This is what keeps an irrelevant engineering role away
  // from a digital-growth specialist: no approved overlap means no
  // recommendation, whatever the raw feed tags say.
  const approvedTokens = approvedCapabilityTokens(profile.evidence)
  const gateReasons: string[] = []
  let gateCap: number | null = null
  const requiredForGate = requirements.requiredSkills
  const approvedHits = requiredForGate.filter((skill) =>
    tokenizeSkill(skill).some((token) => approvedTokens.has(token)),
  )
  if (requiredForGate.length > 0 && approvedHits.length === 0) {
    gateCap = 45
    gateReasons.push(`No required skill is supported by approved evidence (${requiredForGate.slice(0, 3).join(', ')}).`)
  } else if (requiredForGate.length > 0 && approvedHits.length / requiredForGate.length < 0.25) {
    gateCap = 55
    gateReasons.push(`Only ${approvedHits.length} of ${requiredForGate.length} required skills are supported by approved evidence.`)
  }

  const SENIORITY_GATE_RANK: Record<string, number> = {
    intern: 0, internship: 0, junior: 1, 'entry-level': 1, mid: 2, 'mid-level': 2, intermediate: 2,
    senior: 3, 'senior-level': 3, lead: 4, staff: 4, manager: 4, principal: 5, architect: 5,
    head: 5, executive: 6,
  }
  const jobSeniorityRank = requirements.seniority ? SENIORITY_GATE_RANK[requirements.seniority.toLowerCase()] ?? null : null
  const cvSeniorityRank = cv.seniority ? SENIORITY_GATE_RANK[cv.seniority.toLowerCase()] ?? null : null
  if (jobSeniorityRank != null && cvSeniorityRank != null && jobSeniorityRank > cvSeniorityRank + 2) {
    gateCap = Math.min(gateCap ?? 100, 55)
    gateReasons.push('The posting is significantly more senior than the approved experience.')
  }
  if (
    requirements.yearsExperience.min != null
    && profile.yearsExperience != null
    && requirements.yearsExperience.min > profile.yearsExperience + 2
  ) {
    gateCap = Math.min(gateCap ?? 100, 60)
    gateReasons.push('The posting requires more years of experience than the approved record.')
  }


  let score = base.score
  let category: ComputedMatch['category']
  const reasons: string[] = []

  if (mandatoryMismatch) {
    score = Math.min(score, 15)
    category = 'not_eligible'
    reasons.push(`No required technical skill is evidenced (${requiredSkills.slice(0, 3).join(', ')})`)
  } else if (!verdict.eligible && verdict.confidence === 'confirmed') {
    score = Math.min(score, 15)
    category = 'not_eligible'
    reasons.push(...verdict.reasons)
  } else if (!verdict.eligible && verdict.confidence === 'unknown') {
    score = Math.min(score, 45)
    category = 'requires_verification'
    reasons.push(...verdict.reasons)
  } else if (verificationStatus === 'verification_needed' || verificationStatus === 'source_unavailable') {
    score = Math.min(score, 55)
    category = 'requires_verification'
    reasons.push('The listing has not been verified at its original source yet.')
  } else if (score >= 80) {
    category = 'excellent'
  } else if (score >= 65) {
    category = 'strong'
  } else if (score >= 50) {
    category = 'possible'
  } else {
    category = 'stretch'
  }

  if (gateCap != null) {
    score = Math.min(score, gateCap)
    if (category !== 'not_eligible') {
      category = gateCap <= 45 ? 'requires_verification' : 'stretch'
    }
    reasons.push(...gateReasons)
  }

  if (category !== 'not_eligible' && verdict.reasons.length > 0 && verdict.eligible) {
    reasons.push(...verdict.reasons)
  }

  const explanation = [
    base.summary,
    eligibility?.explanation ?? 'Eligibility was not classified.',
    ...reasons,
  ].filter(Boolean).join(' ')

  return {
    score: Math.round(score),
    category,
    breakdown: base.breakdown,
    evidence: {
      matchedSkills,
      missingSkills,
      eligibility,
      eligibilityReasons: verdict.reasons,
      proofUsed,
    },
    explanation,
  }
}

