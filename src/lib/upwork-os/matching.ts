/**
 * Organization-wide Upwork matching — two stages, three independent concepts.
 *
 * The canonical job score (upwork_score_v1) never changes here. This engine
 * ranks EVERY eligible profile against a job and keeps three ideas separate:
 *
 *   1. attractiveness — the job's own canonical score (no profile involved)
 *   2. suitability    — can THIS professional actually do THIS role?
 *   3. confidence     — how much verified evidence supports that suitability
 *
 * Stage 1 is cheap deterministic eligibility. Stage 2 is evidence-backed
 * comparison. A keyword overlap alone is explicitly detected and downgraded:
 * a DevOps engineer who knows AWS and Azure is not thereby a fractional CTO.
 *
 * Pure: no database, no clock, no model call.
 */
import type { UpworkJob } from '@/lib/domain/types'
import type { SenderProfile } from '@/lib/relay/sender-routing-engine'
import type { UpworkJobFacts } from '@/lib/upwork/facts'
import type { OrgCandidateMatch, OrgMatchReport, MatchRecommendation } from './types'

export const ORG_MATCH_VERSION = 'upwork_org_match_v1'

const norm = (s: string) => s.toLowerCase().trim()

// ── Role taxonomy ────────────────────────────────────────────────────────────

export type RoleKey =
  | 'fractional_cto'
  | 'head_of_engineering'
  | 'tech_lead'
  | 'architect'
  | 'engineering_manager'
  | 'product_manager'
  | 'designer'
  | 'data_scientist'
  | 'ml_engineer'
  | 'mobile_engineer'
  | 'devops_sre'
  | 'frontend_engineer'
  | 'backend_engineer'
  | 'fullstack_engineer'
  | 'qa_engineer'
  | 'other'

export interface RoleRequirement {
  key: RoleKey
  label: string
  /** 0 = individual contributor, 1 = sets technical direction, 2 = owns the org. */
  leadership: number
  architecture: boolean
  peopleManagement: boolean
  domains: string[]
  /** Capabilities that must be evidenced, not merely named. */
  evidenceCapabilities: string[]
}

const ROLES: Array<{ key: RoleKey; label: string; re: RegExp; leadership: number; architecture: boolean; peopleManagement: boolean; domains: string[]; evidenceCapabilities: string[] }> = [
  { key: 'fractional_cto', label: 'Fractional CTO', re: /\b(?:fractional|part[- ]time|interim)\s+(?:cto|chief\s+technology\s+officer|vp\s+of\s+engineering|head\s+of\s+engineering)\b|\bcto\b/i, leadership: 2, architecture: true, peopleManagement: true, domains: [], evidenceCapabilities: ['technology strategy', 'architecture ownership', 'team leadership', 'delivery ownership', 'security'] },
  { key: 'head_of_engineering', label: 'Head of Engineering', re: /\bhead\s+of\s+(?:engineering|technology|platform|product\s+engineering)\b|\bvp\s+of\s+engineering\b|\bchief\s+technology\s+officer\b/i, leadership: 2, architecture: true, peopleManagement: true, domains: [], evidenceCapabilities: ['team leadership', 'architecture ownership', 'delivery ownership', 'hiring'] },
  { key: 'engineering_manager', label: 'Engineering Manager', re: /\bengineering\s+manager\b|\bdevelopment\s+manager\b|\bteam\s+manager\b/i, leadership: 2, architecture: false, peopleManagement: true, domains: [], evidenceCapabilities: ['people management', 'delivery ownership', 'hiring'] },
  { key: 'tech_lead', label: 'Tech Lead', re: /\btech\s+lead\b|\btechnical\s+lead\b|\blead\s+(?:engineer|developer)\b|\bstaff\s+engineer\b|\bprincipal\s+engineer\b/i, leadership: 1, architecture: true, peopleManagement: false, domains: [], evidenceCapabilities: ['architecture ownership', 'mentoring', 'delivery ownership'] },
  { key: 'architect', label: 'Software Architect', re: /\b(?:solution|software|enterprise|system|cloud|data)\s+architect\b|\barchitecture\s+lead\b/i, leadership: 1, architecture: true, peopleManagement: false, domains: [], evidenceCapabilities: ['architecture ownership', 'system design', 'technical roadmap'] },
  { key: 'product_manager', label: 'Product Manager', re: /\bproduct\s+manager\b|\bproduct\s+owner\b|\bprogram\s+manager\b/i, leadership: 1, architecture: false, peopleManagement: false, domains: ['product'], evidenceCapabilities: ['product discovery', 'roadmap', 'stakeholder management'] },
  { key: 'designer', label: 'Product Designer', re: /\b(?:product|ui|ux|ui\/ux|visual|brand|graphic)\s+designer\b|\bdesign\s+lead\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['design'], evidenceCapabilities: ['design systems', 'user research', 'prototyping'] },
  { key: 'data_scientist', label: 'Data Scientist', re: /\bdata\s+scientist\b|\bquantitative\s+analyst\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['data'], evidenceCapabilities: ['statistics', 'modeling', 'experiment design'] },
  { key: 'ml_engineer', label: 'ML / AI Engineer', re: /\b(?:machine\s+learning|ml|ai)\s+engineer\b|\bai\s+researcher\b|\bllm\s+engineer\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['ai'], evidenceCapabilities: ['model deployment', 'llm', 'rag', 'pipeline'] },
  { key: 'mobile_engineer', label: 'Mobile Engineer', re: /\bmobile\s+(?:engineer|developer)\b|\bios\s+(?:engineer|developer)\b|\bandroid\s+(?:engineer|developer)\b|\bflutter\s+developer\b|\breact\s+native\s+developer\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['mobile'], evidenceCapabilities: ['ios', 'android', 'react native', 'flutter'] },
  { key: 'devops_sre', label: 'DevOps / SRE', re: /\b(?:devops|sre|site\s+reliability|platform\s+engineer|infrastructure\s+engineer|cloud\s+engineer)\b/i, leadership: 0, architecture: true, peopleManagement: false, domains: ['infrastructure'], evidenceCapabilities: ['ci/cd', 'kubernetes', 'terraform', 'aws', 'azure', 'gcp'] },
  { key: 'frontend_engineer', label: 'Frontend Engineer', re: /\bfront[-\s]?end\s+(?:engineer|developer)\b|\bui\s+engineer\b|\breact\s+developer\b|\bvue\s+developer\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['web'], evidenceCapabilities: ['react', 'typescript', 'css', 'accessibility'] },
  { key: 'backend_engineer', label: 'Backend Engineer', re: /\bback[-\s]?end\s+(?:engineer|developer)\b|\bapi\s+engineer\b|\bnode(?:js)?\s+developer\b|\bpython\s+developer\b/i, leadership: 0, architecture: true, peopleManagement: false, domains: ['backend'], evidenceCapabilities: ['api', 'database', 'node', 'python', 'queues'] },
  { key: 'fullstack_engineer', label: 'Full-Stack Engineer', re: /\bfull[-\s]?stack\s+(?:engineer|developer)\b|\bweb\s+developer\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['web'], evidenceCapabilities: ['react', 'node', 'database', 'api'] },
  { key: 'qa_engineer', label: 'QA / Test Engineer', re: /\b(?:qa|quality\s+assurance|test|automation)\s+(?:engineer|analyst)\b|\bsdet\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['qa'], evidenceCapabilities: ['test automation', 'playwright', 'cypress'] },
]

export function detectRole(title: string, description: string): RoleRequirement {
  const text = `${title ?? ''}\n${description ?? ''}`
  for (const role of ROLES) if (role.re.test(text)) {
    return { key: role.key, label: role.label, leadership: role.leadership, architecture: role.architecture, peopleManagement: role.peopleManagement, domains: role.domains, evidenceCapabilities: role.evidenceCapabilities }
  }
  return { key: 'other', label: 'Individual contributor', leadership: 0, architecture: false, peopleManagement: false, domains: [], evidenceCapabilities: [] }
}

// ── Evidence helpers ─────────────────────────────────────────────────────────

function profileText(profile: SenderProfile): string {
  return [
    profile.role ?? '',
    profile.name ?? '',
    profile.skills.join(' '),
    profile.industries.join(' '),
    profile.proof.map((p) => `${p.text} ${(p.tags ?? p.technologies ?? []).join(' ')}`).join(' '),
  ].join(' ')
}

function overlap(required: string[], haystack: string[]): string[] {
  const hay = haystack.map(norm)
  return required.filter((item) => {
    const target = norm(item)
    if (!target) return false
    return hay.some((h) => h === target || (target.length > 3 && h.includes(target)) || (h.length > 3 && target.includes(h)))
  })
}

function hasLeadershipEvidence(profile: SenderProfile): boolean {
  const text = profileText(profile).toLowerCase()
  return /\b(?:led|lead|leader|leadership|managed|manager|management|head\s+of|director|vp|cto|chief|founder|co[- ]?founder|principal|staff|architect|hired|hiring|mentor|owned\s+(?:the\s+)?(?:roadmap|architecture|platform|delivery|product))\b/.test(text)
}

function hasArchitectureEvidence(profile: SenderProfile): boolean {
  const text = profileText(profile).toLowerCase()
  return /\b(?:architect(?:ure|ed|ing)?|system\s+design|technical\s+roadmap|platform\s+design|owned\s+the\s+architecture|design\s+review)\b/.test(text)
}

function hasPeopleManagementEvidence(profile: SenderProfile): boolean {
  const text = profileText(profile).toLowerCase()
  return /\b(?:hired|hiring|managed\s+(?:a\s+)?team|led\s+(?:a\s+|the\s+)?(?:engineering\s+|product\s+|cross[-\s]?functional\s+|platform\s+)?team|people\s+management|performance\s+reviews|team\s+lead|engineering\s+manager|reported\s+to\s+me|direct\s+reports|built\s+(?:a\s+|the\s+)?team)\b/.test(text)
}

function verifiedProofCount(profile: SenderProfile): number {
  return profile.proof.filter((p) => p.verified).length
}

function distinctCapabilities(profile: SenderProfile): string[] {
  const set = new Set<string>()
  for (const skill of profile.skills) set.add(norm(skill))
  for (const proof of profile.proof) for (const tag of proof.tags ?? proof.technologies ?? []) set.add(norm(tag))
  return [...set]
}

// ── Stage 1: eligibility ─────────────────────────────────────────────────────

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

export function evaluateEligibility(profile: SenderProfile, input: EligibilityInput): EligibilityResult {
  const blockers: string[] = []
  const risks: string[] = []
  const { job, facts } = input

  if (!profile.knowledgeReady) blockers.push('No profile knowledge yet — install the profile before matching it.')
  if (!profile.id) blockers.push('Profile has no stable identity.')

  // Location: unknown is a risk, a stated conflict is a blocker.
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

  // Individual vs agency.
  if (input.agencyOnly === true) risks.push('Agency-only post — an individual profile cannot apply.')
  if (input.individualOnly === true) risks.push('Individual-only post — an agency profile cannot apply.')

  // Mandatory certifications.
  const certs = input.requiredCertifications ?? certificationsFromJob(job)
  if (certs.length > 0) {
    const text = profileText(profile).toLowerCase()
    const missing = certs.filter((c) => !text.includes(norm(c)))
    if (missing.length === certs.length) blockers.push(`None of the required certifications are evidenced (${certs.slice(0, 2).join(', ')}).`)
    else if (missing.length > 0) risks.push(`Certification not evidenced: ${missing.join(', ')}.`)
  }

  // Rate compatibility: only a hard block when both numbers are known and the
  // job's ceiling is below the profile's floor.
  const jobCeiling = job.hourlyRateMax ?? job.budgetMax ?? null
  if (input.profileRateMin != null && jobCeiling != null && jobCeiling < input.profileRateMin) {
    blockers.push(`Job ceiling $${jobCeiling} is below the profile's $${input.profileRateMin}/hr floor.`)
  }

  // Availability: unknown is a risk.
  if (!profile.holders?.length) risks.push('No active operator is assigned to this profile.')

  // A total stack mismatch is a blocker at the eligibility layer; a partial
  // overlap is not (that is what suitability measures).
  const required = requiredSkills(job, facts)
  if (required.length > 0) {
    const caps = distinctCapabilities(profile)
    const hits = overlap(required, caps)
    if (hits.length === 0) blockers.push(`No required skill overlaps the profile (${required.slice(0, 3).join(', ')}).`)
    else if (hits.length < Math.ceil(required.length / 2)) risks.push(`Only ${hits.length}/${required.length} required skills are evidenced.`)
  }

  return { eligible: blockers.length === 0, blockers, risks }
}

function requiredSkills(job: UpworkJob, facts: UpworkJobFacts): string[] {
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

// ── Stage 2: suitability ─────────────────────────────────────────────────────

export interface SuitabilityInput {
  job: UpworkJob
  facts: UpworkJobFacts
  role: RoleRequirement
  eligibility: EligibilityResult
}

export interface SuitabilityResult {
  suitability: number
  roleFit: number
  capabilityFit: number
  seniorityFit: number
  domainFit: number
  confidence: number
  evidenceStrength: number
  keywordOnly: boolean
  reasons: string[]
  evidence: string[]
  missing: string[]
  risks: string[]
  recommendation: MatchRecommendation
}

export function evaluateSuitability(profile: SenderProfile, input: SuitabilityInput): SuitabilityResult {
  const { job, facts, role, eligibility } = input
  const caps = distinctCapabilities(profile)
  const required = requiredSkills(job, facts)
  const reasons: string[] = []
  const evidence: string[] = []
  const missing: string[] = []
  const risks: string[] = [...eligibility.risks]

  // Capability: required skills with evidence, weighted by verified proof.
  const covered = overlap(required, caps)
  const verified = verifiedProofCount(profile)
  const capabilityFit = required.length === 0
    ? (caps.length > 0 ? 60 : 40)
    : Math.round((covered.length / required.length) * 100)
  if (covered.length > 0) evidence.push(`Evidences ${covered.slice(0, 4).join(', ')}`)
  const uncovered = required.filter((s) => !covered.includes(s))
  if (uncovered.length > 0) missing.push(`No evidenced ${uncovered.slice(0, 3).join(', ')}`)
  if (verified === 0 && covered.length > 0) risks.push('Skill overlap is self-declared, not verified by proof.')

  // Role: the defect this engine exists to prevent. A senior individual
  // contributor profile must not read as a leadership candidate on keywords.
  let roleFit = 50
  const profileRole = norm(profile.role ?? '')
  const roleWords = role.label.toLowerCase().split(/\s+/)
  const roleOverlap = overlap(roleWords, [profile.role ?? '', profile.name ?? '', ...profile.skills])
  if (role.key === 'other') {
    roleFit = 55
  } else if (roleOverlap.length > 0) {
    roleFit = 70
  } else {
    roleFit = 35
  }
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
    // Match on capability words, not an exact phrase: a profile that says
    // "owned the architecture" evidences "architecture ownership".
    const hit = role.evidenceCapabilities.filter((capability) =>
      capability.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 4).some((word) => text.includes(word)),
    )
    if (hit.length > 0) {
      evidence.push(`Role evidence: ${hit.slice(0, 3).join(', ')}`)
    } else if (roleFit < 45) {
      roleFit = Math.min(roleFit, 32)
      missing.push(`None of the role's evidence capabilities (${role.evidenceCapabilities.slice(0, 3).join(', ')}) appear.`)
    }
  }

  // Seniority.
  let seniorityFit = 60
  const years = facts.experience.yearsRequired
  const level = facts.experience.level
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

  // Domain.
  const industries = detectJobIndustries(job, facts)
  const domainFit = industries.length === 0
    ? 60
    : overlap(industries, profile.industries).length > 0 ? 85 : 35
  if (industries.length > 0 && domainFit < 50) missing.push(`No ${industries.slice(0, 2).join('/')} domain evidence.`)

  // Confidence: how complete is the evidence behind the above?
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
  const suitability = Math.max(0, Math.min(100, Math.round(weighted * (0.65 + 0.35 * confidence))))

  const keywordOnly = capabilityFit >= 60 && roleFit < 45 && role.leadership > 0
  if (keywordOnly) {
    missing.push('Keyword overlap only — the role needs evidence this profile does not show.')
    risks.push('Keyword-only match: strong stack overlap, weak role evidence.')
  }

  let recommendation: MatchRecommendation = 'no_match'
  if (eligibility.eligible && suitability >= 70 && confidence >= 0.5 && roleFit >= 55 && !keywordOnly) recommendation = 'apply'
  else if (eligibility.eligible && suitability >= 50) recommendation = 'consider'
  else if (suitability >= 30) recommendation = 'weak'

  if (recommendation === 'apply') reasons.push(`${role.label} evidence is present and the stack overlap is real.`)
  else if (recommendation === 'consider') reasons.push(`Usable for this role, but evidence is incomplete.`)
  else if (recommendation === 'weak') reasons.push(`Partial fit — review the missing evidence before spending a Connect.`)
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
    reasons,
    evidence,
    missing,
    risks,
    recommendation,
  }
}

function yearsOfExperience(profile: SenderProfile): number | null {
  const text = profileText(profile)
  const matches = [...text.matchAll(/(\d{1,2})\s*\+?\s*(?:years?|yrs?)/gi)]
  if (matches.length === 0) return null
  const nums = matches.map((m) => Number(m[1])).filter((n) => n >= 1 && n <= 50)
  if (nums.length === 0) return null
  return Math.max(...nums)
}

function detectJobIndustries(job: UpworkJob, facts: UpworkJobFacts): string[] {
  const fromProfile = (job.jobFacts as { industries?: unknown } | null)?.industries
  if (Array.isArray(fromProfile)) return fromProfile.filter((x): x is string => typeof x === 'string')
  const hints: Array<[string, RegExp]> = [
    ['healthcare', /\b(?:health|clinic|patient|medical|telehealth|hipaa)\b/i],
    ['fintech', /\b(?:fintech|payments?|banking|lending|trading)\b/i],
    ['ecommerce', /\b(?:e-?commerce|shopify|woocommerce|marketplace|checkout)\b/i],
    ['saas', /\bsaas\b/i],
    ['logistics', /\b(?:logistics|fleet|delivery|shipping|freight)\b/i],
    ['education', /\b(?:edtech|course|learning\s+platform)\b/i],
    ['real estate', /\b(?:real\s+estate|property|listing)\b/i],
  ]
  const text = `${job.title ?? ''} ${job.description ?? ''} ${facts.descriptionText ?? ''}`
  return hints.filter(([, re]) => re.test(text)).map(([k]) => k)
}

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
  // A single knowledgeable candidate is an unbounded score against missing
  // competitors: it can read as a flat 100% and auto-apply. Cap it and require
  // human review instead of presenting the number as a meaningful comparison.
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
