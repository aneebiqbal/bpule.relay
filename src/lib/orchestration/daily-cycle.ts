/**
 * V10.1 — the daily growth cycle.
 *
 * One job kind (`DAILY_GROWTH_CYCLE`) runs eight idempotent steps in order and
 * checkpoints each one in the job's `result` jsonb. A failed step is recorded
 * and the cycle continues where safe; a caller that already holds a result
 * resumes from the last successful checkpoint instead of redoing finished work.
 *
 * It calls existing services only: opportunity discovery, dossier research
 * (budget-gated), the Today projection, the follow-up reviewers, the executive
 * brief, the brain digest and outcome learning. It never sends an external
 * message or submits an application.
 */
import type { DbClient } from '@/lib/db/types'
import type { OperatingPolicy } from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { currentInstant } from '@/lib/org-clock'
import { runOpportunityDiscovery } from '@/lib/opportunities/discovery-run'
import { refreshCompanies } from '@/lib/operations/accounts'
import { getDossier, listDossiers } from '@/lib/opportunities/service'
import {
  createDossierResearchStore,
  createRuntimeInfer,
  startDossierResearch,
} from '@/lib/research/orchestrator'
import { projectDailyActions } from '@/lib/daily-actions/project'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import { loadV9TodayQueue } from '@/lib/daily-actions/v9-load'
import { listAssignedTaskRows } from '@/lib/tasks/assigned-tasks'
import { toUnifiedTaskFromAssigned } from '@/lib/tasks/map-unified-task'
import type { AuthContext } from '@/lib/auth/organization'
import { generateExecutiveBrief } from '@/lib/executive/loader'
import { dailyDigest } from '@/lib/brain/service'
import { recordLeadOutcomeLearning } from '@/lib/brain/outcomes'
import {
  emitDueSoonTaskNotifications,
  emitOverdueTaskNotifications,
  evaluateFollowUps,
  refreshToday,
} from '@/lib/scheduler/run'

export const DAILY_CYCLE_STEPS = [
  'discover',
  'qualify',
  'enrich',
  'prepare_actions',
  'refresh_today',
  'followups',
  'briefs',
  'learning',
] as const

export type DailyCycleStep = (typeof DAILY_CYCLE_STEPS)[number]

export interface DailyCycleCheckpoint {
  step: DailyCycleStep
  ok: boolean
  at: string
  summary: Record<string, unknown>
  error?: string
}

export interface DailyCycleResult {
  organizationId: string
  businessDate: string
  timezone: string
  steps: DailyCycleCheckpoint[]
  /** True only when every step succeeded; failures stay visible in the steps. */
  complete: boolean
  replayed: boolean
  startedAt: string
  finishedAt: string
}

export interface DailyCycleContext {
  client: DbClient
  orgId: string
  businessDate: string
  timezone: string
  now: Date
  nowMs: number
  policy: OperatingPolicy
}

export type DailyCycleStepHandler = (ctx: DailyCycleContext) => Promise<Record<string, unknown>>

const URGENCY_RANK: Record<string, number> = {
  URGENT: 0,
  CURRENT: 1,
  WEAK: 2,
  NONE: 3,
  UNKNOWN: 4,
}

async function listReps(client: DbClient, orgId: string): Promise<Array<{ id: string; name: string }>> {
  const { data, error } = await client
    .from('reps')
    .select('id, name')
    .eq('organization_id', orgId)
    .limit(200)
  if (error) throw error
  return ((data ?? []) as Array<{ id: string; name: string }>)
}

function adminAuth(orgId: string): AuthContext {
  // The cycle is a system actor reading across the org, exactly like the
  // scheduler's own service-role reads.
  return {
    repId: 'system',
    orgId,
    orgName: '',
    organizationRole: 'ADMIN',
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set(),
    isOwner: false,
    isAdmin: true,
    isManager: false,
    isMember: false,
  } as AuthContext
}

// ── Step handlers ────────────────────────────────────────────────────────────

async function discover(ctx: DailyCycleContext): Promise<Record<string, unknown>> {
  const result = await runOpportunityDiscovery(ctx.client, ctx.orgId, { force: true, now: ctx.now })
  // Keep the canonical account projection in step with new dossiers.
  await refreshCompanies(ctx.client, ctx.orgId).catch((error) => {
    console.error('[daily-cycle] company refresh failed', error instanceof Error ? error.message : error)
  })
  return {
    ok: result.ok,
    locked: result.locked === true,
    mode: result.mode,
    sources: result.summaries.length,
    dossiersCreated: result.dossiersCreated,
    dossiersUpdated: result.dossiersUpdated,
    intents: result.intents,
  }
}

async function qualify(ctx: DailyCycleContext): Promise<Record<string, unknown>> {
  const dossiers = await listDossiers(ctx.client, ctx.orgId, { limit: 500 })
  const byStatus: Record<string, number> = {}
  const byUrgency: Record<string, number> = {}
  let qualified = 0
  for (const row of dossiers) {
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1
    byUrgency[row.urgency] = (byUrgency[row.urgency] ?? 0) + 1
    if (row.status !== 'ARCHIVED' && (row.urgency === 'URGENT' || row.urgency === 'CURRENT')) {
      qualified += 1
    }
  }
  return { total: dossiers.length, qualified, byStatus, byUrgency }
}

async function enrich(ctx: DailyCycleContext): Promise<Record<string, unknown>> {
  const dossiers = await listDossiers(ctx.client, ctx.orgId, { limit: 500 })
  const candidate = dossiers
    .filter((row) => !row.converted_lead_id && (row.status === 'OPEN' || row.status === 'QUALIFIED'))
    .sort(
      (a, b) =>
        (URGENCY_RANK[a.urgency] ?? 9) - (URGENCY_RANK[b.urgency] ?? 9)
        || b.created_at.localeCompare(a.created_at),
    )[0]
  if (!candidate) return { skipped: 'no_candidate' }

  const dossier = await getDossier(ctx.client, ctx.orgId, candidate.id)
  if (!dossier) return { skipped: 'dossier_not_found' }

  const store = createDossierResearchStore(ctx.client)
  const actor = { orgId: ctx.orgId, budgetClient: ctx.client }
  const started = await startDossierResearch(store, actor, {
    dossierId: dossier.id,
    subjectType: 'opportunity',
    query: dossier.title || dossier.company_name || dossier.domain || dossier.id,
    profession: 'dossier-research',
    dossier: {
      id: dossier.id,
      companyName: dossier.company_name,
      domain: dossier.domain,
      title: dossier.title,
      evidence: dossier.evidence.map((item) => ({
        text: item.text,
        source: item.source,
        observedAt: item.observedAt,
        ...(item.topic ? { topic: item.topic } : {}),
        ...(item.polarity ? { polarity: item.polarity } : {}),
      })),
      signals: dossier.signals.map((item) => ({
        topic: item.topic,
        ...(item.strength ? { strength: item.strength } : {}),
        ...(item.evidence ? { evidence: item.evidence } : {}),
      })),
    },
    // Budget is reserved atomically inside the orchestrator before this runs;
    // a capped org fails the run instead of spending untracked.
    infer: createRuntimeInfer(actor),
  })

  // A budget-blocked or failed run is a failed step, not a silent no-op: the
  // checkpoint says enrichment did not happen. A cancelled run is a decision.
  if (started.run.status === 'failed') {
    throw new Error(started.run.error ?? 'Dossier research failed')
  }

  return {
    runId: started.run.id,
    status: started.run.status,
    findings: started.run.findings.length,
    aiCalls: started.run.aiCalls,
    budgetCents: started.run.budgetCents,
    fromCache: started.fromCache,
    error: started.run.error,
  }
}

async function prepareActions(ctx: DailyCycleContext): Promise<Record<string, unknown>> {
  const reps = await listReps(ctx.client, ctx.orgId)
  const auth = adminAuth(ctx.orgId)
  let actionCount = 0
  let blocking = 0
  const top: Array<{ repId: string; id: string; type: string; urgency: string; subject: string }> = []

  for (const rep of reps) {
    const [queue, tasks] = await Promise.all([
      loadV9TodayQueue(ctx.client, ctx.orgId, rep.id).catch(() => null),
      listAssignedTaskRows(ctx.client, auth, { assigneeRepId: rep.id }).catch(() => []),
    ])
    const data = {
      rep: { id: rep.id, name: rep.name },
      activeWorkspace: null,
      isWorkingDay: true,
      hasAssignments: true,
      identities: [],
      targetSummary: {
        totalTarget: 0,
        totalCompleted: 0,
        totalRemaining: 0,
        overallStatus: 'on_track' as const,
        byIdentity: [],
      },
      day: {
        totalRemaining: 0,
        repliesWaiting: 0,
        waitingOnClient: 0,
        followUpsDue: 0,
        outreachRemaining: 0,
        isComplete: false,
      },
      nextAction: null,
      upNext: [],
      allActions: [],
      notifications: [],
      unifiedTasks: tasks.map((row) => toUnifiedTaskFromAssigned(row)),
      v9: queue ?? undefined,
    } as RepWorkspaceData

    const actions = projectDailyActions({ data, now: ctx.nowMs })
    actionCount += actions.length
    blocking += actions.filter((action) => action.blocking).length
    for (const action of actions.slice(0, 2)) {
      top.push({
        repId: rep.id,
        id: action.id,
        type: action.type,
        urgency: action.urgency,
        subject: action.subject,
      })
    }
  }

  return { reps: reps.length, actionCount, blocking, top: top.slice(0, 10) }
}

async function refreshTodayStep(ctx: DailyCycleContext): Promise<Record<string, unknown>> {
  const result = await refreshToday(ctx.client, ctx.policy, ctx.orgId, ctx.businessDate)
  return { ...result }
}

async function followUps(ctx: DailyCycleContext): Promise<Record<string, unknown>> {
  const overdue = await emitOverdueTaskNotifications(ctx.client, ctx.orgId, ctx.now)
  const dueSoon = await emitDueSoonTaskNotifications(ctx.client, ctx.orgId, ctx.now)
  const followups = await evaluateFollowUps(ctx.client, ctx.orgId, ctx.businessDate)
  return {
    overdueTasks: overdue.overdue,
    overdueNotified: overdue.notified,
    dueSoonTasks: dueSoon.dueSoon,
    dueSoonNotified: dueSoon.notified,
    followupsNotified: followups.sent,
  }
}

async function briefs(ctx: DailyCycleContext): Promise<Record<string, unknown>> {
  const brief = await generateExecutiveBrief(ctx.client, ctx.orgId, 30, ctx.nowMs)
  const openTasks = brief.team.reduce((sum, row) => sum + row.openTasks, 0)
  const overdueTasks = brief.team.reduce((sum, row) => sum + row.overdue, 0)
  return {
    briefDate: brief.generatedAt.slice(0, 10),
    manager: { teamMembers: brief.team.length, openTasks, overdueTasks },
    ceo: {
      qualifiedOpportunities: brief.qualifiedOpportunities.count,
      funnel: brief.funnel,
      won: brief.revenue.wonCount,
      lost: brief.revenue.lostCount,
      decisionsNeeded: brief.decisionsNeeded.length,
    },
  }
}

/**
 * Outcome learning is idempotent per (lead, outcome): a first cycle records the
 * decision and any bounded preference proposal, a replay returns the stored one.
 */
async function learnOutcomes(ctx: DailyCycleContext): Promise<{ learned: number; already: number; failed: number }> {
  const { data, error } = await ctx.client
    .from('leads')
    .select('id, owner_rep_id, status')
    .eq('organization_id', ctx.orgId)
    .in('status', ['won', 'lost'])
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw error

  let learned = 0
  let already = 0
  let failed = 0
  for (const lead of (data ?? []) as Array<{ id: string; owner_rep_id: string | null; status: string }>) {
    try {
      const result = await recordLeadOutcomeLearning(ctx.client, {
        orgId: ctx.orgId,
        repId: lead.owner_rep_id ?? 'system',
      }, {
        leadId: lead.id,
        outcome: lead.status === 'won' ? 'won' : 'lost',
        actorRepId: lead.owner_rep_id,
      })
      if (result.alreadyRecorded) already += 1
      else learned += 1
    } catch (error) {
      // One unreadable lead must not lose the rest of the cycle's learning.
      failed += 1
      console.error('[daily-cycle] outcome learning failed', error instanceof Error ? error.message : error)
    }
  }
  return { learned, already, failed }
}

async function learning(ctx: DailyCycleContext): Promise<Record<string, unknown>> {
  const digest = await dailyDigest(ctx.client, ctx.orgId)
  const outcomes = await learnOutcomes(ctx)
  return {
    decisionCount: digest.decisionCount,
    feedbackTotal: digest.feedback.total,
    outcomes: Object.keys(digest.outcomes).length,
    researchRuns: digest.researchCache.runs,
    learned: outcomes.learned,
    alreadyRecorded: outcomes.already,
    outcomeFailures: outcomes.failed,
  }
}

const DEFAULT_STEPS: Record<DailyCycleStep, DailyCycleStepHandler> = {
  discover,
  qualify,
  enrich,
  prepare_actions: prepareActions,
  refresh_today: refreshTodayStep,
  followups: followUps,
  briefs,
  learning,
}

export function dailyCycleErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    const candidate = error as { message?: unknown; code?: unknown }
    if (typeof candidate.message === 'string') {
      return typeof candidate.code === 'string' ? `${candidate.message} (${candidate.code})` : candidate.message
    }
  }
  return String(error)
}

// ── Runner ───────────────────────────────────────────────────────────────────

function checkpointStep(
  step: DailyCycleStep,
  ok: boolean,
  at: string,
  summary: Record<string, unknown>,
  error?: string,
): DailyCycleCheckpoint {
  return { step, ok, at, summary, ...(error ? { error } : {}) }
}

/**
 * Run (or resume) the cycle. Existing checkpoints are reused, so a replay is a
 * no-op and a crashed run continues at the first failed or missing step.
 */
export async function runDailyGrowthCycle(
  client: DbClient,
  orgId: string,
  businessDate: string,
  options: {
    policy?: OperatingPolicy
    now?: Date
    steps?: Partial<Record<DailyCycleStep, DailyCycleStepHandler>>
    existingResult?: DailyCycleResult | null
  } = {},
): Promise<DailyCycleResult> {
  const now = options.now ?? currentInstant()
  const policy = options.policy ?? (await loadOperatingPolicy(orgId, client))
  const handlers = { ...DEFAULT_STEPS, ...options.steps }
  const prior = new Map<DailyCycleStep, DailyCycleCheckpoint>()
  for (const step of options.existingResult?.steps ?? []) prior.set(step.step, step)

  const existing = options.existingResult
  if (existing?.complete) {
    return { ...existing, replayed: true, finishedAt: now.toISOString() }
  }

  const ctx: DailyCycleContext = {
    client,
    orgId,
    businessDate,
    timezone: policy.timezone,
    now,
    nowMs: now.getTime(),
    policy,
  }

  const steps: DailyCycleCheckpoint[] = []
  for (const step of DAILY_CYCLE_STEPS) {
    const checkpoint = prior.get(step)
    if (checkpoint?.ok) {
      steps.push(checkpoint)
      continue
    }
    const at = new Date().toISOString()
    try {
      const summary = await handlers[step](ctx)
      steps.push(checkpointStep(step, true, at, summary))
    } catch (error) {
      steps.push(
        checkpointStep(step, false, at, {}, dailyCycleErrorMessage(error)),
      )
    }
  }

  return {
    organizationId: orgId,
    businessDate,
    timezone: policy.timezone,
    steps,
    complete: steps.every((step) => step.ok),
    replayed: false,
    startedAt: existing?.startedAt ?? now.toISOString(),
    finishedAt: new Date().toISOString(),
  }
}
