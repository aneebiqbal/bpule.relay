/**
 * Relay V9 cross-product workflow planning — pure assembly only.
 *
 * Every planner turns one canonical entity into the next without inventing a
 * client, lead or outcome: a captured opportunity reuses its existing lead id,
 * a proposal carries only approved evidence refs, a won handoff requires the
 * won marker, and a coaching task is keyed by rep + weak-day set. The service
 * layer persists these plans idempotently; nothing here touches a database.
 */
import type { GenerationTarget, ProfileEvidence } from '@/lib/generation/sales-context'
import type { SalesMemoryType } from '@/lib/domain/types'
import { isProductionSafeProof } from '@/lib/relay/profile-intelligence'
import { companyKey } from '@/lib/leads/normalize'

// ── qualified opportunity → assigned lead ────────────────────────────────────

export interface OpportunityDossier {
  id: string
  company: string
  /** Canonical dossier dedupe key; falls back to the company key. */
  dedupeKey?: string | null
  contactName?: string | null
  contactTitle?: string | null
  titleRaw?: string | null
  url?: string | null
  signalType?: string | null
  signalEvidence?: string | null
  tags?: string[]
  score?: number | null
  verdict?: string | null
  urgency?: string | null
  /** Canonical lead this opportunity already became. When set, never plan a second lead. */
  convertedLeadId?: string | null
  proofRefs?: string[]
}

export interface PlanAssignee {
  id: string
  name?: string | null
}

export interface OpportunityLeadPlan {
  /** `reuse` means the canonical lead already exists — the service must not create one. */
  action: 'create' | 'reuse'
  /** Raw company key, the same dedupe key createLead uses. */
  dedupeKey: string
  canonicalLeadId: string | null
  assigneeRepId: string
  taskTitle: string
  reason: string
  proposalProofRefs: string[]
}

export function planOpportunityToLead(
  dossier: OpportunityDossier,
  rep: PlanAssignee,
): OpportunityLeadPlan {
  const key = dossier.dedupeKey?.trim() || companyKey(dossier.company ?? '')
  const converted = dossier.convertedLeadId ?? null
  const action: OpportunityLeadPlan['action'] = converted ? 'reuse' : 'create'
  const company = dossier.company?.trim() || 'Unknown company'
  const contact = dossier.contactName?.trim() || 'decision maker'
  const reasonBits: string[] = []
  if (dossier.urgency && dossier.urgency !== 'UNKNOWN') reasonBits.push(`urgency ${dossier.urgency}`)
  if (dossier.score != null) reasonBits.push(`score ${dossier.score}`)
  if (dossier.verdict) reasonBits.push(String(dossier.verdict))
  if (dossier.signalType) reasonBits.push(`signal ${dossier.signalType}`)
  if (converted) reasonBits.push(`already a lead (${converted})`)

  return {
    action,
    dedupeKey: key,
    canonicalLeadId: converted,
    assigneeRepId: rep.id,
    taskTitle: `${action === 'reuse' ? 'Work' : 'Qualify'} ${company} — ${contact}`,
    reason: reasonBits.join(' · ') || 'Qualified opportunity from a research dossier.',
    proposalProofRefs: [...(dossier.proofRefs ?? [])],
  }
}

// ── research dossier → personalized proposal payload ─────────────────────────

export interface DossierTarget {
  id: string
  channel: 'linkedin' | 'upwork' | 'email'
  company?: string | null
  contactName?: string | null
  contactTitle?: string | null
  title?: string | null
  description?: string | null
  requiredSkills?: string[]
  tags?: string[]
  signalEvidence?: string | null
  screeningQuestions?: string[]
  budget?: string | null
}

export interface ApprovedProofRef {
  id: string
  kind: 'proof_card' | 'proof_item' | 'portfolio_project' | 'review'
  title: string
  claim: string
  verified: boolean
}

export interface ProposalPayload {
  channel: DossierTarget['channel']
  target: GenerationTarget
  evidenceRefs: ApprovedProofRef[]
  claimableText: string[]
  /** Always true: the payload never carries an unapproved claim. */
  approvedOnly: true
}

/**
 * The only evidence a proposal may reference. A proof card must be verified,
 * a proof item must have permission on file, a review must be safe for
 * outreach, and a portfolio project must carry an approved outcome.
 */
export function approvedEvidenceRefs(evidence: ProfileEvidence): ApprovedProofRef[] {
  const refs: ApprovedProofRef[] = []
  for (const card of evidence.proofCards) {
    if (!isProductionSafeProof(card)) continue
    refs.push({ id: card.id, kind: 'proof_card', title: card.capability, claim: card.safeClaim, verified: true })
  }
  for (const item of evidence.proofItems) {
    if (!item.permissionOnFile) continue
    refs.push({ id: item.id, kind: 'proof_item', title: item.projectSummary.split('.')[0] ?? item.projectSummary, claim: item.projectSummary, verified: true })
  }
  for (const project of evidence.portfolioProjects) {
    if (!project.outcome) continue
    refs.push({
      id: project.id,
      kind: 'portfolio_project',
      title: project.title,
      claim: [project.role, project.description, project.outcome].filter(Boolean).join(' — '),
      verified: true,
    })
  }
  for (const review of evidence.reviews) {
    if (!review.safeForOutreach) continue
    refs.push({ id: review.id, kind: 'review', title: 'Client review', claim: review.text, verified: true })
  }
  return refs
}

/** Evidence narrowed to the approved facts, so prompt blocks can never leak an unapproved claim. */
export function filterApprovedEvidence(evidence: ProfileEvidence): ProfileEvidence {
  const approved = new Set(approvedEvidenceRefs(evidence).map((ref) => ref.id))
  return {
    proofCards: evidence.proofCards.filter((c) => approved.has(c.id)),
    proofItems: evidence.proofItems.filter((i) => approved.has(i.id)),
    portfolioProjects: evidence.portfolioProjects.filter((p) => approved.has(p.id)),
    reviews: evidence.reviews.filter((r) => approved.has(r.id)),
    // Experience and claims are canonical profile truth, not delivery claims.
    experience: evidence.experience,
    claims: evidence.claims.filter((c) => !c.userRejected),
  }
}

export function planDossierProposal(
  dossier: DossierTarget,
  knowledgeBlock: ProfileEvidence,
  profile: {
    id: string
    displayName?: string | null
    title?: string | null
    summary?: string | null
    skills?: string[]
    technologies?: string[]
  },
): ProposalPayload {
  const evidenceRefs = approvedEvidenceRefs(knowledgeBlock)
  const target: GenerationTarget = {
    channel: dossier.channel,
    company: dossier.company ?? null,
    contactName: dossier.contactName ?? null,
    contactTitle: dossier.contactTitle ?? null,
    title: dossier.title ?? null,
    description: dossier.description ?? null,
    requiredSkills: dossier.requiredSkills ?? [],
    tags: dossier.tags ?? [],
    signalEvidence: dossier.signalEvidence ?? null,
    screeningQuestions: dossier.screeningQuestions ?? [],
    budget: dossier.budget ?? null,
  }
  const claimableText = [
    profile.displayName ?? 'Sender',
    profile.title,
    profile.summary,
    ...(profile.skills ?? []),
    ...(profile.technologies ?? []),
    ...evidenceRefs.map((ref) => `${ref.title} ${ref.claim}`),
  ].filter((value): value is string => Boolean(value))

  return { channel: dossier.channel, target, evidenceRefs, claimableText, approvedOnly: true }
}

// ── won lead → client / project handoff ───────────────────────────────────────

export interface WonLead {
  id: string
  company: string
  contactName?: string | null
  ownerRepId: string | null
  status: string
  wonAt?: string | null
}

export interface PortfolioSeedProof {
  id: string
  kind: string
  claim: string
}

export interface PortfolioSeed {
  profileId: string
  title?: string | null
  role?: string | null
  technologies?: string[]
  approvedProofRefs: PortfolioSeedProof[]
}

export interface PortfolioProjectDraft {
  profileId: string
  projectTitle: string
  myRole: string | null
  description: string
  technologies: string[]
  /** `manual` is the canonical portfolio_projects draft source; the table has no status column. */
  sourceKind: 'manual'
  proofRefs: string[]
}

export interface WonHandoffPlan {
  eligible: boolean
  reason: string | null
  handoffFacts: {
    leadId: string
    company: string
    contactName: string | null
    ownerRepId: string | null
    wonAt: string | null
    deliverables: string[]
  }
  portfolioProjectDraft: PortfolioProjectDraft | null
}

export function planWonHandoff(wonLead: WonLead, portfolioSeed?: PortfolioSeed | null): WonHandoffPlan {
  const won = wonLead.status === 'won' || Boolean(wonLead.wonAt)
  const handoffFacts = {
    leadId: wonLead.id,
    company: wonLead.company,
    contactName: wonLead.contactName ?? null,
    ownerRepId: wonLead.ownerRepId,
    wonAt: wonLead.wonAt ?? null,
    deliverables: [] as string[],
  }

  if (!won) {
    return {
      eligible: false,
      reason: 'Lead is not marked won; a client handoff requires the won marker.',
      handoffFacts,
      portfolioProjectDraft: null,
    }
  }

  const approved = portfolioSeed?.approvedProofRefs ?? []
  const portfolioProjectDraft: PortfolioProjectDraft | null =
    portfolioSeed?.profileId && approved.length > 0
      ? {
        profileId: portfolioSeed.profileId,
        projectTitle: portfolioSeed.title?.trim() || `${wonLead.company} engagement`,
        myRole: portfolioSeed.role?.trim() || null,
        description: approved.map((ref) => ref.claim.trim()).filter(Boolean).join('; '),
        technologies: [...(portfolioSeed.technologies ?? [])],
        sourceKind: 'manual',
        proofRefs: approved.map((ref) => ref.id),
      }
      : null

  return { eligible: true, reason: null, handoffFacts, portfolioProjectDraft }
}

// ── recurring market problems → Studio content opportunity ───────────────────

export interface RecurringProblem {
  id: string
  title: string
  observation?: string | null
  evidenceRefs?: string[]
  audienceSegment?: string | null
}

export interface StudioBriefPlan {
  title: string
  thesis: string
  evidenceRefs: string[]
  targetPersonas: string[]
  sourceProblemIds: string[]
  territory: string
  contentJob: 'teach'
}

function clip(text: string, max: number): string {
  const trimmed = text.replace(/\s+/g, ' ').trim()
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed
}

export function planStudioBrief(problems: RecurringProblem[]): StudioBriefPlan {
  if (problems.length === 0) {
    return {
      title: 'No recurring problem selected',
      thesis: '',
      evidenceRefs: [],
      targetPersonas: [],
      sourceProblemIds: [],
      territory: 'market',
      contentJob: 'teach',
    }
  }

  const sourceProblemIds = problems.map((problem) => problem.id)
  const observations = problems
    .map((problem) => problem.observation?.trim() || problem.title.trim())
    .filter(Boolean)
  const thesis = clip([...new Set(observations)].join('; '), 800)
  const evidenceRefs = [
    ...new Set(problems.flatMap((problem) => [problem.id, ...(problem.evidenceRefs ?? [])])),
  ]
  const targetPersonas = [
    ...new Set(problems.map((problem) => problem.audienceSegment?.trim()).filter((v): v is string => Boolean(v))),
  ]

  return {
    title: clip(problems[0].title.trim(), 140),
    thesis,
    evidenceRefs,
    targetPersonas,
    sourceProblemIds,
    territory: targetPersonas[0] ?? 'market',
    contentJob: 'teach',
  }
}

// ── BD training weaknesses → manager coaching ────────────────────────────────

export interface CoachingTaskPlan {
  kind: 'REVIEW'
  title: string
  description: string
  /** Rep + weak-day set. Two batches with the same days share one task. */
  dedupeKey: string
  weakDays: number[]
}

export function planCoachingTask(weakDays: number[]): CoachingTaskPlan {
  const days = [...new Set(weakDays)]
    .filter((day) => Number.isInteger(day))
    .sort((a, b) => a - b)
  const dedupeKey = `coaching:bd:${days.join(',')}`

  return {
    kind: 'REVIEW',
    title: days.length > 0 ? `BD coaching — training days ${days.join(', ')}` : 'BD coaching — full program review',
    description:
      days.length > 0
        ? `Review and coach the rep on training day(s) ${days.join(', ')}.`
        : 'Review the rep’s full BD training program.',
    dedupeKey,
    weakDays: days,
  }
}

// ── human feedback → future recommendations ──────────────────────────────────

export interface HumanFeedbackInput {
  repId: string
  content: string
  leadId?: string | null
  profileId?: string | null
  channel?: string | null
  stage?: string | null
  outcome?: 'positive' | 'negative' | 'neutral' | null
  memoryType?: SalesMemoryType
}

export interface HumanFeedbackMemoryPlan {
  memoryType: SalesMemoryType
  content: string
  leadId: string | null
  profileId: string | null
  channel: string | null
  stage: string | null
  outcome: 'positive' | 'negative' | 'neutral' | null
}

/**
 * Human feedback becomes a canonical sales-memory row the recommendation
 * engine (src/lib/brain) can read. The content is the human's own words —
 * never an inferred claim.
 */
export function planHumanFeedbackMemory(input: HumanFeedbackInput): HumanFeedbackMemoryPlan {
  return {
    memoryType: input.memoryType ?? 'edit_pattern',
    content: clip(input.content, 500),
    leadId: input.leadId ?? null,
    profileId: input.profileId ?? null,
    channel: input.channel ?? null,
    stage: input.stage ?? null,
    outcome: input.outcome ?? null,
  }
}
