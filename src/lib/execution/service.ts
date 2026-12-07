/**
 * Relay V9 cross-product execution — the write half of the workflow planners.
 *
 * Every write is idempotent (find-first or unique-key), organization-scoped and
 * carries the canonical entity ids produced by src/lib/execution/workflows.ts.
 * Routes own authentication and the admin/owner/manager gate; this layer owns
 * the data invariant. No message is ever sent from here.
 */
import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'
import type { ScoutStore } from '@/lib/store/types'
import type { CapturedProspect, Profile, UpworkJob } from '@/lib/domain/types'
import { createAssignedTask } from '@/lib/tasks/assigned-tasks'
import { listTrainingProgress, projectRepReadiness } from '@/lib/training/service'
import { loadProfileEvidence } from '@/lib/generation/profile-evidence'
import { buildSalesGenerationContext, formatEvidenceBlock, formatProfileBlock, formatTargetBlock } from '@/lib/generation/sales-context'
import { convertDossierToLead, getDossier, type OpportunityDossierRow } from '@/lib/opportunities/service'
import {
  approvedEvidenceRefs,
  filterApprovedEvidence,
  planCoachingTask,
  planDossierProposal,
  planHumanFeedbackMemory,
  planOpportunityToLead,
  planStudioBrief,
  planWonHandoff,
  type DossierTarget,
  type RecurringProblem,
} from '@/lib/execution/workflows'

export class WorkflowError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 400) {
    super(message)
  }
}

type Row = Record<string, unknown>

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

// ── qualified opportunity → assigned lead ────────────────────────────────────

export interface AssignExecutionResult {
  dossierId: string
  action: 'create' | 'reuse'
  leadId: string
  taskId: string
  taskCreated: boolean
  plan: ReturnType<typeof planOpportunityToLead>
}

/**
 * Assign a qualified opportunity dossier to a rep.
 *
 * Lead creation is delegated to the canonical dossier convert path
 * (`convertDossierToLead`) so there is exactly one writer of `leads` and one
 * source of dedupe/conversion truth. This function adds the two things the
 * convert path does not do: move lead ownership to the assignee and guarantee
 * one open task for the lead.
 */
export async function executeAssignOpportunity(
  store: ScoutStore,
  auth: AuthContext,
  input: { dossierId: string; assigneeRepId: string },
): Promise<AssignExecutionResult> {
  const client = store.getSupabaseClient()
  const dossier = await getDossier(client, auth.orgId, input.dossierId)
  if (!dossier) throw new WorkflowError('Opportunity not found.', 404)

  const assignee = await client
    .from('reps')
    .select('id')
    .eq('id', input.assigneeRepId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (!assignee.data) throw new WorkflowError('Assignee is not in your organization.', 403)

  const plan = planOpportunityToLead(
    {
      id: dossier.id,
      company: dossier.company_name ?? 'Unknown company',
      dedupeKey: dossier.dedupe_key,
      contactName: dossier.decision_makers[0]?.name ?? null,
      contactTitle: dossier.decision_makers[0]?.title ?? null,
      titleRaw: dossier.title,
      signalEvidence: dossier.evidence[0]?.text ?? null,
      tags: dossier.service_fit?.capabilities ?? [],
      score: dossier.service_fit?.score ?? null,
      verdict: dossier.service_fit?.level ?? null,
      urgency: dossier.urgency,
      convertedLeadId: dossier.converted_lead_id,
    },
    { id: input.assigneeRepId },
  )

  const converted = await convertDossierToLead(client, {
    orgId: auth.orgId,
    dossierId: dossier.id,
    actorRepId: auth.repId,
    assigneeRepId: input.assigneeRepId,
    store,
    auth,
  })

  if (converted.blocked && !converted.lead) {
    throw new WorkflowError(converted.reason ?? 'This opportunity could not become a lead.', 409)
  }

  let leadId = converted.lead?.id ?? null
  if (!leadId && converted.dossier.converted_lead_id) {
    // Already converted on an earlier run; the convert path could not read the
    // lead back through the store gate, so resolve it organization-scoped.
    const { data: leadRow } = await client
      .from('leads')
      .select('id')
      .eq('id', converted.dossier.converted_lead_id)
      .eq('organization_id', auth.orgId)
      .maybeSingle()
    leadId = (leadRow?.id as string | undefined) ?? null
  }
  if (!leadId) throw new WorkflowError('Lead was not created.', 409)

  const ownerRepId = converted.lead?.ownerRepId ?? null
  if (ownerRepId !== input.assigneeRepId) {
    await client
      .from('leads')
      .update({ owner_rep_id: input.assigneeRepId })
      .eq('id', leadId)
      .eq('organization_id', auth.orgId)
  }

  // One open task per lead+assignee. The convert path already opens a RESEARCH
  // task; reuse it rather than opening a second record for the same work.
  const existingTask = await client
    .from('assigned_tasks')
    .select('id')
    .eq('organization_id', auth.orgId)
    .eq('lead_id', leadId)
    .eq('assignee_rep_id', input.assigneeRepId)
    .in('status', ['OPEN', 'IN_PROGRESS', 'WAITING'])
    .maybeSingle()

  let taskId: string
  let taskCreated: boolean
  const convertedTaskId = typeof (converted.task as { id?: string } | null)?.id === 'string'
    ? (converted.task as { id: string }).id
    : null
  if (existingTask.data) {
    taskId = existingTask.data.id as string
    taskCreated = false
  } else if (convertedTaskId) {
    taskId = convertedTaskId
    taskCreated = false
  } else {
    const task = await createAssignedTask(client, auth, {
      assigneeRepId: input.assigneeRepId,
      kind: 'REVIEW',
      title: plan.taskTitle,
      description: plan.reason,
      leadId,
    })
    taskId = task.id
    taskCreated = true
  }

  return {
    dossierId: dossier.id,
    action: converted.alreadyConverted ? 'reuse' : 'create',
    leadId,
    taskId,
    taskCreated,
    plan,
  }
}

// ── research dossier → proposal context ──────────────────────────────────────

export type DossierKind = 'lead' | 'upwork_job' | 'captured_prospect' | 'opportunity_dossier'

export interface ProposalContextResult {
  context: {
    channel: DossierTarget['channel']
    dossierId: string
    dossierKind: DossierKind
    profileId: string
    target: unknown
    evidenceRefs: ReturnType<typeof approvedEvidenceRefs>
    claimableText: string[]
    approvedOnly: true
  }
  targetBlock: string
  evidenceBlock: string
  profileBlock: string
}

function targetFromLead(row: Row): DossierTarget {
  const intelligence = (row.canonical_intelligence as Record<string, unknown> | null) ?? {}
  return {
    id: String(row.id),
    channel: row.source === 'upwork' ? 'upwork' : 'linkedin',
    company: str(row.company),
    contactName: str(row.contact_name),
    contactTitle: str(row.contact_title),
    title: str(row.title_raw),
    description: str(row.inbound_message) ?? str(row.raw_input) ?? str(intelligence.qualification),
    requiredSkills: Array.isArray(row.tags) ? (row.tags as string[]) : [],
    tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
    signalEvidence: str(row.signal_evidence) ?? str(intelligence.signalEvidence),
  }
}

function targetFromJob(job: UpworkJob): DossierTarget {
  const budget = [job.budgetMin, job.budgetMax].filter((v) => v != null).join('–')
  return {
    id: job.id,
    channel: 'upwork',
    company: job.clientName ?? null,
    title: job.title,
    description: job.description,
    requiredSkills: [...job.requiredSkills],
    tags: [...job.tags],
    screeningQuestions: [...job.screeningQuestions],
    signalEvidence: job.urgencySignal,
    budget: budget || null,
  }
}

function targetFromProspect(prospect: CapturedProspect): DossierTarget {
  const intelligence = (prospect.canonicalIntelligence ?? {}) as Record<string, unknown>
  const capabilities = Array.isArray(intelligence.capabilities) ? (intelligence.capabilities as string[]) : []
  return {
    id: prospect.id,
    channel: 'linkedin',
    company: prospect.extractedCompany,
    contactName: prospect.extractedName,
    contactTitle: prospect.extractedTitle,
    title: prospect.extractedTitle,
    description: str(intelligence.qualification),
    requiredSkills: capabilities,
    tags: capabilities,
    signalEvidence: str(intelligence.signalEvidence),
  }
}

function targetFromDossier(dossier: OpportunityDossierRow): DossierTarget {
  const decisionMaker = dossier.decision_makers[0]
  const firstEvidence = dossier.evidence[0]
  const capabilities = dossier.service_fit?.capabilities ?? []
  return {
    id: dossier.id,
    channel: dossier.source === 'upwork' ? 'upwork' : 'linkedin',
    company: dossier.company_name,
    contactName: decisionMaker?.name ?? null,
    contactTitle: decisionMaker?.title ?? null,
    title: dossier.title,
    description: dossier.recommended_action ?? firstEvidence?.text ?? null,
    requiredSkills: capabilities,
    tags: capabilities,
    signalEvidence: firstEvidence?.text ?? null,
  }
}

export async function executeProposalContext(
  store: ScoutStore,
  auth: AuthContext,
  input: { dossierId: string; dossierKind: DossierKind; profileId?: string | null },
): Promise<ProposalContextResult> {
  const client = store.getSupabaseClient()
  let target: DossierTarget
  let profileId = input.profileId ?? null

  if (input.dossierKind === 'lead') {
    const { data } = await client
      .from('leads')
      .select('*')
      .eq('id', input.dossierId)
      .eq('organization_id', auth.orgId)
      .maybeSingle()
    if (!data) throw new WorkflowError('Lead not found.', 404)
    target = targetFromLead(data as Row)
    profileId ??= str((data as Row).sender_profile_id)
  } else if (input.dossierKind === 'upwork_job') {
    const job = await store.getUpworkJob(input.dossierId)
    if (!job) throw new WorkflowError('Upwork job not found.', 404)
    target = targetFromJob(job)
    profileId ??= job.senderProfileId ?? null
  } else if (input.dossierKind === 'opportunity_dossier') {
    const dossier = await getDossier(client, auth.orgId, input.dossierId)
    if (!dossier) throw new WorkflowError('Opportunity dossier not found.', 404)
    target = targetFromDossier(dossier)
  } else {
    const prospect = await store.getCapturedProspect(input.dossierId)
    if (!prospect || prospect.organizationId !== auth.orgId) {
      throw new WorkflowError('Opportunity not found.', 404)
    }
    target = targetFromProspect(prospect)
    profileId ??= prospect.senderProfileId
  }

  if (!profileId) throw new WorkflowError('This dossier has no sender profile to generate from.', 400)
  const profile: Profile | null = await store.getProfile(profileId)
  if (!profile || profile.organizationId !== auth.orgId) {
    throw new WorkflowError('Profile not found.', 404)
  }

  const evidence = await loadProfileEvidence(client, profile.id)
  const payload = planDossierProposal(target, evidence, profile)
  const context = buildSalesGenerationContext({
    profile,
    evidence: filterApprovedEvidence(evidence),
    channel: payload.channel,
    target: payload.target,
    conversation: { priorMessages: [] },
  })

  return {
    context: {
      channel: payload.channel,
      dossierId: input.dossierId,
      dossierKind: input.dossierKind,
      profileId: profile.id,
      target: payload.target,
      evidenceRefs: payload.evidenceRefs,
      claimableText: payload.claimableText,
      approvedOnly: true,
    },
    targetBlock: formatTargetBlock(context),
    evidenceBlock: formatEvidenceBlock(context),
    profileBlock: formatProfileBlock(context),
  }
}

// ── won lead → client / project handoff ──────────────────────────────────────

export interface WonHandoffResult {
  handoffId: string
  handoffCreated: boolean
  leadId: string
  portfolioProjectId: string | null
  portfolioProjectCreated: boolean
  plan: ReturnType<typeof planWonHandoff>
}

/** Won marker is the lead status OR the conversation's explicit won_at. */
async function loadWonLead(client: DbClient, orgId: string, leadId: string) {
  const { data: lead, error } = await client
    .from('leads')
    .select('id, company, contact_name, owner_rep_id, status')
    .eq('id', leadId)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (error) throw error
  if (!lead) return null
  const { data: conv } = await client
    .from('conversation_states')
    .select('won_at')
    .eq('lead_id', leadId)
    .maybeSingle()
  return {
    id: lead.id as string,
    company: lead.company as string,
    contactName: (lead.contact_name as string | null) ?? null,
    ownerRepId: (lead.owner_rep_id as string | null) ?? null,
    status: lead.status as string,
    wonAt: (conv?.won_at as string | null) ?? null,
  }
}

export async function executeWonHandoff(
  store: ScoutStore,
  auth: AuthContext,
  input: { leadId: string },
): Promise<WonHandoffResult> {
  const client = store.getSupabaseClient()
  const lead = await loadWonLead(client, auth.orgId, input.leadId)
  if (!lead) throw new WorkflowError('Lead not found.', 404)

  // Portfolio knowledge may only come from already-approved proof facts.
  let seed: Parameters<typeof planWonHandoff>[1] = null
  const profileId = await client
    .from('leads')
    .select('sender_profile_id')
    .eq('id', lead.id)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
    .then((r) => str((r.data as Row | null)?.sender_profile_id))
  if (profileId) {
    const evidence = await loadProfileEvidence(client, profileId)
    seed = {
      profileId,
      title: `${lead.company} — ${lead.contactName ?? 'client'} delivery`,
      approvedProofRefs: approvedEvidenceRefs(evidence).map((ref) => ({ id: ref.id, kind: ref.kind, claim: ref.claim })),
    }
  }

  const plan = planWonHandoff(lead, seed)
  if (!plan.eligible) throw new WorkflowError(plan.reason ?? 'Lead is not won.', 409)

  const existingHandoffs = await client
    .from('responsibility_handoffs')
    .select('id, plan')
    .eq('organization_id', auth.orgId)
    .order('created_at', { ascending: false })
    .limit(200)
  const existing = (existingHandoffs.data ?? []).find(
    (row) => ((row.plan as Record<string, unknown> | null)?.leadId) === lead.id,
  )

  const now = new Date().toISOString()
  let handoffId: string
  let handoffCreated: boolean
  if (existing) {
    handoffId = existing.id as string
    handoffCreated = false
    // Replay is idempotent. The update is best-effort: the authenticated
    // client has no update policy on this table (the worker path does), so a
    // no-op here still leaves exactly one handoff for the lead.
    await client
      .from('responsibility_handoffs')
      .update({
        status: 'completed',
        plan: plan.handoffFacts as unknown as Record<string, unknown>,
        result: { leadId: lead.id, portfolioDraft: plan.portfolioProjectDraft },
        finished_at: now,
        error: null,
      })
      .eq('id', handoffId)
      .eq('organization_id', auth.orgId)
      .select('id')
      .maybeSingle()
  } else {
    const inserted = await client
      .from('responsibility_handoffs')
      .insert({
        organization_id: auth.orgId,
        from_rep_id: lead.ownerRepId ?? auth.repId,
        to_rep_id: lead.ownerRepId ?? auth.repId,
        status: 'completed',
        plan: plan.handoffFacts as unknown as Record<string, unknown>,
        result: { leadId: lead.id, portfolioDraft: plan.portfolioProjectDraft },
        created_by: auth.repId,
        started_at: now,
        finished_at: now,
      })
      .select('id')
      .single()
    if (inserted.error || !inserted.data) {
      throw new WorkflowError(inserted.error?.message ?? 'Could not record the handoff.', 409)
    }
    handoffId = inserted.data.id as string
    handoffCreated = true
  }

  // The portfolio draft is optional and admin-gated; a failure here must not
  // undo the handoff, which is the canonical record.
  let portfolioProjectId: string | null = null
  let portfolioProjectCreated = false
  if (plan.portfolioProjectDraft) {
    const draft = plan.portfolioProjectDraft
    const existingProject = await client
      .from('portfolio_projects')
      .select('id')
      .eq('organization_id', auth.orgId)
      .eq('profile_id', draft.profileId)
      .eq('project_title', draft.projectTitle)
      .maybeSingle()
    if (existingProject.data) {
      portfolioProjectId = existingProject.data.id as string
      await client
        .from('portfolio_projects')
        .update({ description: draft.description, technologies: draft.technologies, my_role: draft.myRole })
        .eq('id', portfolioProjectId)
        .eq('organization_id', auth.orgId)
    } else {
      const inserted = await client
        .from('portfolio_projects')
        .insert({
          organization_id: auth.orgId,
          profile_id: draft.profileId,
          project_title: draft.projectTitle,
          my_role: draft.myRole,
          description: draft.description,
          technologies: draft.technologies,
          source_kind: 'manual',
        })
        .select('id')
        .maybeSingle()
      if (inserted.data) {
        portfolioProjectId = inserted.data.id as string
        portfolioProjectCreated = true
      }
    }
  }

  return { handoffId, handoffCreated, leadId: lead.id, portfolioProjectId, portfolioProjectCreated, plan }
}

// ── recurring market problems → Studio content opportunity ───────────────────

export interface StudioBriefResult {
  brief: ReturnType<typeof planStudioBrief>
  opportunityId: string
  created: boolean
  problems: RecurringProblem[]
}

async function loadProblems(client: DbClient, auth: AuthContext, input: { problemIds?: string[]; query?: string }): Promise<RecurringProblem[]> {
  if (input.problemIds && input.problemIds.length > 0) {
    const problems: RecurringProblem[] = []
    for (const id of input.problemIds) {
      const opportunity = await client
        .from('content_opportunities')
        .select('id, title, description')
        .eq('id', id)
        .eq('organization_id', auth.orgId)
        .maybeSingle()
      if (!opportunity.data) throw new WorkflowError(`Recurring problem ${id} not found.`, 404)
      problems.push({
        id: opportunity.data.id as string,
        title: opportunity.data.title as string,
        observation: (opportunity.data.description as string | null) ?? null,
      })
    }
    return problems
  }

  const query = input.query?.trim()
  if (!query) throw new WorkflowError('Provide problemIds or a query.', 400)
  const { data, error } = await client
    .from('content_opportunities')
    .select('id, title, description')
    .eq('organization_id', auth.orgId)
    .limit(200)
  if (error) throw error
  const needle = query.toLowerCase()
  const matches = (data as Row[] ?? []).filter((row) =>
    String(row.title ?? '').toLowerCase().includes(needle)
    || String(row.description ?? '').toLowerCase().includes(needle),
  )
  if (matches.length === 0) throw new WorkflowError('No recurring problems match that query.', 404)
  return matches.slice(0, 20).map((row) => ({
    id: String(row.id),
    title: String(row.title),
    observation: str(row.description),
  }))
}

export async function executeStudioBrief(
  store: ScoutStore,
  auth: AuthContext,
  input: { problemIds?: string[]; query?: string },
): Promise<StudioBriefResult> {
  const client = store.getSupabaseClient()
  const problems = await loadProblems(client, auth, input)
  const brief = planStudioBrief(problems)

  const existing = await client
    .from('relay_content_opportunities')
    .select('id')
    .eq('organization_id', auth.orgId)
    .eq('title', brief.title)
    .maybeSingle()

  const payload = {
    source_type: 'content_gap',
    source_id: brief.sourceProblemIds[0] ?? null,
    title: brief.title,
    observation: brief.thesis,
    insight: brief.thesis,
    territory: brief.territory,
    audience_segment: brief.targetPersonas.join(', ') || 'market',
    content_job: brief.contentJob,
    evidence_strength: 'medium' as const,
    claim_boundaries: brief.evidenceRefs,
  }

  if (existing.data) {
    await client
      .from('relay_content_opportunities')
      .update(payload)
      .eq('id', existing.data.id)
      .eq('organization_id', auth.orgId)
    return { brief, opportunityId: existing.data.id as string, created: false, problems }
  }

  const inserted = await client
    .from('relay_content_opportunities')
    .insert({ organization_id: auth.orgId, ...payload })
    .select('id')
    .single()
  if (inserted.error || !inserted.data) {
    throw new WorkflowError(inserted.error?.message ?? 'Could not persist the Studio brief.', 409)
  }
  return { brief, opportunityId: inserted.data.id as string, created: true, problems }
}

// ── BD training weaknesses → manager coaching ────────────────────────────────

export interface CoachingResult {
  repId: string
  taskId: string | null
  created: boolean
  plan: ReturnType<typeof planCoachingTask>
  reason: string | null
}

export async function executeCoachingTask(
  store: ScoutStore,
  auth: AuthContext,
  input: { repId: string },
): Promise<CoachingResult> {
  const client = store.getSupabaseClient()
  const rep = await client
    .from('reps')
    .select('id')
    .eq('id', input.repId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (!rep.data) throw new WorkflowError('Rep not found.', 404)

  const rows = await listTrainingProgress(client, auth.orgId, input.repId)
  const readiness = projectRepReadiness(rows)
  const plan = planCoachingTask(readiness.weakDays)
  if (plan.weakDays.length === 0) {
    return { repId: input.repId, taskId: null, created: false, plan, reason: 'No weak training days.' }
  }

  const existing = await client
    .from('assigned_tasks')
    .select('id')
    .eq('organization_id', auth.orgId)
    .eq('assignee_rep_id', input.repId)
    .eq('kind', plan.kind)
    .eq('title', plan.title)
    .in('status', ['OPEN', 'IN_PROGRESS', 'WAITING'])
    .maybeSingle()

  if (existing.data) {
    return { repId: input.repId, taskId: existing.data.id as string, created: false, plan, reason: 'Coaching task already exists for this day set.' }
  }

  const task = await createAssignedTask(client, auth, {
    assigneeRepId: input.repId,
    kind: plan.kind,
    title: plan.title,
    description: plan.description,
  })
  return { repId: input.repId, taskId: task.id, created: true, plan, reason: null }
}

// ── human feedback → future recommendations ──────────────────────────────────

export interface HumanFeedbackResult {
  memory: ReturnType<typeof planHumanFeedbackMemory> & { id: string }
}

/**
 * Thin integration point for the recommendation engine (src/lib/brain, owned
 * separately). Free-form human feedback lands in the canonical `sales_memory`
 * table, which the recommendation engine reads. Recommendation-scoped feedback
 * belongs in brain's own writer instead:
 *   recordFeedback(client, { orgId, actorRepId, recommendationKey, state, note })
 * No brain import here — the contract is the row shape, not a coupling.
 */
export async function recordHumanFeedback(
  store: ScoutStore,
  auth: AuthContext,
  input: {
    content: string
    leadId?: string | null
    profileId?: string | null
    channel?: string | null
    stage?: string | null
    outcome?: 'positive' | 'negative' | 'neutral' | null
    memoryType?: Parameters<typeof planHumanFeedbackMemory>[0]['memoryType']
  },
): Promise<HumanFeedbackResult> {
  if (!input.content?.trim()) throw new WorkflowError('Feedback content is required.', 400)
  const plan = planHumanFeedbackMemory({
    repId: auth.repId,
    content: input.content,
    leadId: input.leadId ?? null,
    profileId: input.profileId ?? null,
    channel: input.channel ?? null,
    stage: input.stage ?? null,
    outcome: input.outcome ?? null,
    memoryType: input.memoryType,
  })
  const memory = await store.addSalesMemory(plan)
  return { memory: { ...plan, id: memory.id } }
}
