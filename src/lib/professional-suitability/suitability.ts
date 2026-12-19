/**
 * Professional suitability — ONE authority for "can this person do this role".
 *
 * Replaces four competing formulas (org matcher, sender router, generic
 * profile match, shadow v2 ranker) with a single deterministic evaluation.
 * Every surface consumes this module, so the same opportunity + profile
 * revision yields the same number everywhere.
 *
 * Pure: no database, no clock, no model call.
 */
import type { ProfessionalRequirement } from './requirements'
import type { RoleRequirement } from './roles'
import { normalizeSkill } from '@/lib/profile-intelligence/skill-normalization'

export const SUITABILITY_VERSION = 'professional_suitability_v1'

export interface SuitableProof {
  text: string
  tags?: string[]
  technologies?: string[]
  strong?: boolean
  verified: boolean
}

export interface SuitableProfile {
  id: string
  name?: string | null
  role?: string | null
  skills: string[]
  industries: string[]
  proof: SuitableProof[]
  knowledgeReady?: boolean
}

export type MatchRecommendation = 'apply' | 'consider' | 'weak' | 'no_match'

export interface SuitabilityOutcome {
  suitability: number
  roleFit: number
  capabilityFit: number
  seniorityFit: number
  domainFit: number
  confidence: number
  evidenceStrength: number
  keywordOnly: boolean
  recommendation: MatchRecommendation
  matchedCapabilities: string[]
  reasons: string[]
  evidence: string[]
  missing: string[]
  risks: string[]
}

const norm = (s: string) => s.toLowerCase().trim()

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Word-boundary containment: "seo" matches "SEO" and "SEO strategy", never "geos". */
export function capabilityMatches(needleRaw: string, haystackRaw: string): boolean {
  const needle = norm(needleRaw)
  const haystack = norm(haystackRaw)
  if (!needle) return false
  if (haystack === needle) return true
  if (needle.length < 2 || haystack.length < 2) return false
  const re = new RegExp(`(^|[^a-z0-9+#])${escapeRegExp(needle)}($|[^a-z0-9+#])`, 'i')
  if (re.test(haystack)) return true
  // Multi-word capability names are allowed to appear inside a longer skill
  // phrase ("paid acquisition" inside "paid acquisition & retention").
  return needle.includes(' ') && haystack.includes(needle)
}

function profileText(profile: SuitableProfile): string {
  return [
    profile.role ?? '',
    profile.name ?? '',
    profile.skills.join(' '),
    profile.industries.join(' '),
    profile.proof.map((p) => `${p.text} ${(p.tags ?? p.technologies ?? []).join(' ')}`).join(' '),
  ].join(' ')
}

function distinctCapabilities(profile: SuitableProfile): string[] {
  const set = new Set<string>()
  for (const skill of profile.skills) set.add(normalizeSkill(skill).toLowerCase())
  for (const proof of profile.proof) for (const tag of proof.tags ?? proof.technologies ?? []) set.add(normalizeSkill(tag).toLowerCase())
  return [...set]
}

function hasLeadershipEvidence(profile: SuitableProfile): boolean {
  return /\b(?:led|lead|leader|leadership|managed|manager|management|head\s+of|director|vp|cto|chief|founder|co[- ]?founder|principal|staff|architect|hired|hiring|mentor|owned\s+(?:the\s+)?(?:roadmap|architecture|platform|delivery|product))\b/.test(profileText(profile).toLowerCase())
}

function hasArchitectureEvidence(profile: SuitableProfile): boolean {
  return /\b(?:architect(?:ure|ed|ing)?|system\s+design|technical\s+roadmap|platform\s+design|owned\s+the\s+architecture|design\s+review)\b/.test(profileText(profile).toLowerCase())
}

function hasPeopleManagementEvidence(profile: SuitableProfile): boolean {
  return /\b(?:hired|hiring|managed\s+(?:a\s+)?team|led\s+(?:a\s+|the\s+)?(?:engineering\s+|product\s+|cross[-\s]?functional\s+|platform\s+)?team|people\s+management|performance\s+reviews|team\s+lead|engineering\s+manager|reported\s+to\s+me|direct\s+reports|built\s+(?:a\s+|the\s+)?team)\b/.test(profileText(profile).toLowerCase())
}

function yearsOfExperience(profile: SuitableProfile): number | null {
  const matches = [...profileText(profile).matchAll(/(\d{1,2})\s*\+?\s*(?:years?|yrs?)/gi)]
  const nums = matches.map((m) => Number(m[1])).filter((n) => n >= 1 && n <= 50)
  return nums.length ? Math.max(...nums) : null
}

export function evaluateProfessionalSuitability(
  profile: SuitableProfile,
  requirement: ProfessionalRequirement,
  eligibilityBlockers: string[] = [],
): SuitabilityOutcome {
  const caps = distinctCapabilities(profile)
  const reasons: string[] = []
  const evidence: string[] = []
  const missing: string[] = []
  const risks: string[] = [...(eligibilityBlockers.length ? ['Mandatory eligibility is not satisfied.'] : [])]

  // Capability coverage: mandatory requirements weigh 3, preferred weigh 1.
  const mandatory = requirement.mandatoryCapabilities
  const preferred = requirement.preferredCapabilities
  const hitMandatory = mandatory.filter((c) => caps.some((cap) => capabilityMatches(c, cap)))
  const hitPreferred = preferred.filter((c) => caps.some((cap) => capabilityMatches(c, cap)))
  const totalWeight = mandatory.length * 3 + preferred.length
  const coveredWeight = hitMandatory.length * 3 + hitPreferred.length
  const capabilityFit = totalWeight === 0
    ? (caps.length > 0 ? 60 : 40)
    : Math.round((coveredWeight / totalWeight) * 100)
  if (hitMandatory.length > 0) evidence.push(`Evidences ${hitMandatory.slice(0, 4).join(', ')}`)
  if (hitPreferred.length > 0) evidence.push(`Preferred fit: ${hitPreferred.slice(0, 3).join(', ')}`)
  const uncovered = mandatory.filter((c) => !hitMandatory.includes(c))
  if (uncovered.length > 0) missing.push(`No evidenced ${uncovered.slice(0, 3).join(', ')}`)

  const verified = profile.proof.filter((p) => p.verified).length
  if (verified === 0 && (hitMandatory.length > 0 || hitPreferred.length > 0)) {
    risks.push('Skill overlap is self-declared, not verified by proof.')
  }

  // Role fit: specialization alignment plus role-specific evidence.
  let roleFit = 50
  const role: RoleRequirement = requirement.specialization
  const profileRole = norm(profile.role ?? '')
  const roleWords = role.label.toLowerCase().split(/\s+/)
  const roleOverlap = roleWords.filter((word) => capabilityMatches(word, [profile.role ?? '', profile.name ?? '', ...profile.skills].join(' ')))
  if (role.key === 'other') roleFit = 55
  else if (roleOverlap.length > 0) roleFit = 70
  else roleFit = 35

  if (role.leadership > 0) {
    if (hasLeadershipEvidence(profile)) { roleFit = Math.max(roleFit, 75); evidence.push('Leadership is evidenced in the profile.') }
    else { roleFit = Math.min(roleFit, 35); missing.push(`No leadership evidence for a ${role.label} role.`) }
  }
  if (role.architecture) {
    if (hasArchitectureEvidence(profile)) { roleFit = Math.max(roleFit, 72); evidence.push('Architecture ownership is evidenced.') }
    else { roleFit = Math.min(roleFit, 38); missing.push('No architecture-ownership evidence.') }
  }
  if (role.peopleManagement) {
    if (hasPeopleManagementEvidence(profile)) { roleFit = Math.max(roleFit, 78); evidence.push('People management is evidenced.') }
    else { roleFit = Math.min(roleFit, 30); missing.push('No people-management evidence.') }
  }
  if (role.evidenceCapabilities.length > 0) {
    const text = profileText(profile).toLowerCase()
    const hit = role.evidenceCapabilities.filter((capability) =>
      capability.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 4).some((word) => text.includes(word)),
    )
    if (hit.length > 0) evidence.push(`Role evidence: ${hit.slice(0, 3).join(', ')}`)
    else if (roleFit < 45) {
      roleFit = Math.min(roleFit, 32)
      missing.push(`None of the role's evidence capabilities (${role.evidenceCapabilities.slice(0, 3).join(', ')}) appear.`)
    }
  }

  // Seniority.
  let seniorityFit = 60
  const years = requirement.yearsExperience
  const level = requirement.experienceLevel
  const profileYears = yearsOfExperience(profile)
  if (years != null && profileYears != null) {
    seniorityFit = profileYears >= years ? 90 : profileYears >= years * 0.7 ? 65 : 35
    if (seniorityFit < 65) missing.push(`Requires ${years}+ years; profile evidences ~${profileYears}.`)
  } else if (level === 'expert' && profileYears != null && profileYears < 5) {
    seniorityFit = 45
    missing.push('Expert-level post; profile seniority looks below that.')
  } else if (level && profileRole && /junior|associate|intern/.test(profileRole)) {
    seniorityFit = 40
    missing.push('Junior profile against a more senior post.')
  }

  // Domain: only client domains count, never product categories.
  const domainFit = requirement.domainKnowledge.length === 0
    ? 60
    : requirement.domainKnowledge.some((ind) => profile.industries.some((pi) => norm(pi) === norm(ind))) ? 85 : 35
  if (requirement.domainKnowledge.length > 0 && domainFit < 50) {
    missing.push(`No ${requirement.domainKnowledge.slice(0, 2).join('/')} domain evidence.`)
  }

  const evidencePoints = [
    profile.skills.length > 0,
    profile.proof.length > 0,
    verified > 0,
    profile.role != null && profile.role.length > 0,
    profile.industries.length > 0,
    missing.length === 0,
  ]
  const confidence = Math.round((evidencePoints.filter(Boolean).length / evidencePoints.length) * 100) / 100
  const evidenceStrength = Math.min(1, Math.round(((verified * 0.5) + (profile.proof.length > 0 ? 0.3 : 0) + (profile.skills.length > 0 ? 0.2 : 0)) * 100) / 100)

  const weighted =
    roleFit * 0.30 +
    capabilityFit * 0.28 +
    seniorityFit * 0.14 +
    domainFit * 0.10 +
    evidenceStrength * 100 * 0.18
  const rawSuitability = Math.max(0, Math.min(100, Math.round(weighted * (0.65 + 0.35 * confidence))))
  // Mandatory-eligibility failure caps the number everywhere. Without one shared
  // rule each surface invented its own cap (15, 20, 30), which produced three
  // different percentages for the same profile and job.
  const suitability = eligibilityBlockers.length > 0 ? Math.min(rawSuitability, 20) : rawSuitability

  const keywordOnly = capabilityFit >= 60 && roleFit < 45 && role.leadership > 0
  if (keywordOnly) {
    missing.push('Keyword overlap only — the role needs evidence this profile does not show.')
    risks.push('Keyword-only match: strong stack overlap, weak role evidence.')
  }

  let recommendation: MatchRecommendation = 'no_match'
  if (!eligibilityBlockers.length && suitability >= 70 && confidence >= 0.5 && roleFit >= 55 && !keywordOnly) recommendation = 'apply'
  else if (!eligibilityBlockers.length && suitability >= 50) recommendation = 'consider'
  else if (suitability >= 30) recommendation = 'weak'

  if (recommendation === 'apply') reasons.push(`${role.label} evidence is present and the capability overlap is real.`)
  else if (recommendation === 'consider') reasons.push('Usable for this role, but evidence is incomplete.')
  else if (recommendation === 'weak') reasons.push('Partial fit — review the missing evidence before spending a Connect.')
  else reasons.push(`Not a credible ${role.label} candidate on the evidence available.`)

  return {
    suitability,
    roleFit,
    capabilityFit,
    seniorityFit,
    domainFit,
    confidence,
    evidenceStrength,
    keywordOnly,
    recommendation,
    matchedCapabilities: [...hitMandatory, ...hitPreferred],
    reasons,
    evidence,
    missing,
    risks,
  }
}
