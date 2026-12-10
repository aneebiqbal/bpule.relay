/**
 * Opportunity execution — the lifecycle half of recovery.
 *
 * Discovery (`recovery.ts`) is a pure projection: it finds inbound signals and
 * never persists anything. This module turns each actionable signal into one
 * canonical assigned task, so execution reuses the existing task / completion /
 * outcome machinery instead of a second CRM. The two phases stay distinct:
 *
 *   discovery  → `RecoveryOpportunity` (what the client said, how relevant)
 *   execution  → `RecoveryExecutionPlan` + `assigned_tasks` (who does what by when)
 *
 * Idempotency: every opportunity carries a stable `recovery:<lead>:<signal>:
 * <action>` key. Repeated scheduler runs read the tasks already carrying that
 * key and create nothing new; an opportunity leaves the urgent queue only when
 * its task is resolved, deferred or dismissed.
 */
import type { DbClient } from '@/lib/db/types'
import {
  CAPABILITY_FAMILY_LABEL,
  DEFAULT_ORG_CAPABILITY_FAMILIES,
  mapToCapabilities,
  type CapabilityFamily,
} from '@/lib/scoring-v4/capability-taxonomy'
import type { AssignedTaskKind, UnifiedTaskPriority, UnifiedTaskStatus } from '@/lib/tasks/types'
import { createAssignedTask } from '@/lib/tasks/assigned-tasks'
import {
  buildRecoveryQueue,
  type RecoveryEvidence,
  type RecoveryInput,
  type RecoveryLead,
  type RecoveryMessage,
  type RecoveryOpportunity,
  type RecoveryRecommendedAction,
  type RecoveryRelevance,
  type RecoverySignal,
  type RecoveryUrgency,
} from './recovery'

// ── Lifecycle ────────────────────────────────────────────────────────────────

export type ExecutionState =
  | 'DISCOVERED'
  | 'QUEUED'
  | 'PREPARING'
  | 'AWAITING_REVIEW'
  | 'COMPLETED'
  | 'DEFERRED'
  | 'DISMISSED'

/** Irreversible end states. */
export const TERMINAL_EXECUTION_STATES: ReadonlySet<ExecutionState> = new Set([
  'COMPLETED',
  'DISMISSED',
])

/** States that keep an opportunity out of the urgent queue. Deferred is
 * recoverable through RESUME, but it must not nag until a human acts. */
export const QUEUE_EXCLUDED_STATES: ReadonlySet<ExecutionState> = new Set([
  ...TERMINAL_EXECUTION_STATES,
  'DEFERRED',
])

export type RecoveryOutcome = 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE' | 'NO_RESPONSE'
export type FollowUpDecision = 'ADVANCE' | 'NURTURE' | 'CLOSE'

export interface ExecutionLifecycle {
  state: ExecutionState
  outcome: RecoveryOutcome | null
  followUp: FollowUpDecision | null
  reviewedAt: string | null
  completedAt: string | null
  deferredUntil: string | null
  dismissedReason: string | null
}

export const DISCOVERED_EXECUTION: ExecutionLifecycle = {
  state: 'DISCOVERED',
  outcome: null,
  followUp: null,
  reviewedAt: null,
  completedAt: null,
  deferredUntil: null,
  dismissedReason: null,
}

export type ExecutionEvent =
  | { type: 'QUEUE' }
  | { type: 'START' }
  | { type: 'SUBMIT_REVIEW'; reviewerRepId: string }
  | { type: 'APPROVE_REVIEW'; reviewerRepId: string }
  | { type: 'COMPLETE'; outcome: RecoveryOutcome; actorRepId: string; followUp?: FollowUpDecision }
  | { type: 'DEFER'; until: string; reason?: string | null }
  | { type: 'RESUME' }
  | { type: 'DISMISS'; reason?: string | null }

const ACTIVE: ReadonlySet<ExecutionState> = new Set(['QUEUED', 'PREPARING', 'AWAITING_REVIEW'])

/**
 * Pure lifecycle reducer. Illegal transitions throw rather than silently
 * mutate, so a UI or worker cannot invent a state the product does not have.
 */
export function applyExecutionEvent(
  current: ExecutionLifecycle,
  event: ExecutionEvent,
  now: Date = new Date(),
): ExecutionLifecycle {
  if (TERMINAL_EXECUTION_STATES.has(current.state)) {
    throw new Error(`A ${current.state.toLowerCase()} opportunity cannot receive ${event.type}.`)
  }

  switch (event.type) {
    case 'QUEUE': {
      if (current.state !== 'DISCOVERED') throw new Error('Only a discovered opportunity can be queued.')
      return { ...current, state: 'QUEUED' }
    }
    case 'START': {
      if (!ACTIVE.has(current.state)) throw new Error('Only a queued, preparing or review opportunity can start.')
      return { ...current, state: 'PREPARING' }
    }
    case 'SUBMIT_REVIEW': {
      if (!ACTIVE.has(current.state)) throw new Error('Only active work can be submitted for review.')
      return { ...current, state: 'AWAITING_REVIEW', reviewedAt: now.toISOString() }
    }
    case 'APPROVE_REVIEW': {
      if (current.state !== 'AWAITING_REVIEW') throw new Error('Only an opportunity awaiting review can be approved.')
      return { ...current, state: 'PREPARING', reviewedAt: now.toISOString() }
    }
    case 'COMPLETE': {
      if (!ACTIVE.has(current.state)) throw new Error('Only active work can be completed.')
      if (!isRecoveryOutcome(event.outcome)) throw new Error('A completion requires a recorded outcome.')
      if (event.followUp && !isFollowUpDecision(event.followUp)) throw new Error('Unknown follow-up decision.')
      return {
        ...current,
        state: 'COMPLETED',
        outcome: event.outcome,
        followUp: event.followUp ?? null,
        completedAt: now.toISOString(),
      }
    }
    case 'DEFER': {
      if (!ACTIVE.has(current.state)) throw new Error('Only active work can be deferred.')
      const until = new Date(event.until)
      if (Number.isNaN(until.getTime())) throw new Error('A deferral needs a valid date.')
      if (until.getTime() <= now.getTime()) throw new Error('A deferral must be in the future.')
      return {
        ...current,
        state: 'DEFERRED',
        deferredUntil: until.toISOString(),
        dismissedReason: event.reason?.trim() ? event.reason.trim() : null,
      }
    }
    case 'RESUME': {
      if (current.state !== 'DEFERRED') throw new Error('Only a deferred opportunity can resume.')
      return { ...current, state: 'QUEUED', deferredUntil: null }
    }
    case 'DISMISS': {
      return {
        ...current,
        state: 'DISMISSED',
        dismissedReason: event.reason?.trim() ? event.reason.trim() : null,
      }
    }
  }
}

function isRecoveryOutcome(value: unknown): value is RecoveryOutcome {
  return value === 'POSITIVE' || value === 'NEUTRAL' || value === 'NEGATIVE' || value === 'NO_RESPONSE'
}

function isFollowUpDecision(value: unknown): value is FollowUpDecision {
  return value === 'ADVANCE' || value === 'NURTURE' || value === 'CLOSE'
}

/** Signals where a positive outcome is a real step forward, not just warmth. */
const ADVANCE_SIGNALS: ReadonlySet<RecoverySignal> = new Set([
  'MEETING_REQUEST',
  'BUYING_INTEREST',
  'PROPOSAL_REQUEST',
  'BUDGET_DISCUSSION',
])

/**
 * The follow-up decision the recorded outcome implies. A negative outcome
 * closes; no response nurtures; a positive commercial signal advances.
 */
export function recommendFollowUp(
  opportunity: RecoveryOpportunity,
  outcome: RecoveryOutcome,
): FollowUpDecision {
  if (outcome === 'NEGATIVE') return 'CLOSE'
  if (outcome === 'NO_RESPONSE' || outcome === 'NEUTRAL') return 'NURTURE'
  return opportunity.signal && ADVANCE_SIGNALS.has(opportunity.signal) ? 'ADVANCE' : 'NURTURE'
}

/** Derive the lifecycle state from the canonical assigned-task status. */
export function deriveExecutionState(status: UnifiedTaskStatus | string): ExecutionState {
  switch (status) {
    case 'OPEN':
      return 'QUEUED'
    case 'IN_PROGRESS':
      return 'PREPARING'
    case 'WAITING':
      return 'DEFERRED'
    case 'DONE':
      return 'COMPLETED'
    case 'CANCELLED':
      return 'DISMISSED'
    default:
      return 'DISCOVERED'
  }
}

// ── Planning ─────────────────────────────────────────────────────────────────

export interface RecoveryExecutionContext {
  now?: Date | string
  /** Org-approved capability families. Defaults to the deployment's set. */
  approvedCapabilityFamilies?: readonly CapabilityFamily[]
  companyByLeadId?: Record<string, string | null>
}

/** Minimal shape needed from an approved product profile. */
export interface ApprovedCapabilitySource {
  verifiedCapabilities?: string[] | null
  name?: string | null
  description?: string | null
}

/**
 * The org's approved delivery capabilities as taxonomy families. Falls back to
 * the deployment default when no published product carries structured
 * capabilities yet — never invents a family the org has not approved.
 */
export function approvedCapabilityFamilies(
  products: readonly ApprovedCapabilitySource[],
): CapabilityFamily[] {
  const families = new Set<CapabilityFamily>()
  for (const product of products) {
    const context = `${product.name ?? ''} ${product.description ?? ''}`
    for (const match of mapToCapabilities(product.verifiedCapabilities ?? [], context)) {
      families.add(match.family)
    }
  }
  return families.size > 0 ? [...families].sort() : [...DEFAULT_ORG_CAPABILITY_FAMILIES]
}

/** Read the org's published products and reduce them to approved families. */
export async function resolveApprovedCapabilityFamilies(
  client: DbClient,
  orgId: string,
): Promise<CapabilityFamily[]> {
  try {
    const { listPublishedProducts } = await import('@/lib/knowledge/service')
    return approvedCapabilityFamilies(await listPublishedProducts(client, orgId))
  } catch {
    return [...DEFAULT_ORG_CAPABILITY_FAMILIES]
  }
}

export interface RecoveryExecutionPlan {
  phase: 'EXECUTION'
  dedupeKey: string
  leadId: string
  company: string | null
  assignedOwnerRepId: string | null
  objective: string
  nextAction: string
  action: RecoveryRecommendedAction
  signal: RecoverySignal | null
  evidence: RecoveryEvidence | null
  relevance: RecoveryRelevance
  urgency: RecoveryUrgency
  priority: UnifiedTaskPriority
  dueAt: string
  capabilities: string[]
  preparation: string[]
  requiresHumanReview: boolean
  taskKind: AssignedTaskKind
  title: string
  description: string
}

const ACTION_LABEL: Record<RecoveryRecommendedAction, string> = {
  COORDINATE_MEETING: 'Coordinate the meeting',
  REPLY_COMMERCIAL: 'Reply commercially',
  PREPARE_ASSESSMENT: 'Prepare an assessment',
  SEND_PROPOSAL: 'Send the proposal',
  SEND_PRICING: 'Send pricing',
  REPLY_TECHNICAL: 'Reply on the technical requirement',
  MAKE_INTRO: 'Make the introduction',
  EXPLORE_PARTNERSHIP: 'Explore the partnership',
  REPLY_ON_PREFERRED_CHANNEL: 'Reply on the preferred channel',
  REPLY: 'Reply to the client',
  COMPLETE_PROMISED_ACTION: 'Complete the promised action',
  FOLLOW_UP_OVERDUE: 'Follow up on the lapsed commitment',
  REVIEW_ONLY: 'Review only',
}

const ACTION_OBJECTIVE: Record<RecoveryRecommendedAction, string> = {
  COORDINATE_MEETING: 'Confirm a meeting time that works for the client.',
  REPLY_COMMERCIAL: 'Move the commercial conversation to a concrete next step.',
  PREPARE_ASSESSMENT: 'Prepare an evidence-backed assessment of the stated problem.',
  SEND_PROPOSAL: 'Send a proposal grounded only in approved evidence.',
  SEND_PRICING: 'Answer the pricing question with approved ranges.',
  REPLY_TECHNICAL: 'Clarify the technical requirement before scoping.',
  MAKE_INTRO: 'Make the introduction the client asked for.',
  EXPLORE_PARTNERSHIP: 'Establish whether the partnership is a real fit.',
  REPLY_ON_PREFERRED_CHANNEL: 'Reach the client on the channel they asked for.',
  REPLY: 'Answer the question the client is waiting on.',
  COMPLETE_PROMISED_ACTION: 'Do the action that was promised to the client.',
  FOLLOW_UP_OVERDUE: 'Revive the commitment the client left unanswered.',
  REVIEW_ONLY: 'Review the signal without reopening outreach.',
}

const TASK_KIND: Record<RecoveryRecommendedAction, AssignedTaskKind> = {
  COORDINATE_MEETING: 'CALL',
  REPLY_COMMERCIAL: 'FOLLOW_UP',
  PREPARE_ASSESSMENT: 'RESEARCH',
  SEND_PROPOSAL: 'PREPARE_PROPOSAL',
  SEND_PRICING: 'PREPARE_PROPOSAL',
  REPLY_TECHNICAL: 'FOLLOW_UP',
  MAKE_INTRO: 'REVIEW',
  EXPLORE_PARTNERSHIP: 'REVIEW',
  REPLY_ON_PREFERRED_CHANNEL: 'FOLLOW_UP',
  REPLY: 'FOLLOW_UP',
  COMPLETE_PROMISED_ACTION: 'FOLLOW_UP',
  FOLLOW_UP_OVERDUE: 'FOLLOW_UP',
  REVIEW_ONLY: 'REVIEW',
}

const URGENCY_DUE_MS: Record<RecoveryUrgency, number> = {
  URGENT: 4 * 60 * 60 * 1000,
  HIGH: 24 * 60 * 60 * 1000,
  NORMAL: 3 * 24 * 60 * 60 * 1000,
  LOW: 7 * 24 * 60 * 60 * 1000,
}

const URGENCY_PRIORITY: Record<RecoveryUrgency, UnifiedTaskPriority> = {
  URGENT: 'CRITICAL',
  HIGH: 'HIGH',
  NORMAL: 'NORMAL',
  LOW: 'LOW',
}

/** Capabilities implied by the signal itself; the quote adds detail. */
const SIGNAL_FAMILIES: Partial<Record<RecoverySignal, CapabilityFamily[]>> = {
  BUYING_INTEREST: ['fullstack_product'],
  BUDGET_DISCUSSION: ['fullstack_product'],
  PROPOSAL_REQUEST: ['fullstack_product'],
  PARTNERSHIP_INTEREST: ['fullstack_product'],
}

function preparationFor(opportunity: RecoveryOpportunity): string[] {
  const evidence = opportunity.evidence?.quote
    ? `Open the evidence: “${opportunity.evidence.quote}”`
    : 'Open the original inbound message.'
  const channel = opportunity.channel ? ` Use the ${opportunity.channel} channel the client asked for.` : ''
  switch (opportunity.recommendedAction) {
    case 'COORDINATE_MEETING':
      return [evidence, 'Confirm the proposed time in the client’s timezone.', 'Bring a one-line agenda.']
    case 'PREPARE_ASSESSMENT':
      return [evidence, 'Draft an evidence-backed assessment using approved claims only.']
    case 'SEND_PROPOSAL':
      return [evidence, 'Reuse the approved proposal draft and attach only approved proof.']
    case 'SEND_PRICING':
      return [evidence, 'Use the approved pricing ranges; never invent a discount.']
    case 'REPLY_ON_PREFERRED_CHANNEL':
      return [`${evidence}${channel}`, 'Verify the recipient identity before sending.']
    case 'MAKE_INTRO':
      return [evidence, 'Confirm both parties want the introduction.']
    case 'FOLLOW_UP_OVERDUE':
      return [evidence, 'Reference the original commitment in one sentence.']
    default:
      return [evidence, channel.trim() ? channel.trim() : 'Keep the reply specific to the client’s words.']
  }
}

function capabilitiesFor(
  opportunity: RecoveryOpportunity,
  approved: ReadonlySet<CapabilityFamily>,
): string[] {
  const fromText = mapToCapabilities([], opportunity.evidence?.quote ?? '').map((match) => match.family)
  const families = new Set<CapabilityFamily>([
    ...(opportunity.signal ? SIGNAL_FAMILIES[opportunity.signal] ?? [] : []),
    ...fromText,
  ])
  return [...families]
    .filter((family) => approved.has(family))
    .sort()
    .map((family) => CAPABILITY_FAMILY_LABEL[family])
}

/** Stable identity of one opportunity. Same signal + action on the same lead
 * always produces the same key, so a repeated run finds the first task. */
export function recoveryDedupeKey(opportunity: RecoveryOpportunity): string {
  return `recovery:${opportunity.leadId}:${opportunity.signal ?? 'REVIEW'}:${opportunity.recommendedAction}`
}

export function isActionableOpportunity(opportunity: RecoveryOpportunity): boolean {
  return opportunity.review === null
}

/** Extract the stable key from a task description written by this module. */
export function parseRecoveryDedupeKey(text: string | null | undefined): string | null {
  if (!text) return null
  const match = /recovery-key:(recovery:[^\s]+)/.exec(text)
  return match?.[1] ?? null
}

/**
 * Build the execution plan for one actionable discovery row. Review entries
 * are not execution work and return null.
 */
export function planRecoveryExecution(
  opportunity: RecoveryOpportunity,
  context: RecoveryExecutionContext = {},
): RecoveryExecutionPlan | null {
  if (!isActionableOpportunity(opportunity)) return null

  const nowMs = context.now != null ? new Date(context.now).getTime() : Date.now()
  const company = context.companyByLeadId?.[opportunity.leadId] ?? null
  const approved = new Set(context.approvedCapabilityFamilies ?? DEFAULT_ORG_CAPABILITY_FAMILIES)
  const label = ACTION_LABEL[opportunity.recommendedAction]
  const dedupeKey = recoveryDedupeKey(opportunity)
  const preparation = preparationFor(opportunity)

  const description = [
    ACTION_OBJECTIVE[opportunity.recommendedAction],
    `Signal: ${opportunity.signal ?? 'n/a'} · Relevance: ${opportunity.currentRelevance} · Urgency: ${opportunity.urgency}`,
    opportunity.evidence?.quote ? `Evidence: ${opportunity.evidence.quote}` : null,
    opportunity.channel ? `Channel: ${opportunity.channel}` : null,
    `Owner: ${opportunity.assignedBd ?? 'unassigned'}`,
    preparation.length ? `Preparation:\n- ${preparation.join('\n- ')}` : null,
    `recovery-key:${dedupeKey}`,
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n')

  return {
    phase: 'EXECUTION',
    dedupeKey,
    leadId: opportunity.leadId,
    company,
    assignedOwnerRepId: opportunity.assignedBd,
    objective: ACTION_OBJECTIVE[opportunity.recommendedAction],
    nextAction: label,
    action: opportunity.recommendedAction,
    signal: opportunity.signal,
    evidence: opportunity.evidence,
    relevance: opportunity.currentRelevance,
    urgency: opportunity.urgency,
    priority: URGENCY_PRIORITY[opportunity.urgency],
    dueAt: new Date(nowMs + URGENCY_DUE_MS[opportunity.urgency]).toISOString(),
    capabilities: capabilitiesFor(opportunity, approved),
    preparation,
    requiresHumanReview: opportunity.communicationPermission !== 'permitted',
    taskKind: TASK_KIND[opportunity.recommendedAction],
    title: `Recovery: ${label}${company ? ` — ${company}` : ''}`,
    description,
  }
}

export function selectNewRecoveryPlans(
  queue: readonly RecoveryOpportunity[],
  existing: Iterable<{ dedupeKey: string }>,
  context: RecoveryExecutionContext = {},
): RecoveryExecutionPlan[] {
  const existingKeys = new Set<string>()
  for (const row of existing) existingKeys.add(row.dedupeKey)

  const seen = new Set<string>()
  const plans: RecoveryExecutionPlan[] = []
  for (const opportunity of queue) {
    const plan = planRecoveryExecution(opportunity, context)
    if (!plan) continue
    if (existingKeys.has(plan.dedupeKey) || seen.has(plan.dedupeKey)) continue
    seen.add(plan.dedupeKey)
    plans.push(plan)
  }
  return plans
}

/**
 * Remove opportunities whose execution is resolved, deferred or dismissed.
 * Reviews are informational and stay; an untouched action stays until a human
 * resolves, defers or dismisses it.
 */
export function partitionRecoveryQueue(
  queue: readonly RecoveryOpportunity[],
  statesByKey: ReadonlyMap<string, ExecutionState>,
): { opportunities: RecoveryOpportunity[]; removed: RecoveryOpportunity[] } {
  const opportunities: RecoveryOpportunity[] = []
  const removed: RecoveryOpportunity[] = []
  for (const opportunity of queue) {
    if (opportunity.review) {
      opportunities.push(opportunity)
      continue
    }
    const state = statesByKey.get(recoveryDedupeKey(opportunity))
    if (state && QUEUE_EXCLUDED_STATES.has(state)) {
      removed.push(opportunity)
      continue
    }
    opportunities.push(opportunity)
  }
  return { opportunities, removed }
}

// ── Persistence (reuses assigned_tasks) ──────────────────────────────────────

export interface RecoveryTaskSnapshot {
  id: string
  dedupeKey: string
  status: UnifiedTaskStatus
}

/**
 * Port so the sync logic is testable without a database. The Supabase adapter
 * below is the only production implementation; there is no second task store.
 */
export interface RecoveryExecutionStore {
  listRecoveryTasks(orgId: string): Promise<RecoveryTaskSnapshot[]>
  createRecoveryTask(input: {
    orgId: string
    plan: RecoveryExecutionPlan
    actorRepId: string | null
  }): Promise<{ id: string }>
}

export interface RecoverySyncReport {
  created: number
  existing: number
  skippedUnowned: number
  failed: number
  errors: string[]
  tasks: Array<{ id: string; dedupeKey: string }>
  plans: RecoveryExecutionPlan[]
}

/**
 * Create exactly the tasks the queue still needs. Idempotent by key: a second
 * run over the same queue sees every key already present and writes nothing.
 * A failure on one opportunity is reported, never allowed to abort the rest.
 */
export async function syncRecoveryExecutions(
  store: RecoveryExecutionStore,
  queue: readonly RecoveryOpportunity[],
  options: {
    orgId: string
    now?: Date | string
    approvedCapabilityFamilies?: readonly CapabilityFamily[]
    companyByLeadId?: Record<string, string | null>
    actorRepId?: string | null
  },
): Promise<RecoverySyncReport> {
  const existing = await store.listRecoveryTasks(options.orgId)
  const plans = selectNewRecoveryPlans(queue, existing, {
    now: options.now,
    approvedCapabilityFamilies: options.approvedCapabilityFamilies,
    companyByLeadId: options.companyByLeadId,
  })

  const report: RecoverySyncReport = {
    created: 0,
    existing: existing.length,
    skippedUnowned: 0,
    failed: 0,
    errors: [],
    tasks: [],
    plans,
  }

  for (const plan of plans) {
    const actorRepId = options.actorRepId ?? plan.assignedOwnerRepId
    if (!actorRepId) {
      report.skippedUnowned += 1
      continue
    }
    try {
      const created = await store.createRecoveryTask({ orgId: options.orgId, plan, actorRepId })
      report.created += 1
      report.tasks.push({ id: created.id, dedupeKey: plan.dedupeKey })
    } catch (error) {
      report.failed += 1
      report.errors.push(`${plan.dedupeKey}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return report
}

function isMissingRelation(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  return error.code === '42P01' || /relation .* does not exist/i.test(error.message ?? '')
}

/** Read every task this module wrote, including closed ones (a dismissed key
 * must stay dismissed, so terminal rows participate in dedupe too). */
export async function listRecoveryExecutionTasks(
  client: DbClient,
  orgId: string,
): Promise<RecoveryTaskSnapshot[]> {
  const { data, error } = await client
    .from('assigned_tasks')
    .select('id, description, status')
    .eq('organization_id', orgId)
    .like('description', '%recovery-key:%')
    .limit(5000)
  if (error) {
    if (isMissingRelation(error)) return []
    throw error
  }
  const rows = (data ?? []) as Array<{ id: string; description: string | null; status: UnifiedTaskStatus }>
  const out: RecoveryTaskSnapshot[] = []
  for (const row of rows) {
    const dedupeKey = parseRecoveryDedupeKey(row.description)
    if (dedupeKey) out.push({ id: row.id, dedupeKey, status: row.status })
  }
  return out
}

function selfAuth(orgId: string, repId: string) {
  // A rep creating their own task is the canonical self-assignment path; the
  // synthetic context only supplies the fields createAssignedTask reads.
  return {
    repId,
    orgId,
    orgName: '',
    organizationRole: 'MEMBER' as const,
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set<string>(),
    isOwner: false,
    isAdmin: false,
    isManager: false,
    isMember: true,
  }
}

/** Supabase adapter: assigned_tasks is the one execution record. */
export function supabaseRecoveryExecutionStore(client: DbClient): RecoveryExecutionStore {
  return {
    listRecoveryTasks: (orgId) => listRecoveryExecutionTasks(client, orgId),
    async createRecoveryTask({ orgId, plan, actorRepId }) {
      if (!actorRepId) throw new Error(`${plan.dedupeKey}: no owner rep to assign`)
      const row = await createAssignedTask(client, selfAuth(orgId, actorRepId), {
        assigneeRepId: actorRepId,
        kind: plan.taskKind,
        title: plan.title,
        description: plan.description,
        priority: plan.priority,
        dueAt: plan.dueAt,
        leadId: plan.leadId,
      })
      return { id: row.id }
    },
  }
}

// ── Scheduler entry point ────────────────────────────────────────────────────

async function chunked<T>(items: T[], size: number): Promise<T[][]> {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size))
  return chunks
}

/**
 * Load the recovery queue directly from stored leads and messages. Used by the
 * scheduler (no signed-in rep) and reusable by read routes.
 */
export async function loadRecoveryQueue(
  client: DbClient,
  orgId: string,
  options: { now?: string | Date } = {},
): Promise<RecoveryOpportunity[]> {
  const now = options.now != null ? new Date(options.now).toISOString() : undefined

  const [leadsRes, suppressedRes] = await Promise.all([
    client
      .from('leads')
      .select('id, owner_rep_id, status, company, contact_name, direction, archived')
      .eq('organization_id', orgId)
      .eq('archived', false)
      .limit(5000),
    client
      .from('email_suppressions')
      .select('lead_id')
      .eq('organization_id', orgId)
      .eq('active', true)
      .not('lead_id', 'is', null)
      .limit(5000),
  ])
  if (leadsRes.error) throw leadsRes.error
  const suppressedError = suppressedRes.error
  if (suppressedError && !isMissingRelation(suppressedError)) throw suppressedError

  const leads = ((leadsRes.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    ownerRepId: (row.owner_rep_id as string | null) ?? null,
    status: String(row.status ?? ''),
    company: (row.company as string | null) ?? '',
    contactName: (row.contact_name as string | null) ?? null,
    direction: (row.direction as 'inbound' | 'outbound' | null) ?? null,
    archived: Boolean(row.archived),
  })) as RecoveryLead[]

  const suppressedLeadIds = new Set<string>(
    ((suppressedRes.data ?? []) as Array<{ lead_id: string | null }>)
      .map((row) => row.lead_id)
      .filter((id): id is string => Boolean(id)),
  )

  const messages: RecoveryMessage[] = []
  for (const chunk of await chunked(leads.map((lead) => lead.id), 200)) {
    const { data, error } = await client
      .from('messages')
      .select('id, lead_id, direction, sent_text, sent_at, created_at')
      .eq('organization_id', orgId)
      .in('lead_id', chunk)
      .not('sent_at', 'is', null)
      .order('sent_at', { ascending: true })
      .limit(5000)
    if (error) throw error
    for (const row of ((data ?? []) as Array<Record<string, unknown>>)) {
      messages.push({
        id: String(row.id),
        leadId: String(row.lead_id),
        direction: (row.direction as 'inbound' | 'outbound' | null) ?? null,
        sentText: (row.sent_text as string | null) ?? null,
        sentAt: (row.sent_at as string | null) ?? null,
        createdAt: (row.created_at as string | null) ?? null,
      })
    }
  }

  const input: RecoveryInput = { leads, messages, suppressedLeadIds }
  if (now) input.now = now
  return buildRecoveryQueue(input)
}

/**
 * One scheduler tick: rebuild the queue from stored signals and create any
 * missing execution tasks. Safe to run repeatedly — the second run is a no-op.
 */
export async function executeRecoverySync(
  client: DbClient,
  orgId: string,
  options: { now?: Date; actorRepId?: string | null } = {},
): Promise<RecoverySyncReport> {
  const queue = await loadRecoveryQueue(client, orgId, { now: options.now })
  const store = supabaseRecoveryExecutionStore(client)
  return syncRecoveryExecutions(store, queue, {
    orgId,
    now: options.now,
    actorRepId: options.actorRepId,
    approvedCapabilityFamilies: await resolveApprovedCapabilityFamilies(client, orgId),
  })
}
