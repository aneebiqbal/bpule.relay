/**
 * Profile Intelligence dossier assembly.
 *
 * One dossier belongs to one real professional person. Company-level facts are
 * labelled as company capabilities and are never transferred into a person's
 * employment history or portfolio. The dossier separates user-provided facts,
 * verified evidence, inferred positioning and missing information.
 *
 * Pure: no database.
 */
import type { Profile, ProofCard, ProofItem } from '@/lib/domain/types'

export interface DossierSource {
  kind: 'profile' | 'cv' | 'portfolio' | 'proof_card' | 'proof_item' | 'certification' | 'approved_fact' | 'user_input' | 'inferred' | 'missing'
  detail: string
  verified: boolean
}

export interface DossierSectionReview {
  key: string
  label: string
  completeness: number
  strengths: string[]
  missing: string[]
  suggestion: string
  reason: string
  approvalStatus: 'approved' | 'pending' | 'missing'
}

export interface DossierDraft {
  profileId: string
  version: number
  title: string
  overview: string
  skills: string[]
  employment: unknown[]
  portfolio: unknown[]
  positioning: Record<string, unknown>
  communication: Record<string, unknown>
  sources: DossierSource[]
  missing: string[]
  sections: DossierSectionReview[]
  overall: number
  /** Targeted questions, not a giant generic form. */
  targetedQuestions: string[]
}

export interface DossierInput {
  profile: Profile
  proofCards: ProofCard[]
  proofItems: ProofItem[]
  knowledge?: string | null
  prior?: {
    version?: number
    title?: string | null
    overview?: string | null
    skills?: string[]
    employment?: unknown[]
    portfolio?: unknown[]
    positioning?: Record<string, unknown>
    communication?: Record<string, unknown>
    missing?: string[]
  } | null
}

export function assembleDossier(input: DossierInput): DossierDraft {
  const { profile, proofCards, proofItems } = input
  const sources: DossierSource[] = []
  const missing: string[] = []

  const title = input.prior?.title ?? profile.headline ?? profile.currentRole ?? profile.displayName ?? profile.label ?? 'Untitled profile'
  const overview = input.prior?.overview ?? profile.professionalSummary ?? profile.bio ?? null
  const skills = mergeSkills(input.prior?.skills ?? [], profile.primarySkills, profile.secondarySkills, profile.technologies, profile.specialties, profile.serviceCapabilities)
  const employment = (input.prior?.employment as unknown[]) ?? deriveEmployment(profile, proofCards)
  const portfolio = (input.prior?.portfolio as unknown[]) ?? derivePortfolio(proofCards, proofItems)
  const positioning = (input.prior?.positioning as Record<string, unknown>) ?? derivePositioning(profile)
  const communication = (input.prior?.communication as Record<string, unknown>) ?? deriveCommunication(profile)

  if (profile.profileUrl) sources.push({ kind: 'profile', detail: profile.profileUrl, verified: true })
  if (profile.cvPath) sources.push({ kind: 'cv', detail: profile.cvPath, verified: false })
  for (const card of proofCards) sources.push({ kind: card.verified ? 'proof_card' : 'inferred', detail: `${card.capability}: ${card.safeClaim}`, verified: card.verified })
  for (const item of proofItems) sources.push({ kind: 'proof_item', detail: item.projectSummary, verified: item.permissionOnFile })
  if (input.knowledge) sources.push({ kind: 'approved_fact', detail: 'Approved company knowledge', verified: true })

  const sections: DossierSectionReview[] = [
    reviewTitle(title),
    reviewOverview(overview),
    reviewSkills(skills),
    reviewEmployment(employment),
    reviewPortfolio(portfolio),
    reviewPositioning(positioning),
    reviewCommunication(communication),
    reviewCertifications(proofCards),
    reviewEducation(positioning),
    reviewPhoto(positioning),
  ]
  for (const section of sections) for (const m of section.missing) if (!missing.includes(m)) missing.push(m)

  const overall = Math.round(sections.reduce((sum, s) => sum + s.completeness, 0) / Math.max(1, sections.length))
  const targetedQuestions = buildQuestions(sections)

  return {
    profileId: profile.id,
    version: input.prior?.version ?? 1,
    title,
    overview: overview ?? '',
    skills,
    employment,
    portfolio,
    positioning,
    communication,
    sources,
    missing,
    sections,
    overall,
    targetedQuestions,
  }
}

function mergeSkills(...groups: Array<string[] | null | undefined>): string[] {
  const out = new Map<string, string>()
  for (const group of groups) {
    if (!Array.isArray(group)) continue
    for (const raw of group) {
      const value = raw.trim()
      if (!value) continue
      out.set(value.toLowerCase(), value)
    }
  }
  return [...out.values()]
}

function deriveEmployment(profile: Profile, cards: ProofCard[]): unknown[] {
  const out: unknown[] = []
  if (profile.currentRole || profile.company) {
    out.push({ employer: profile.company ?? 'Current role', role: profile.currentRole ?? profile.headline ?? '', dates: null, responsibilities: [], achievements: [], technologies: profile.technologies ?? [], source: 'profile' })
  }
  for (const card of cards) {
    if (card.sourceType === 'cv' || card.sourceType === 'client_work') {
      out.push({ employer: card.sourceReference ?? 'Prior engagement', role: card.capability, dates: null, responsibilities: [card.safeClaim], achievements: [], technologies: card.tags ?? [], source: card.verified ? 'approved_fact' : 'inferred' })
    }
  }
  return out
}

function derivePortfolio(cards: ProofCard[], items: ProofItem[]): unknown[] {
  const out: unknown[] = []
  for (const card of cards) {
    out.push({ id: card.id, kind: 'proof_card', name: card.capability, problem: card.safeClaim, solution: null, contribution: null, technologies: card.tags ?? [], outcome: null, url: card.sourceReference, verified: card.verified, permission: true })
  }
  for (const item of items) {
    out.push({ id: item.id, kind: 'proof_item', name: item.clientNamed && item.clientName ? `${item.clientName} project` : 'Client project', problem: null, solution: null, contribution: item.projectSummary, technologies: item.tags ?? [], outcome: item.reviewQuote, url: null, verified: item.permissionOnFile, permission: item.permissionOnFile })
  }
  return out
}

function derivePositioning(profile: Profile): Record<string, unknown> {
  return {
    idealClient: null,
    idealProject: profile.positioning ?? null,
    preferredIndustries: profile.industries ?? [],
    preferredEngagement: null,
    rateExpectation: null,
    differentiators: profile.differentiators ?? [],
    education: [],
    doNotOffer: [],
  }
}

function deriveCommunication(profile: Profile): Record<string, unknown> {
  return {
    greeting: null,
    technicalDepth: null,
    messageLength: null,
    terminology: null,
    approvedClaims: profile.differentiators ?? [],
    prohibitedClaims: [],
  }
}

function reviewTitle(title: string): DossierSectionReview {
  const completeness = title && title !== 'Untitled profile' ? (title.length >= 20 ? 100 : 70) : 10
  const strengths: string[] = []
  const missing: string[] = []
  if (title && title !== 'Untitled profile') strengths.push(title)
  else missing.push('A professional title')
  if (title.length > 80) missing.push('Title is long — clients skim.')
  return {
    key: 'title',
    label: 'Professional title',
    completeness,
    strengths,
    missing,
    suggestion: title && title !== 'Untitled profile' ? 'Add the outcome you own, not just the stack.' : 'State the role and the value in one line.',
    reason: 'The title is the first thing a client reads in search results.',
    approvalStatus: completeness >= 70 ? 'approved' : 'missing',
  }
}

function reviewOverview(overview: string | null): DossierSectionReview {
  const wc = overview ? overview.split(/\s+/).filter(Boolean).length : 0
  const completeness = wc >= 80 ? 100 : wc >= 40 ? 75 : wc > 0 ? 40 : 0
  return {
    key: 'overview',
    label: 'Overview and positioning',
    completeness,
    strengths: overview ? [overview.slice(0, 120)] : [],
    missing: wc < 40 ? ['A positioning overview (who you help, what you own, what you have delivered)'] : [],
    suggestion: 'Lead with the client outcome, then the evidence, then the scope you want.',
    reason: 'A specific overview outperforms a list of technologies.',
    approvalStatus: completeness >= 75 ? 'approved' : 'pending',
  }
}

function reviewSkills(skills: string[]): DossierSectionReview {
  const completeness = skills.length >= 8 ? 100 : skills.length >= 4 ? 85 : skills.length > 0 ? 50 : 0
  return {
    key: 'skills',
    label: 'Skills and capabilities',
    completeness,
    strengths: skills.slice(0, 8),
    missing: skills.length < 4 ? ['Primary skills with evidence', 'Secondary skills'] : [],
    suggestion: 'Order skills by relevance to the work you want, and keep each one backed by proof.',
    reason: 'Skills are the client’s first filter; unbacked skills are a credibility risk.',
    approvalStatus: completeness >= 85 ? 'approved' : 'pending',
  }
}

function reviewEmployment(employment: unknown[]): DossierSectionReview {
  const rows = employment as Array<{ role?: string; employer?: string; achievements?: unknown[]; responsibilities?: unknown[] }>
  const withRole = rows.filter((r) => r.role).length
  const withEvidence = rows.filter((r) => (r.achievements?.length ?? 0) > 0 || (r.responsibilities?.length ?? 0) > 0).length
  const completeness = withRole >= 2 && withEvidence >= 1 ? 90 : withRole >= 1 ? 60 : 0
  return {
    key: 'employment',
    label: 'Employment history',
    completeness,
    strengths: rows.filter((r) => r.role).slice(0, 3).map((r) => `${r.role} · ${r.employer ?? '—'}`),
    missing: withRole === 0 ? ['At least one role with an employer'] : withEvidence === 0 ? ['What you personally delivered in a role'] : [],
    suggestion: 'For each role, add one achievement you personally owned with a technology and an outcome.',
    reason: 'Clients hire a person, not a skill list.',
    approvalStatus: completeness >= 90 ? 'approved' : 'pending',
  }
}

function reviewPortfolio(portfolio: unknown[]): DossierSectionReview {
  const rows = portfolio as Array<{ verified?: boolean; permission?: boolean; name?: string }>
  const permitted = rows.filter((r) => r.verified || r.permission)
  const completeness = permitted.length >= 2 ? 100 : permitted.length === 1 ? 60 : 0
  return {
    key: 'portfolio',
    label: 'Portfolio evidence',
    completeness,
    strengths: permitted.slice(0, 3).map((r) => r.name ?? 'Project'),
    missing: permitted.length === 0 ? ['At least one permitted project with your actual contribution'] : permitted.length < 2 ? ['A second permitted project'] : [],
    suggestion: 'Add the problem, your contribution, the technology and the outcome — and confirm permission to share.',
    reason: 'Named, permitted proof is the strongest proposal evidence.',
    approvalStatus: completeness >= 100 ? 'approved' : 'pending',
  }
}

function reviewPositioning(positioning: Record<string, unknown>): DossierSectionReview {
  const differentiators = (positioning.differentiators as string[] | undefined) ?? []
  const industries = (positioning.preferredIndustries as string[] | undefined) ?? []
  const completeness = differentiators.length > 0 && industries.length > 0 ? 90 : differentiators.length > 0 || industries.length > 0 ? 55 : 20
  return {
    key: 'positioning',
    label: 'Commercial positioning',
    completeness,
    strengths: [...differentiators, ...industries].slice(0, 4),
    missing: differentiators.length === 0 ? ['Your strongest differentiators'] : [], 
    suggestion: 'State the clients and engagements you want, and the work Relay should not recommend.',
    reason: 'Positioning decides which opportunities are worth a Connect.',
    approvalStatus: completeness >= 90 ? 'approved' : 'pending',
  }
}

function reviewCommunication(communication: Record<string, unknown>): DossierSectionReview {
  const fields = ['greeting', 'technicalDepth', 'messageLength', 'terminology'] as const
  const filled = fields.filter((f) => communication[f])
  const completeness = Math.round((filled.length / fields.length) * 100)
  return {
    key: 'communication',
    label: 'Communication style',
    completeness,
    strengths: filled.map((f) => String(f)),
    missing: fields.filter((f) => !communication[f]).map((f) => `Communication preference: ${f}`),
    suggestion: 'Record the natural voice so proposals sound like the person doing the work.',
    reason: 'A consistent voice is the difference between a proposal and a template.',
    approvalStatus: completeness >= 75 ? 'approved' : 'pending',
  }
}

function reviewCertifications(cards: ProofCard[]): DossierSectionReview {
  const certs = cards.filter((c) => c.sourceType === 'certification' && c.verified)
  const completeness = certs.length > 0 ? 100 : 0
  return {
    key: 'certifications',
    label: 'Certifications',
    completeness,
    strengths: certs.map((c) => c.capability),
    missing: certs.length === 0 ? [] : [],
    suggestion: 'Add only certifications you can evidence.',
    reason: 'Some roles require certifications; an empty section is not a negative.',
    approvalStatus: certs.length > 0 ? 'approved' : 'missing',
  }
}

function reviewEducation(positioning: Record<string, unknown>): DossierSectionReview {
  const education = (positioning.education as string[] | undefined) ?? []
  const completeness = education.length > 0 ? 100 : 0
  return {
    key: 'education',
    label: 'Education',
    completeness,
    strengths: education.slice(0, 3),
    missing: [],
    suggestion: 'Add a degree or course only when it is verified and relevant.',
    reason: 'Education is optional on Upwork; an empty section is not a negative.',
    approvalStatus: education.length > 0 ? 'approved' : 'missing',
  }
}

/**
 * Photo readiness is a user-provided fact (positioning.photoReady), never an
 * inference from a URL. A missing photo is a real conversion risk.
 */
function reviewPhoto(positioning: Record<string, unknown>): DossierSectionReview {
  const ready = positioning.photoReady === true
  return {
    key: 'photo',
    label: 'Profile photo',
    completeness: ready ? 100 : 0,
    strengths: ready ? ['A professional photo is in place'] : [],
    missing: ready ? [] : ['Confirm a professional photo is uploaded and current'],
    suggestion: 'Use a clear, recent, well-lit headshot with a plain background.',
    reason: 'Clients trust a real person; a missing or stale photo costs replies.',
    approvalStatus: ready ? 'approved' : 'missing',
  }
}

function buildQuestions(sections: DossierSectionReview[]): string[] {
  const questions: string[] = []
  for (const section of sections) {
    if (section.completeness >= 90) continue
    if (section.key === 'employment') questions.push('What did you personally build in this role, and which technology decisions did you own?')
    if (section.key === 'portfolio') questions.push('Which project demonstrates this skill, and are you authorized to share it?')
    if (section.key === 'positioning') questions.push('What type of clients do you want, and what work should Relay not recommend?')
    if (section.key === 'overview') questions.push('What is the strongest business result you can verify?')
  }
  if (questions.length === 0) questions.push('Everything is evidenced. Add a new project when one completes.')
  return [...new Set(questions)].slice(0, 5)
}
