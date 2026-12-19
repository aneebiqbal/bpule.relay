/**
 * Organization-wide Upwork matching — the Upwork adapter over the canonical
 * professional-suitability authority.
 *
 * The three concepts stay separate:
 *   1. attractiveness — the job's own canonical score (no profile involved)
 *   2. suitability    — can THIS professional actually do THIS role?
 *   3. confidence     — how much verified evidence supports that suitability
 *
 * Requirement extraction, role taxonomy and suitability scoring all live in
 * `src/lib/professional-suitability/`; this file only supplies Upwork-specific
 * eligibility (location, certifications, rate, channel coverage).
 *
 * Pure: no database, no clock, no model call.
 */
import type { UpworkJob } from '@/lib/domain/types'
import type { SenderProfile } from '@/lib/relay/sender-routing-engine'
import type { UpworkJobFacts } from '@/lib/upwork/facts'
import type { OrgCandidateMatch, OrgMatchReport } from './types'
import {
  detectRole,
  ROLES,
  type RoleKey,
  type RoleRequirement,
} from '@/lib/professional-suitability/roles'
import {
  buildRequirement,
  detectClientDomains,
} from '@/lib/professional-suitability/requirements'
import {
  capabilityMatches,
  evaluateProfessionalSuitability,
  SUITABILITY_VERSION,
  type SuitabilityOutcome,
} from '@/lib/professional-suitability/suitability'

export { detectRole, ROLES }
export type { RoleKey, RoleRequirement }

export const ORG_MATCH_VERSION = 'upwork_org_match_v2'

const norm = (s: string) => s.toLowerCase().trim()

// ── Eligibility ──────────────────────────────────────────────────────────────

export interface EligibilityInput {
  job: UpworkJob
  facts: UpworkJobFacts
  requiredCertifications?: string[]
  individualOnly?: boolean | null
  agencyOnly?: boolean | null
  profileRateMin?: number | null
  profileLocation?: string | null
}

export interface EligibilityResult {
  eligible: boolean
  blockers: string[]
  risks: string[]
}

function distinctCapabilities(profile: SenderProfile): string[] {
  const set = new Set<string>()
  for (const skill of profile.skills) set.add(norm(skill))
  for (const proof of profile.proof) for (const tag of proof.tags ?? proof.technologies ?? []) set.add(norm(tag))
  return [...set]
}

export function requiredSkills(job: UpworkJob, facts: UpworkJobFacts): string[] {
  // The job row's canonical required skills are the authority; the parsed facts
  // are the fallback for jobs captured before skills were normalized.
  return job.requiredSkills?.length ? job.requiredSkills : facts.skills
}

function locationRestrictions(job: UpworkJob): string[] {
  const raw = (job.extractedFields as { locationRestrictions?: unknown } | null)?.locationRestrictions
  if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === 'string')
  const facts = job.jobFacts as { locationRestrictions?: unknown } | null
  if (Array.isArray(facts?.locationRestrictions)) return (facts.locationRestrictions as unknown[]).filter((x): x is string => typeof x === 'string')
  return []
}

function certificationsFromJob(job: UpworkJob): string[] {
  const raw = (job.extractedFields as { requiredCertifications?: unknown } | null)?.requiredCertifications
  if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === 'string')
  return []
}

function profileText(profile: SenderProfile): string {
  return [
    profile.role ?? '',
    profile.name ?? '',
    profile.skills.join(' '),
    profile.industries.join(' '),
    profile.proof.map((p) => `${p.text} ${(p.tags ?? p.technologies ?? []).join(' ')}`).join(' '),
  ].join(' ')
}

export function evaluateEligibility(profile: SenderProfile, input: EligibilityInput): EligibilityResult {
  const blockers: string[] = []
  const risks: string[] = []
  const { job, facts } = input

  if (!profile.knowledgeReady) blockers.push('No profile knowledge yet — install the profile before matching it.')
  if (!profile.id) blockers.push('Profile has no stable identity.')

  const restrictions = locationRestrictions(job)
  if (restrictions.length > 0) {
    if (!input.profileLocation) risks.push(`Location-restricted (${restrictions.slice(0, 2).join(', ')}) — profile location unverified.`)
    else {
      const loc = norm(input.profileLocation)
      const conflict = restrictions.some((r) => {
        const target = norm(r)
        return target.length > 2 && loc && !loc.includes(target) && !target.includes(loc)
      })
      if (conflict) blockers.push(`Profile location ${input.profileLocation} does not match the job restriction (${restrictions[0]}).`)
    }
  }

  if (input.agencyOnly === true) risks.push('Agency-only post — an individual profile cannot apply.')
  if (input.individualOnly === true) risks.push('Individual-only post — an agency profile cannot apply.')

  const certs = input.requiredCertifications ?? certificationsFromJob(job)
  if (certs.length > 0) {
    const text = profileText(profile).toLowerCase()
    const missing = certs.filter((c) => !text.includes(norm(c)))
    if (missing.length === certs.length) blockers.push(`None of the required certifications are evidenced (${certs.slice(0, 2).join(', ')}).`)
    else if (missing.length > 0) risks.push(`Certification not evidenced: ${missing.join(', ')}.`)
  }

  const jobCeiling = job.hourlyRateMax ?? job.budgetMax ?? null
  if (input.profileRateMin != null && jobCeiling != null && jobCeiling < input.profileRateMin) {
    blockers.push(`Job ceiling $${jobCeiling} is below the profile's $${input.profileRateMin}/hr floor.`)
  }

  if (!profile.holders?.length) risks.push('No active operator is assigned to this profile.')

  // A total stack mismatch is a blocker at the eligibility layer; a partial
  // overlap is not (that is what suitability measures).
  const required = requiredSkills(job, facts)
  if (required.length > 0) {
    const caps = distinctCapabilities(profile)
    const hits = required.filter((skill) => caps.some((cap) => capabilityMatches(skill, cap)))
    if (hits.length === 0) blockers.push(`No required skill overlaps the profile (${required.slice(0, 3).join(', ')}).`)
    else if (hits.length < Math.ceil(required.length / 2)) risks.push(`Only ${hits.length}/${required.length} required skills are evidenced.`)
  }

  return { eligible: blockers.length === 0, blockers, risks }
}

// ── Suitability (delegates to the one authority) ─────────────────────────────

export interface SuitabilityInput {
  job: UpworkJob
  facts: UpworkJobFacts
  role: RoleRequirement
  eligibility: EligibilityResult
}

export interface SuitabilityResult extends SuitabilityOutcome {
  /** Echoes the specialization used, so surfaces and diagnostics agree. */
  role: RoleRequirement
}

export function evaluateSuitability(profile: SenderProfile, input: SuitabilityInput): SuitabilityResult {
  const { job, facts, eligibility } = input
  const requirement = buildRequirement({
    title: facts.title ?? job.title,
    description: job.description ?? facts.descriptionText,
    requiredSkills: requiredSkills(job, facts),
    industries: detectClientDomains(`${job.title}\n${job.description}`),
    yearsExperience: facts.experience.yearsRequired,
    experienceLevel: facts.experience.level,
  })

  const outcome = evaluateProfessionalSuitability(profile, requirement, eligibility.blockers)
  const risks = [...outcome.risks, ...eligibility.risks]
  return { ...outcome, role: requirement.specialization, risks }
}

/** Kept for callers that used the old industry hint list directly. */
export function detectJobIndustries(job: UpworkJob, facts: UpworkJobFacts): string[] {
  return detectClientDomains(`${job.title ?? ''} ${job.description ?? ''} ${facts.descriptionText ?? ''}`)
}

export function yearsOfExperience(profile: SenderProfile): number | null {
  const text = profileText(profile)
  const matches = [...text.matchAll(/(\d{1,2})\s*\+?\s*(?:years?|yrs?)/gi)]
  const nums = matches.map((m) => Number(m[1])).filter((n) => n >= 1 && n <= 50)
  return nums.length ? Math.max(...nums) : null
}

export { SUITABILITY_VERSION }

// ── Public entry point ───────────────────────────────────────────────────────

export interface OrgMatchInput {
  job: UpworkJob
  facts: UpworkJobFacts
  profiles: SenderProfile[]
  /** Optional per-profile commercial context. */
  profileRates?: Record<string, number | null>
  profileLocations?: Record<string, string | null>
}

export function matchOrgWide(input: OrgMatchInput, now: Date = new Date()): OrgMatchReport {
  const { job, facts, profiles } = input
  const role = detectRole(job.title, facts.title ?? job.description)
  const attractiveness = job.canonicalScore ?? (job.score != null ? Math.round(job.score * 10) : 0)

  const candidates: OrgCandidateMatch[] = profiles.map((profile) => {
    const eligibility = evaluateEligibility(profile, {
      job,
      facts,
      profileRateMin: input.profileRates?.[profile.id] ?? null,
      profileLocation: input.profileLocations?.[profile.id] ?? null,
    })
    const suitability = evaluateSuitability(profile, { job, facts, role, eligibility })
    return {
      profileId: profile.id,
      name: profile.name ?? profile.id,
      attractiveness,
      suitability: eligibility.eligible ? suitability.suitability : Math.min(suitability.suitability, 30),
      confidence: suitability.confidence,
      recommendation: eligibility.eligible ? suitability.recommendation : 'no_match',
      keywordOnly: suitability.keywordOnly,
      reasons: [suitability.reasons[0]].filter(Boolean) as string[],
      evidence: suitability.evidence.slice(0, 4),
      missing: [...suitability.missing, ...eligibility.blockers].slice(0, 5),
      risks: suitability.risks.slice(0, 4),
      eligible: eligibility.eligible,
      eligibilityBlockers: eligibility.blockers,
    }
  })

  const knowledgeable = candidates.filter((c) => c.eligible && (c.evidence.length > 0 || c.confidence > 0.5))
  const comparisonReady = knowledgeable.length >= 2
  if (!comparisonReady) {
    for (const candidate of candidates) {
      if (!candidate.eligible) continue
      candidate.suitability = Math.min(candidate.suitability, 85)
      if (candidate.recommendation === 'apply') candidate.recommendation = 'consider'
    }
  }

  const ranked = [...candidates].sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1
    return b.suitability - a.suitability || b.confidence - a.confidence
  })

  const best = ranked.find((c) => c.recommendation === 'apply') ?? ranked.find((c) => c.recommendation === 'consider') ?? null
  const bestReason = best
    ? best.recommendation === 'apply'
      ? `${best.name} is the strongest evidenced fit for the ${role.label} role.`
      : `No profile fully fits the ${role.label} role; ${best.name} is the closest and needs review.`
    : `No profile has the role-specific evidence this ${role.label} job needs.`

  return {
    jobId: job.id,
    candidates: ranked,
    bestProfileId: best?.recommendation === 'apply' ? best.profileId : null,
    bestReason,
    comparisonReady,
    generatedAt: now.toISOString(),
  }
}
