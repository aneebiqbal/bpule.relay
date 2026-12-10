/**
 * Executive effectiveness — operational measurements over canonical records.
 *
 * Pure derivation, no model calls and no invented numbers. Every figure is
 * either counted from rows the loader read, or explicitly `NOT_TRACKED`.
 * Observed results (counts, agreed value, collected revenue) are separated from
 * estimates (AI cost is provider-priced, so cost-per-qualified is an ESTIMATE
 * or PARTIAL_ESTIMATE, never ACTUAL).
 *
 * Authorities:
 *   - commercial progression — `sales/funnel.ts` over outcomes, conversation
 *     states, action events, messages, leads and client_contracts
 *   - opportunities progressed in the window — in-window `outcomes` and
 *     `action_events` (MEETING_BOOKED / OPPORTUNITY_CREATED / CLIENT_WON)
 *   - overdue commitments — `daily_accountability` (past-due or at_risk/missed)
 *   - Upwork effectiveness — `upwork_jobs` + `upwork_applications`
 *   - draft corrections — `messages.send_disposition`
 *   - recurring communication weaknesses — `message_feedback`
 *   - coaching/learning — `assigned_tasks` REVIEW tasks (`/team/training`,
 *     `/manager/feedback`)
 *   - AI cost — `ai_traces.estimated_cost_usd`
 */
import {
  buildCanonicalFunnel,
  type CanonicalFunnel,
  type FunnelEvidence,
} from '@/lib/sales/funnel'
import { MEETING_EVENT, WIN_EVENT } from '@/lib/sales/meetings'
import {
  coachingCompletion,
  costPerQualifiedOpportunity,
  draftApprovalMetrics,
  recurringCommunicationProblems,
  type CoachingCompletion,
  type DraftApprovalMetrics,
  type RecurringProblems,
} from '@/lib/revenue-intelligence/executive-metrics'

export interface ExecutiveOutcomeRow {
  leadId: string | null
  stage: string | null
  occurredAt: string | null
}

export interface ExecutiveActionRow {
  leadId: string | null
  actionType: string | null
  executionStatus: string | null
  occurredAt: string | null
}

export interface ExecutiveAccountabilityRow {
  repId: string
  activityType: string | null
  targetDate: string | null
  targetCount: number | null
  completedCount: number | null
  status: string | null
}

export interface ExecutiveDraftRow {
  id: string
  direction?: string | null
  sendDisposition?: string | null
  sentAt?: string | null
}

export interface ExecutiveAiTraceRow {
  estimatedCostUsd?: number | null
}

export interface ExecutiveFeedbackRow {
  signalType?: string | null
  reason?: string | null
}

export interface ExecutiveCoachingTaskRow {
  kind?: string | null
  status?: string | null
}

export interface ExecutiveEffectivenessRep {
  id: string
  name: string
}

/** Per-source read health for the effectiveness section. */
export interface ExecutiveEffectivenessHealth {
  effectiveness?: 'ok' | 'unavailable'
  commitments?: 'ok' | 'unavailable'
  communication?: 'ok' | 'unavailable'
  aiCost?: 'ok' | 'unavailable'
}

export interface ExecutiveEffectivenessInput {
  windowStartMs: number
  windowEndMs: number
  nowMs: number
  funnelEvidence: FunnelEvidence | null
  openActionable: { upworkJobs: number; dossiers: number; qualifiedLeads: number }
  outcomes: readonly ExecutiveOutcomeRow[]
  actionEvents: readonly ExecutiveActionRow[]
  accountability: readonly ExecutiveAccountabilityRow[]
  reps: readonly ExecutiveEffectivenessRep[]
  drafts: readonly ExecutiveDraftRow[]
  aiTraces: readonly ExecutiveAiTraceRow[]
  feedback: readonly ExecutiveFeedbackRow[]
  coachingTasks: readonly ExecutiveCoachingTaskRow[]
  upwork: {
    jobsSaved: number
    connectsSpent: number
    /** Every qualified Upwork job regardless of status — the application denominator. */
    qualifiedJobs: number
    outcomes: { applied: number; interview: number; won: number; lost: number }
  }
  health: ExecutiveEffectivenessHealth
}

export interface ExecutiveProgression {
  qualifiedOpportunities: number | 'NOT_TRACKED'
  opportunitiesProgressed: number | 'NOT_TRACKED'
  meetingsProposed: number | 'NOT_TRACKED'
  meetingsScheduled: number | 'NOT_TRACKED'
  meetingsCompleted: number | 'NOT_TRACKED'
  proposals: number | 'NOT_TRACKED'
  wonContracts: number | 'NOT_TRACKED'
  agreedValue: number | 'NOT_TRACKED'
  collectedRevenue: number | 'NOT_TRACKED'
  /** Largest recorded-stage drop-offs; a signal, not a cohort conversion. */
  failurePoints: Array<{ from: string; to: string; count: number; note: string }>
  hrefs: {
    qualified: string
    progressed: string
    meetings: string
    proposals: string
    won: string
  }
}

export interface ExecutiveCommitmentRow {
  repId: string
  repName: string
  activityType: string
  targetDate: string
  shortfall: number
  href: string
}

export interface ExecutiveCommitments {
  overdue: number
  rows: ExecutiveCommitmentRow[]
  basis: 'RECORDED' | 'NOT_TRACKED'
  href: string
}

export interface ExecutiveUpworkEffectiveness {
  jobsSaved: number
  applications: number
  interviews: number
  won: number
  lost: number
  connectsSpent: number
  qualifiedOpen: number
  qualifiedJobs: number
  applicationRate: number | null
  interviewRate: number | null
  winRate: number | null
  basis: 'RECORDED' | 'NOT_TRACKED'
  href: string
}

export interface ExecutiveCommunication {
  draftCorrections: number
  draftCorrectionRate: number | null
  reviewedDrafts: number
  recurring: Array<{ reason: string; count: number; href: string }>
  coaching: { tasks: number; completed: number; completionRate: number | null; href: string }
  basis: 'RECORDED' | 'NOT_TRACKED'
}

export interface ExecutiveCost {
  costPerQualified: number | 'NOT_TRACKED'
  totalCost: number
  qualified: number | 'NOT_TRACKED'
  coverage: number | null
  basis: 'ESTIMATE' | 'PARTIAL_ESTIMATE' | 'NOT_TRACKED'
  reason: string | null
  href: string
}

export interface ExecutiveEffectiveness {
  basis: 'RECORDED' | 'PARTIAL' | 'NOT_TRACKED'
  progression: ExecutiveProgression
  openActionable: {
    count: number
    upworkJobs: number
    dossiers: number
    qualifiedLeads: number
    hrefs: { upwork: string; dossiers: string; leads: string }
  }
  commitments: ExecutiveCommitments
  upwork: ExecutiveUpworkEffectiveness
  communication: ExecutiveCommunication
  cost: ExecutiveCost
  missingTracking: string[]
}

const PROGRESSION_STAGES = new Set(['qualified_opportunity', 'meeting', 'proposal', 'won'])
const PROGRESSION_ACTIONS = new Set([MEETING_EVENT, WIN_EVENT, 'OPPORTUNITY_CREATED'])

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

function inWindow(value: string | null | undefined, startMs: number, endMs: number): boolean {
  const ms = parseTime(value)
  return ms !== null && ms >= startMs && ms < endMs
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** Conversion rate as a percentage; null when the denominator is zero. */
function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? round2((numerator / denominator) * 100) : null
}

function notTrackedNumber(value: number | null | undefined): number | 'NOT_TRACKED' {
  return value == null ? 'NOT_TRACKED' : round2(value)
}

/**
 * Distinct leads that reached a progression stage during the window. Read from
 * in-window `outcomes` + `action_events`; when neither authority returned rows
 * the metric is NOT_TRACKED rather than a fabricated zero.
 */
function opportunitiesProgressed(
  input: ExecutiveEffectivenessInput,
): number | 'NOT_TRACKED' {
  // A failed read is missing tracking; a successful read with no in-window
  // progression event is a real zero.
  if (input.health.effectiveness === 'unavailable') return 'NOT_TRACKED'
  const progressed = new Set<string>()
  for (const row of input.outcomes) {
    if (!row.leadId || !row.stage || !PROGRESSION_STAGES.has(row.stage)) continue
    if (inWindow(row.occurredAt, input.windowStartMs, input.windowEndMs)) progressed.add(row.leadId)
  }
  for (const event of input.actionEvents) {
    if (!event.leadId || event.executionStatus === 'failed' || !event.actionType) continue
    if (!PROGRESSION_ACTIONS.has(event.actionType)) continue
    if (inWindow(event.occurredAt, input.windowStartMs, input.windowEndMs)) progressed.add(event.leadId)
  }
  return progressed.size
}

/**
 * Recorded-stage drop-offs. A lead may skip a stage, so this is a signal for
 * management attention, not a cohort conversion rate.
 */
function failurePoints(funnel: CanonicalFunnel): ExecutiveProgression['failurePoints'] {
  const stages = [
    { key: 'qualified', label: 'Qualified', value: funnel.qualifiedOpportunities },
    { key: 'meetings', label: 'Meetings', value: funnel.meetingsScheduled },
    { key: 'proposals', label: 'Proposals', value: funnel.proposals },
    { key: 'won', label: 'Won', value: funnel.contractsWon },
  ]
  const points: ExecutiveProgression['failurePoints'] = []
  for (let i = 1; i < stages.length; i += 1) {
    const prev = stages[i - 1]
    const next = stages[i]
    const dropped = Math.max(0, prev.value - next.value)
    if (dropped === 0) continue
    points.push({
      from: prev.label,
      to: next.label,
      count: dropped,
      note: `${dropped} recorded ${prev.label.toLowerCase()} did not reach a recorded ${next.label.toLowerCase()} stage. A lead may skip a stage; this is a signal, not a cohort conversion.`,
    })
  }
  return points.sort((a, b) => b.count - a.count || a.from.localeCompare(b.from))
}

function buildCommitments(input: ExecutiveEffectivenessInput): ExecutiveCommitments {
  const repName = new Map(input.reps.map((rep) => [rep.id, rep.name]))
  const today = new Date(input.nowMs).toISOString().slice(0, 10)
  const rows: ExecutiveCommitmentRow[] = input.accountability
    .filter((row) => {
      const pastDue = row.targetDate != null && row.targetDate < today
      const short = (row.completedCount ?? 0) < (row.targetCount ?? 0)
      return row.status === 'at_risk' || row.status === 'missed' || (pastDue && short)
    })
    .map((row) => ({
      repId: row.repId,
      repName: repName.get(row.repId) ?? 'Unknown rep',
      activityType: row.activityType ?? 'unknown',
      targetDate: row.targetDate ?? '',
      shortfall: Math.max(0, (row.targetCount ?? 0) - (row.completedCount ?? 0)),
      href: `/team/${row.repId}`,
    }))
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate) || b.shortfall - a.shortfall || a.repName.localeCompare(b.repName))
  return {
    overdue: rows.length,
    rows: rows.slice(0, 5),
    basis: input.health.commitments === 'unavailable' ? 'NOT_TRACKED' : 'RECORDED',
    href: '/admin/accountability',
  }
}

function buildUpwork(input: ExecutiveEffectivenessInput): ExecutiveUpworkEffectiveness {
  const { jobsSaved, connectsSpent, qualifiedJobs, outcomes } = input.upwork
  const qualifiedOpen = input.openActionable.upworkJobs
  const recorded = outcomes.applied > 0 || jobsSaved > 0 || outcomes.won > 0
  return {
    jobsSaved,
    applications: outcomes.applied,
    interviews: outcomes.interview,
    won: outcomes.won,
    lost: outcomes.lost,
    connectsSpent,
    qualifiedOpen,
    qualifiedJobs,
    applicationRate: rate(outcomes.applied, qualifiedJobs),
    interviewRate: rate(outcomes.interview, outcomes.applied),
    winRate: rate(outcomes.won, outcomes.applied),
    basis: recorded ? 'RECORDED' : 'NOT_TRACKED',
    href: '/upwork',
  }
}

function buildCommunication(input: ExecutiveEffectivenessInput): ExecutiveCommunication {
  const approvals: DraftApprovalMetrics = draftApprovalMetrics(input.drafts)
  const recurring: RecurringProblems = recurringCommunicationProblems(input.feedback)
  const coaching: CoachingCompletion = coachingCompletion(input.coachingTasks)
  const unavailable = input.health.communication === 'unavailable'
  return {
    draftCorrections: approvals.edited,
    draftCorrectionRate: approvals.editRate,
    reviewedDrafts: approvals.reviewed,
    recurring: recurring.recurring.map((row) => ({
      reason: row.reason,
      count: row.count,
      href: '/manager/feedback',
    })),
    coaching: {
      tasks: coaching.tasks,
      completed: coaching.completed,
      completionRate: coaching.completionRate,
      href: '/team/training',
    },
    basis: unavailable ? 'NOT_TRACKED' : 'RECORDED',
  }
}

function buildCost(
  input: ExecutiveEffectivenessInput,
  qualified: number | 'NOT_TRACKED',
): ExecutiveCost {
  const totalCost = round2(input.aiTraces.reduce((sum, row) => sum + (row.estimatedCostUsd ?? 0), 0))
  const calls = input.aiTraces.length
  const withCost = input.aiTraces.filter((row) => row.estimatedCostUsd != null).length
  const coverage = calls > 0 ? withCost / calls : null

  if (input.health.aiCost === 'unavailable') {
    return {
      costPerQualified: 'NOT_TRACKED',
      totalCost,
      qualified,
      coverage,
      basis: 'NOT_TRACKED',
      reason: 'AI cost telemetry could not be read.',
      href: '/admin/ai-usage',
    }
  }
  if (qualified === 'NOT_TRACKED') {
    return {
      costPerQualified: 'NOT_TRACKED',
      totalCost,
      qualified,
      coverage,
      basis: 'NOT_TRACKED',
      reason: 'Qualified opportunities are not tracked, so the denominator is unknown.',
      href: '/admin/ai-usage',
    }
  }

  const result = costPerQualifiedOpportunity({
    totalCost,
    qualified,
    costCoverage: coverage ?? 0,
    totalAiCalls: calls,
  })
  // The helper's ACTUAL/MISSING bases are not used by it today; map them onto
  // the executive scale so an unexpected value can never leak as a basis.
  const basis: ExecutiveCost['basis'] =
    result.basis === 'ESTIMATE' ? 'ESTIMATE' : result.basis === 'PARTIAL_ESTIMATE' ? 'PARTIAL_ESTIMATE' : 'NOT_TRACKED'
  return {
    costPerQualified: basis === 'NOT_TRACKED' ? 'NOT_TRACKED' : (result.costPerQualified ?? 'NOT_TRACKED'),
    totalCost,
    qualified,
    coverage,
    basis,
    reason: result.reason,
    href: '/admin/ai-usage',
  }
}

/**
 * Build the effectiveness section. Deterministic: every list is sorted by a
 * stable key and every count derives only from `input`.
 */
export function buildExecutiveEffectiveness(input: ExecutiveEffectivenessInput): ExecutiveEffectiveness {
  const funnel = input.funnelEvidence ? buildCanonicalFunnel(input.funnelEvidence) : null
  const progressionAvailable = funnel !== null && input.health.effectiveness !== 'unavailable'

  const qualified = funnel && progressionAvailable ? funnel.qualifiedOpportunities : 'NOT_TRACKED'
  const progressed = opportunitiesProgressed(input)
  const meetingsProposed = funnel && progressionAvailable ? funnel.meetingsProposed : 'NOT_TRACKED'
  const meetingsScheduled = funnel && progressionAvailable ? funnel.meetingsScheduled : 'NOT_TRACKED'
  const meetingsCompleted = funnel && progressionAvailable ? funnel.meetingsCompleted : 'NOT_TRACKED'
  const proposals = funnel && progressionAvailable ? funnel.proposals : 'NOT_TRACKED'
  const wonContracts = funnel && progressionAvailable ? funnel.contractsWon : 'NOT_TRACKED'
  const agreedValue = funnel && progressionAvailable ? notTrackedNumber(funnel.agreedValue) : 'NOT_TRACKED'
  const collectedRevenue = funnel && progressionAvailable ? notTrackedNumber(funnel.collectedRevenue) : 'NOT_TRACKED'

  const progression: ExecutiveProgression = {
    qualifiedOpportunities: qualified,
    opportunitiesProgressed: progressed,
    meetingsProposed,
    meetingsScheduled,
    meetingsCompleted,
    proposals,
    wonContracts,
    agreedValue,
    collectedRevenue,
    failurePoints: funnel && progressionAvailable ? failurePoints(funnel) : [],
    hrefs: {
      qualified: '/leads?sort=score&dir=desc',
      progressed: '/leads?stage=needs_reply',
      meetings: '/leads?stage=needs_reply',
      proposals: '/leads?stage=needs_reply',
      won: '/leads?view=won',
    },
  }

  const openActionable = {
    count: input.openActionable.upworkJobs + input.openActionable.dossiers + input.openActionable.qualifiedLeads,
    ...input.openActionable,
    hrefs: {
      upwork: '/upwork',
      dossiers: '/opportunities',
      leads: '/leads?sort=score&dir=desc',
    },
  }

  const commitments = buildCommitments(input)
  const upwork = buildUpwork(input)
  const communication = buildCommunication(input)
  const cost = buildCost(input, qualified)

  const missingTracking: string[] = []
  if (!progressionAvailable) missingTracking.push('commercialProgression')
  if (meetingsProposed === 'NOT_TRACKED') missingTracking.push('meetingsProposed')
  if (meetingsCompleted === 'NOT_TRACKED') missingTracking.push('meetingsCompleted')
  if (funnel && progressionAvailable) {
    for (const key of funnel.missingTracking) missingTracking.push(key)
  }
  if (progressed === 'NOT_TRACKED') missingTracking.push('opportunitiesProgressed')
  if (agreedValue === 'NOT_TRACKED') missingTracking.push('agreedValue')
  if (collectedRevenue === 'NOT_TRACKED') missingTracking.push('collectedRevenue')
  if (commitments.basis === 'NOT_TRACKED') missingTracking.push('overdueCommitments')
  if (communication.basis === 'NOT_TRACKED') missingTracking.push('draftCorrections', 'recurringCommunicationWeaknesses')
  if (cost.basis === 'NOT_TRACKED') missingTracking.push('costPerQualified')

  const sections: Array<'RECORDED' | 'NOT_TRACKED'> = [
    progressionAvailable ? 'RECORDED' : 'NOT_TRACKED',
    commitments.basis,
    communication.basis,
    cost.basis === 'NOT_TRACKED' ? 'NOT_TRACKED' : 'RECORDED',
  ]
  const basis: ExecutiveEffectiveness['basis'] =
    sections.every((value) => value === 'RECORDED')
      ? 'RECORDED'
      : sections.every((value) => value === 'NOT_TRACKED')
        ? 'NOT_TRACKED'
        : 'PARTIAL'

  return {
    basis,
    progression,
    openActionable,
    commitments,
    upwork,
    communication,
    cost,
    missingTracking: [...new Set(missingTracking)].sort(),
  }
}
