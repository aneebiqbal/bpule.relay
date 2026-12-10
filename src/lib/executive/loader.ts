/**
 * Executive brief data loader.
 *
 * Reads existing tables only, org-scoped, through the canonical DbClient.
 * Every read is isolated: one failed table marks its metric `unavailable` and
 * contributes no rows, so a partial database never takes the brief down.
 *
 * Aggregate-first where the schema allows it (scoring-feedback count). The
 * row reads are bounded; the brief is a daily surface, not an export.
 */
import type { DbClient } from '@/lib/db/types'
import {
  buildExecutiveBrief,
  EXECUTIVE_METRICS,
  type ExecutiveBrief,
  type ExecutiveBriefInput,
  type ExecutiveCommercialRow,
  type ExecutiveConversationRow,
  type ExecutiveDossierRow,
  type ExecutiveLeadRow,
  type ExecutiveMetric,
  type ExecutiveResearchRunRow,
  type ExecutiveTaskRow,
  type ExecutiveTrainingRow,
  type ExecutiveUpworkApplicationRow,
  type ExecutiveUpworkJobRow,
  type MetricHealth,
} from './brief'
import type { UnifiedTaskKind, UnifiedTaskStatus } from '@/lib/tasks/types'
import { loadFunnelEvidence } from '@/lib/sales/funnel'
import { MEETING_EVENT, WIN_EVENT } from '@/lib/sales/meetings'
import type {
  ExecutiveAccountabilityRow,
  ExecutiveActionRow,
  ExecutiveAiTraceRow,
  ExecutiveCoachingTaskRow,
  ExecutiveDraftRow,
  ExecutiveFeedbackRow,
  ExecutiveOutcomeRow,
} from './effectiveness'

const DAY_MS = 86_400_000

/** shortcut: bounded row reads (5000 leads/states, 2000 jobs/apps), raise when an org outgrows them. */
const LIMITS = {
  leads: 5000,
  conversations: 5000,
  upworkJobs: 2000,
  upworkApplications: 2000,
  tasks: 500,
  reps: 200,
  training: 5000,
  researchRuns: 500,
  dossiers: 500,
  outcomes: 2000,
  accountability: 1000,
  messages: 2000,
  aiTraces: 2000,
  feedback: 2000,
  coachingTasks: 500,
} as const

const OPEN_TASK_STATUSES: readonly UnifiedTaskStatus[] = ['OPEN', 'IN_PROGRESS', 'WAITING']

const TASK_KINDS: readonly UnifiedTaskKind[] = [
  'REPLY',
  'FOLLOW_UP',
  'RESEARCH',
  'CONNECT',
  'SEND_MESSAGE',
  'PROPOSAL',
  'MEETING',
  'REVIEW',
  'ADMIN',
  'CUSTOM',
]

function taskKind(value: unknown): UnifiedTaskKind {
  return TASK_KINDS.includes(value as UnifiedTaskKind) ? (value as UnifiedTaskKind) : 'CUSTOM'
}

function taskStatus(value: unknown): UnifiedTaskStatus {
  return value === 'OPEN' || value === 'IN_PROGRESS' || value === 'WAITING' ? value : 'OPEN'
}

/** Postgres numeric arrives as a string; keep two decimals and null for blank. */
function numeric(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null
}

type Query = PromiseLike<{ data?: unknown; error?: unknown }>

async function readRows<T>(
  metric: ExecutiveMetric,
  health: Partial<Record<ExecutiveMetric, MetricHealth>>,
  query: Query,
): Promise<T[]> {
  try {
    const { data, error } = await query
    if (error) throw error
    return (data ?? []) as T[]
  } catch (err) {
    health[metric] = 'unavailable'
    console.error(`[executive-brief] ${metric} read failed`, err instanceof Error ? err.message : err)
    return []
  }
}

async function readCount(
  metric: ExecutiveMetric,
  health: Partial<Record<ExecutiveMetric, MetricHealth>>,
  query: Query,
): Promise<number | null> {
  try {
    const { count, error } = (await query) as { count?: number | null; error?: unknown }
    if (error) throw error
    return count ?? 0
  } catch (err) {
    health[metric] = 'unavailable'
    console.error(`[executive-brief] ${metric} count failed`, err instanceof Error ? err.message : err)
    return null
  }
}

/** Window `[now - days, now)` in ISO instants, shared by every read below. */
export function executiveWindow(windowDays: number, now: number = Date.now()): { start: string; end: string; days: number } {
  const days = Math.max(1, Math.min(365, Math.floor(windowDays) || 30))
  return { start: new Date(now - days * DAY_MS).toISOString(), end: new Date(now).toISOString(), days }
}

/**
 * Load every brief input from stored records. Never throws for a partial
 * failure; the returned `health` map tells the UI which metrics are missing.
 */
export async function loadExecutiveBriefData(
  client: DbClient,
  orgId: string,
  windowDays: number,
  now: number = Date.now(),
): Promise<ExecutiveBriefInput> {
  const health: Partial<Record<ExecutiveMetric, MetricHealth>> = {}
  const { start, days } = executiveWindow(windowDays, now)

  const [leadRows, conversationRows, upworkJobRows, upworkApplicationRows, taskRows, repRows, trainingRows, scoringFeedbackCount, researchRunRows, dossierRows, brainFeedbackCount, commercialRows, outcomeRows, actionEventRows, accountabilityRows, messageRows, aiTraceRows, feedbackRows, coachingTaskRows, funnelEvidence] =
    await Promise.all([
      readRows<Record<string, unknown>>(
        'leads',
        health,
        client
          .from('leads')
          .select('id, company, contact_title, source, owner_rep_id, canonical_score, archived, is_test, created_at')
          .eq('organization_id', orgId)
          .eq('is_test', false)
          .order('created_at', { ascending: false })
          .limit(LIMITS.leads),
      ),
      readRows<Record<string, unknown>>(
        'conversations',
        health,
        client
          .from('conversation_states')
          .select('lead_id, last_sent_at, last_reply_at, won_at, lost_at')
          .eq('organization_id', orgId)
          .limit(LIMITS.conversations),
      ),
      readRows<Record<string, unknown>>(
        'upworkJobs',
        health,
        client
          .from('upwork_jobs')
          .select('id, title, client_name, owner_rep_id, canonical_score, verdict, status, budget_min, budget_max, urgency_signal, created_at')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(LIMITS.upworkJobs),
      ),
      readRows<Record<string, unknown>>(
        'upworkApplications',
        health,
        client
          .from('upwork_applications')
          .select('id, job_id, rep_id, submitted_at, connects_spent, boost_connects, interview_at, won_at, lost_at')
          .eq('organization_id', orgId)
          .gte('submitted_at', start)
          .order('submitted_at', { ascending: false })
          .limit(LIMITS.upworkApplications),
      ),
      readRows<Record<string, unknown>>(
        'tasks',
        health,
        client
          .from('assigned_tasks')
          .select('id, assignee_rep_id, kind, title, status, priority, due_at, created_at, waiting_on, transfer_requested_to')
          .eq('organization_id', orgId)
          .in('status', OPEN_TASK_STATUSES)
          .order('due_at', { ascending: true, nullsFirst: false })
          .limit(LIMITS.tasks),
      ),
      readRows<Record<string, unknown>>(
        'reps',
        health,
        client.from('reps').select('id, name').eq('organization_id', orgId).limit(LIMITS.reps),
      ),
      readRows<Record<string, unknown>>(
        'training',
        health,
        client
          .from('training_progress')
          .select('rep_id, exercise_id, status')
          .eq('organization_id', orgId)
          .limit(LIMITS.training),
      ),
      readCount(
        'scoringFeedback',
        health,
        client
          .from('scoring_feedback')
          .select('id', { head: true, count: 'exact' })
          .eq('organization_id', orgId)
          .gte('created_at', start),
      ),
      readRows<Record<string, unknown>>(
        'researchRuns',
        health,
        client
          .from('content_research_runs')
          .select('id, status, created_at')
          .eq('organization_id', orgId)
          .gte('created_at', start)
          .limit(LIMITS.researchRuns),
      ),
      readRows<Record<string, unknown>>(
        'dossiers',
        health,
        client
          .from('opportunity_dossiers')
          .select('id, company_name, title, urgency, status, potential_value_basis, converted_lead_id')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(LIMITS.dossiers),
      ),
      readCount(
        'brainFeedback',
        health,
        client
          .from('recommendation_feedback')
          .select('id', { head: true, count: 'exact' })
          .eq('organization_id', orgId)
          .gte('created_at', start),
      ),
      readRows<Record<string, unknown>>(
        'commercial',
        health,
        client
          .from('client_contracts')
          .select('id, lead_id, owner_rep_id, acquisition_source, status, budget_earned, budget_currency, invoiced_amount, invoiced_currency, collected_amount, collected_currency')
          .eq('organization_id', orgId)
          .order('recorded_at', { ascending: false, nullsFirst: false })
          .limit(LIMITS.outcomes),
      ),
      readRows<Record<string, unknown>>(
        'effectiveness',
        health,
        client
          .from('outcomes')
          .select('lead_id, stage, occurred_at')
          .eq('organization_id', orgId)
          .gte('occurred_at', start)
          .order('occurred_at', { ascending: false })
          .limit(LIMITS.outcomes),
      ),
      readRows<Record<string, unknown>>(
        'effectiveness',
        health,
        client
          .from('action_events')
          .select('lead_id, action_type, execution_status, occurred_at')
          .eq('organization_id', orgId)
          .gte('occurred_at', start)
          .in('action_type', [MEETING_EVENT, WIN_EVENT, 'OPPORTUNITY_CREATED'])
          .order('occurred_at', { ascending: false })
          .limit(LIMITS.outcomes),
      ),
      readRows<Record<string, unknown>>(
        'commitments',
        health,
        client
          .from('daily_accountability')
          .select('rep_id, activity_type, target_date, target_count, completed_count, status')
          .eq('organization_id', orgId)
          .lte('target_date', new Date(now).toISOString().slice(0, 10))
          .order('target_date', { ascending: false })
          .limit(LIMITS.accountability),
      ),
      readRows<Record<string, unknown>>(
        'communication',
        health,
        client
          .from('messages')
          .select('id, lead_id, direction, send_disposition, sent_at, draft_text, sent_text, created_at')
          .eq('organization_id', orgId)
          .gte('created_at', start)
          .order('created_at', { ascending: false })
          .limit(LIMITS.messages),
      ),
      readRows<Record<string, unknown>>(
        'aiCost',
        health,
        client
          .from('ai_traces')
          .select('estimated_cost_usd, created_at')
          .eq('organization_id', orgId)
          .gte('created_at', start)
          .order('created_at', { ascending: false })
          .limit(LIMITS.aiTraces),
      ),
      readRows<Record<string, unknown>>(
        'communication',
        health,
        client
          .from('message_feedback')
          .select('signal_type, reason, rep_id, created_at')
          .eq('organization_id', orgId)
          .gte('created_at', start)
          .order('created_at', { ascending: false })
          .limit(LIMITS.feedback),
      ),
      readRows<Record<string, unknown>>(
        'communication',
        health,
        client
          .from('assigned_tasks')
          .select('kind, status')
          .eq('organization_id', orgId)
          .eq('kind', 'REVIEW')
          .limit(LIMITS.coachingTasks),
      ),
      // Canonical funnel authorities (all-time). One failed table marks the
      // whole effectiveness progression block unavailable; it never takes the
      // brief down.
      loadFunnelEvidence(client, orgId).catch((err) => {
        health.effectiveness = 'unavailable'
        console.error('[executive-brief] funnel evidence read failed', err instanceof Error ? err.message : err)
        return null
      }),
    ])

  const leads: ExecutiveLeadRow[] = leadRows.map((row) => ({
    id: row.id as string,
    company: (row.company as string | null) ?? null,
    contactTitle: (row.contact_title as string | null) ?? null,
    source: (row.source as string | null) ?? null,
    ownerRepId: (row.owner_rep_id as string | null) ?? null,
    canonicalScore: (row.canonical_score as number | null) ?? null,
    archived: Boolean(row.archived),
    isTest: Boolean(row.isTest ?? row.is_test),
    createdAt: (row.created_at as string | null) ?? null,
  }))

  const conversations: ExecutiveConversationRow[] = conversationRows.map((row) => ({
    leadId: row.lead_id as string,
    lastSentAt: (row.last_sent_at as string | null) ?? null,
    lastReplyAt: (row.last_reply_at as string | null) ?? null,
    wonAt: (row.won_at as string | null) ?? null,
    lostAt: (row.lost_at as string | null) ?? null,
  }))

  const upworkJobs: ExecutiveUpworkJobRow[] = upworkJobRows.map((row) => ({
    id: row.id as string,
    title: row.title as string,
    clientName: (row.client_name as string | null) ?? null,
    ownerRepId: (row.owner_rep_id as string | null) ?? null,
    canonicalScore: (row.canonical_score as number | null) ?? null,
    verdict: (row.verdict as string | null) ?? null,
    status: (row.status as string | null) ?? null,
    budgetMin: (row.budget_min as number | null) ?? null,
    budgetMax: (row.budget_max as number | null) ?? null,
    urgencySignal: (row.urgency_signal as string | null) ?? null,
    createdAt: (row.created_at as string | null) ?? null,
  }))

  const upworkApplications: ExecutiveUpworkApplicationRow[] = upworkApplicationRows.map((row) => ({
    id: row.id as string,
    jobId: row.job_id as string,
    repId: (row.rep_id as string | null) ?? null,
    submittedAt: (row.submitted_at as string | null) ?? null,
    connectsSpent: (row.connects_spent as number | null) ?? null,
    boostConnects: (row.boost_connects as number | null) ?? null,
    interviewAt: (row.interview_at as string | null) ?? null,
    wonAt: (row.won_at as string | null) ?? null,
    lostAt: (row.lost_at as string | null) ?? null,
  }))

  const tasks: ExecutiveTaskRow[] = taskRows.map((row) => ({
    id: row.id as string,
    assigneeRepId: row.assignee_rep_id as string,
    kind: taskKind(row.kind),
    title: (row.title as string | null) ?? null,
    status: taskStatus(row.status),
    priority: (row.priority as string | null) ?? null,
    dueAt: (row.due_at as string | null) ?? null,
    createdAt: (row.created_at as string | null) ?? null,
    waitingOn: (row.waiting_on as ExecutiveTaskRow['waitingOn']) ?? null,
    transferRequestedTo: (row.transfer_requested_to as string | null) ?? null,
  }))

  const training: ExecutiveTrainingRow[] = trainingRows.map((row) => ({
    repId: row.rep_id as string,
    exerciseId: row.exercise_id as string,
    status: row.status as ExecutiveTrainingRow['status'],
  }))

  const researchRuns: ExecutiveResearchRunRow[] | null = health.researchRuns === 'unavailable' ? null : researchRunRows.map((row) => ({
    id: row.id as string,
    status: row.status as string,
    createdAt: (row.created_at as string | null) ?? null,
  }))

  const dossiers = (health.dossiers === 'unavailable' ? [] : dossierRows).map((row) => ({
    id: row.id as string,
    company: (row.company_name as string | null) ?? null,
    title: (row.title as string | null) ?? null,
    urgency: row.urgency as ExecutiveDossierRow['urgency'],
    status: row.status as ExecutiveDossierRow['status'],
    valueBasis: (row.potential_value_basis as ExecutiveDossierRow['valueBasis']) ?? 'UNKNOWN',
    convertedLeadId: (row.converted_lead_id as string | null) ?? null,
  }))

  const commercial: ExecutiveCommercialRow[] = (health.commercial === 'unavailable' ? [] : commercialRows)
    .filter((row) => row.lead_id != null)
    .map((row) => ({
      id: row.id as string,
      leadId: row.lead_id as string,
      ownerRepId: (row.owner_rep_id as string | null) ?? null,
      source: (row.acquisition_source as string | null) ?? null,
      status: row.status as ExecutiveCommercialRow['status'],
      contractValue: numeric(row.budget_earned),
      contractCurrency: (row.budget_currency as string | null) ?? null,
      invoicedValue: numeric(row.invoiced_amount),
      invoicedCurrency: (row.invoiced_currency as string | null) ?? null,
      collectedValue: numeric(row.collected_amount),
      collectedCurrency: (row.collected_currency as string | null) ?? null,
    }))

  const outcomes: ExecutiveOutcomeRow[] = (health.effectiveness === 'unavailable' ? [] : outcomeRows).map((row) => ({
    leadId: (row.lead_id as string | null) ?? null,
    stage: (row.stage as string | null) ?? null,
    occurredAt: (row.occurred_at as string | null) ?? null,
  }))

  const actionEvents: ExecutiveActionRow[] = (health.effectiveness === 'unavailable' ? [] : actionEventRows).map((row) => ({
    leadId: (row.lead_id as string | null) ?? null,
    actionType: (row.action_type as string | null) ?? null,
    executionStatus: (row.execution_status as string | null) ?? null,
    occurredAt: (row.occurred_at as string | null) ?? null,
  }))

  const accountability: ExecutiveAccountabilityRow[] = (health.commitments === 'unavailable' ? [] : accountabilityRows).map((row) => ({
    repId: row.rep_id as string,
    activityType: (row.activity_type as string | null) ?? null,
    targetDate: (row.target_date as string | null) ?? null,
    targetCount: (row.target_count as number | null) ?? null,
    completedCount: (row.completed_count as number | null) ?? null,
    status: (row.status as string | null) ?? null,
  }))

  const drafts: ExecutiveDraftRow[] = (health.communication === 'unavailable' ? [] : messageRows).map((row) => ({
    id: row.id as string,
    direction: (row.direction as string | null) ?? null,
    sendDisposition: (row.send_disposition as string | null) ?? null,
    sentAt: (row.sent_at as string | null) ?? null,
  }))

  const aiTraces: ExecutiveAiTraceRow[] = (health.aiCost === 'unavailable' ? [] : aiTraceRows).map((row) => ({
    estimatedCostUsd: numeric(row.estimated_cost_usd),
  }))

  const feedback: ExecutiveFeedbackRow[] = (health.communication === 'unavailable' ? [] : feedbackRows).map((row) => ({
    signalType: (row.signal_type as string | null) ?? null,
    reason: (row.reason as string | null) ?? null,
  }))

  const coachingTasks: ExecutiveCoachingTaskRow[] = (health.communication === 'unavailable' ? [] : coachingTaskRows).map((row) => ({
    kind: (row.kind as string | null) ?? null,
    status: (row.status as string | null) ?? null,
  }))

  return {
    windowDays: days,
    leads,
    conversations,
    upworkJobs,
    upworkApplications,
    tasks,
    reps: repRows.map((row) => ({ id: row.id as string, name: (row.name as string) || 'Unknown' })),
    trainingRows: training,
    researchRuns,
    scoringFeedbackCount: scoringFeedbackCount,
    dossiers,
    brainFeedbackCount,
    commercial,
    funnelEvidence,
    outcomes,
    actionEvents,
    accountability,
    drafts,
    aiTraces,
    feedback,
    coachingTasks,
    health,
  }
}

/** Load + build in one call for the API route. */
export async function loadExecutiveBrief(
  client: DbClient,
  orgId: string,
  windowDays: number,
  now: number = Date.now(),
): Promise<ExecutiveBrief> {
  const input = await loadExecutiveBriefData(client, orgId, windowDays, now)
  return buildExecutiveBrief(input, now)
}

/**
 * Generate and persist today's brief. Idempotent: the unique
 * (organization_id, brief_date) key makes a second run replace the cache row.
 * Revenue stays `NOT_TRACKED`; no figure is invented here or downstream.
 */
export async function generateExecutiveBrief(
  client: DbClient,
  orgId: string,
  windowDays: number = 30,
  now: number = Date.now(),
): Promise<ExecutiveBrief> {
  const brief = await loadExecutiveBrief(client, orgId, windowDays, now)
  const briefDate = brief.generatedAt.slice(0, 10)
  const { error } = await client
    .from('relay_executive_briefs')
    .upsert(
      { organization_id: orgId, brief_date: briefDate, payload: brief },
      { onConflict: 'organization_id,brief_date' },
    )
  if (error) throw new Error(error.message ?? 'Executive brief could not be persisted.')
  return brief
}

export interface ExecutiveBriefHistoryEntry {
  briefDate: string
  brief: ExecutiveBrief
}

/** Stored briefs for the last `days`, newest first. */
export async function listExecutiveBriefHistory(
  client: DbClient,
  orgId: string,
  days = 30,
): Promise<ExecutiveBriefHistoryEntry[]> {
  const span = Math.min(365, Math.max(1, Math.floor(days) || 30))
  const since = new Date(Date.now() - span * DAY_MS).toISOString().slice(0, 10)
  const { data, error } = await client
    .from('relay_executive_briefs')
    .select('brief_date,payload')
    .eq('organization_id', orgId)
    .gte('brief_date', since)
    .order('brief_date', { ascending: false })
    .limit(span)
  if (error) throw new Error(error.message ?? 'Executive brief history could not load.')
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    briefDate: String(row.brief_date),
    brief: row.payload as ExecutiveBrief,
  }))
}

export { EXECUTIVE_METRICS }
