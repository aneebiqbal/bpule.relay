/**
 * Profile Match Engine — reusable service for matching a profile to an opportunity.
 *
 * Answers: "Is this opportunity good for THIS sender profile?"
 *
 * Used by:
 * - LinkedIn lead extraction (prospect/analyze)
 * - Upwork job analysis
 * - Lead referral (recommend better profile)
 *
 * Input: opportunity capabilities + profile data
 * Output: match score, matching/missing capabilities, relevant proof, confidence
 */

// Profile match types defined locally

import { buildRequirementFromCapabilities } from '@/lib/professional-suitability/requirements'
import { evaluateProfessionalSuitability, type SuitableProfile } from '@/lib/professional-suitability/suitability'

export interface ProfileMatchInput {
  opportunityCapabilities: string[]    // tech stack, skills needed
  opportunityIndustries: string[]      // industry context
  opportunitySeniority?: string        // seniority level
  opportunityType: 'lead' | 'upwork_job'
  /** Role/title text so ambiguous requirement terms resolve consistently. */
  roleHint?: string | null
  /** Full source text for the same purpose. */
  sourceText?: string | null
  leadId?: string
  jobId?: string
}

export interface ProfileData {
  profileId: string
  identityName: string
  skills: string[]
  technologies: string[]
  expertise: string[]
  industries: string[]
  allowedClaims: string[]
  projects?: ProofItem[]
  reviews?: ReviewItem[]
}

export interface ProofItem {
  id: string
  title: string
  description?: string
  technologies: string[]
  clientName?: string
  reviewQuote?: string
}

export interface ReviewItem {
  id: string
  clientName: string
  rating: number
  comment?: string
}

export interface ProfileMatchResult {
  profileId: string
  identityName: string
  matchScore: number           // 0-100
  matchingCapabilities: string[]
  missingCapabilities: string[]
  relevantProof: ProofItem[]
  confidence: number           // 0-1
  reason: string
}

/**
 * Compute match between an opportunity and a single profile.
 *
 * The score is the canonical professional suitability from
 * `src/lib/professional-suitability/` — the same number every other surface
 * reports for this profile and opportunity. This module only adapts the local
 * `ProfileData` shape to it.
 */
export function computeProfileMatch(
  input: ProfileMatchInput,
  profile: ProfileData,
): ProfileMatchResult {
  const requirement = buildRequirementFromCapabilities({
    capabilities: input.opportunityCapabilities,
    industries: input.opportunityIndustries,
    roleHint: input.roleHint ?? null,
    sourceText: input.sourceText ?? null,
    yearsExperience: seniorityToYears(input.opportunitySeniority),
  })

  const skills = [...profile.skills, ...profile.technologies, ...profile.expertise]
  const proof = (profile.projects ?? []).map((proj) => ({
    text: `${proj.title} ${proj.description ?? ''}`.trim(),
    tags: proj.technologies ?? [],
    strong: true,
    verified: false,
  }))
  const suitable: SuitableProfile = {
    id: profile.profileId,
    name: profile.identityName,
    role: null,
    skills,
    industries: profile.industries,
    proof,
  }

  if (requirement.mandatoryCapabilities.length > 0 && skills.length === 0 && proof.length === 0) {
    return {
      profileId: profile.profileId,
      identityName: profile.identityName,
      matchScore: 0,
      matchingCapabilities: [],
      missingCapabilities: requirement.mandatoryCapabilities,
      relevantProof: [],
      confidence: 0.3,
      reason: 'No matching skills or technologies found.',
    }
  }

  const outcome = evaluateProfessionalSuitability(suitable, requirement)
  const relevantProof = (profile.projects || []).filter((proj) =>
    outcome.matchedCapabilities.some((m) => proj.technologies.some((t) => normalize(t) === normalize(m))),
  ).slice(0, 3)

  return {
    profileId: profile.profileId,
    identityName: profile.identityName,
    matchScore: outcome.suitability,
    matchingCapabilities: outcome.matchedCapabilities,
    missingCapabilities: requirement.mandatoryCapabilities.filter((c) => !outcome.matchedCapabilities.includes(c)),
    relevantProof,
    confidence: outcome.confidence,
    reason: outcome.reasons[0] ?? 'No specific match data.',
  }
}

/**
 * Rank multiple profiles against one opportunity.
 * Returns sorted by match score descending.
 */
export function rankProfilesForOpportunity(
  input: ProfileMatchInput,
  profiles: ProfileData[],
): ProfileMatchResult[] {
  return profiles
    .map(profile => computeProfileMatch(input, profile))
    .sort((a, b) => b.matchScore - a.matchScore)
}

/**
 * Get the best profile recommendation for an opportunity.
 */
export function recommendBestProfile(
  input: ProfileMatchInput,
  profiles: ProfileData[],
  currentProfileId?: string,
): { best: ProfileMatchResult | null; current: ProfileMatchResult | null; improvement: number } {
  const ranked = rankProfilesForOpportunity(input, profiles)
  const best = ranked[0] || null
  const current = ranked.find(r => r.profileId === currentProfileId) || null

  const improvement = best && current ? best.matchScore - current.matchScore : 0

  return { best, current, improvement }
}


function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9.#+]/g, '').trim()
}

/** Seniority label → years for the canonical requirement. Unknown stays null. */
function seniorityToYears(seniority: string | undefined): number | null {
  if (!seniority) return null
  const m = seniority.match(/(\d{1,2})/)
  if (m) return Number(m[1])
  if (/senior|lead|principal|expert/i.test(seniority)) return 7
  if (/mid|intermediate/i.test(seniority)) return 4
  if (/junior|entry|graduate/i.test(seniority)) return 1
  return null
}

