/**
 * Executive brief — deterministic aggregation over stored business records.
 *
 * No model calls and no invented numbers. Every figure is either counted from
 * rows the loader read, or explicitly labelled `NOT_TRACKED` / `UNKNOWN`.
 * Actual revenue and pipeline estimates are separate fields: an estimate is
 * never presented as revenue and always carries its basis.
 *
 * Pure: no database, no clock except the `now` argument. Hrefs are built from
 * real entity ids so every metric drills into source records.
 */
import { QUALIFIED_MIN_SCORE, winRate } from '@/lib/operations/reports'
import { qualifyCanonicalScore } from '@/lib/scoring/qualification'
import { sourceBucket, sourceLabel, type OpsSource } from '@/lib/operations/filters'
import { projectRepReadiness, type RepReadiness, type TrainingProgressRow } from '@/lib/training/service'
import { isOverdue } from '@/lib/tasks/rank-unified-tasks'
import type { UnifiedTask, UnifiedTaskKind, UnifiedTaskStatus } from '@/lib/tasks/types'
import { mapLegacyStatus } from '@/lib/upwork/lifecycle'
import type { DossierStatus, DossierUrgency, ValueBasis } from '@/lib/opportunities/dossier'
import {
  buildExecutiveEffectiveness,
  type ExecutiveAccountabilityRow,
  type ExecutiveActionRow,
  type ExecutiveAiTraceRow,
  type ExecutiveCoachingTaskRow,
  type ExecutiveDraftRow,
  type ExecutiveEffectiveness,
  type ExecutiveFeedbackRow,
  type ExecutiveOutcomeRow,
} from './effectiveness'
import type { FunnelEvidence } from '@/lib/sales/funnel'

export type Urgency = 'critical' | 'high' | 'normal' | 'low'

export type MetricHealth = 'ok' | 'unavailable'

export type ExecutiveMetric =
  | 'leads'
  | 'conversations'
  | 'upworkJobs'
  | 'upworkApplications'
  | 'tasks'
  | 'reps'
  | 'training'
  | 'scoringFeedback'
  | 'researchRuns'
  | 'dossiers'
  | 'brainFeedback'
  | 'commercial'
  | 'effectiveness'
  | 'commitments'
  | 'communication'
  | 'aiCost'

export const EXECUTIVE_METRICS: readonly ExecutiveMetric[] = [
  'leads',
  'conversations',
  'upworkJobs',
  'upworkApplications',
  'tasks',
  'reps',
  'training',
  'scoringFeedback',
  'researchRuns',
  'dossiers',
  'brainFeedback',
  'commercial',
  'effectiveness',
  'commitments',
  'communication',
  'aiCost',
]

export interface ExecutiveLeadRow {
  id: string
  company: string | null
  contactTitle?: string | null
  source?: string | null
  ownerRepId?: string | null
  canonicalScore?: number | null
  archived?: boolean
  isTest?: boolean
  createdAt?: string | null
}

export interface ExecutiveConversationRow {
  leadId: string
  lastSentAt?: string | null
  lastReplyAt?: string | null
  wonAt?: string | null
  lostAt?: string | null
}

export interface ExecutiveUpworkJobRow {
  id: string
  title: string
  clientName?: string | null
  ownerRepId?: string | null
  canonicalScore?: number | null
  verdict?: string | null
  status?: string | null
  budgetMin?: number | null
  budgetMax?: number | null
  urgencySignal?: string | null
  createdAt?: string | null
}

export interface ExecutiveUpworkApplicationRow {
  id: string
  jobId: string
  repId?: string | null
  submittedAt?: string | null
  connectsSpent?: number | null
  boostConnects?: number | null
  interviewAt?: string | null
  wonAt?: string | null
  lostAt?: string | null
}

export interface ExecutiveTaskRow {
  id: string
  assigneeRepId: string
  kind: UnifiedTaskKind
  title?: string | null
  status: UnifiedTaskStatus
  priority?: string | null
  dueAt?: string | null
  createdAt?: string | null
  waitingOn?: 'ADMIN' | 'REP' | 'CLIENT' | 'EXTERNAL' | null
  transferRequestedTo?: string | null
}

export interface ExecutiveRepRow {
  id: string
  name: string
}

export interface ExecutiveTrainingRow {
  repId: string
  exerciseId: string
  status: TrainingProgressRow['status']
}

export interface ExecutiveResearchRunRow {
  id: string
  status: string
  createdAt?: string | null
}

/** Open, unconverted opportunity dossier (B's canonical table). */
export interface ExecutiveDossierRow {
  id: string
  company: string | null
  title: string | null
  urgency: DossierUrgency
  status: DossierStatus
  valueBasis: ValueBasis
  convertedLeadId: string | null
}

/**
 * A recorded commercial outcome. `contractValue` is the AGREED value;
 * `collectedValue` is money actually received. They are never merged.
 */
export interface ExecutiveCommercialRow {
  id: string
  leadId: string | null
  ownerRepId: string | null
  source: string | null
  status: 'won' | 'collected' | 'written_off'
  contractValue: number | null
  contractCurrency: string | null
  invoicedValue: number | null
  invoicedCurrency: string | null
  collectedValue: number | null
  collectedCurrency: string | null
}

export interface ExecutiveBriefInput {
  windowDays: number
  leads: ExecutiveLeadRow[]
  conversations: ExecutiveConversationRow[]
  upworkJobs: ExecutiveUpworkJobRow[]
  upworkApplications: ExecutiveUpworkApplicationRow[]
  tasks: ExecutiveTaskRow[]
  reps: ExecutiveRepRow[]
  trainingRows: ExecutiveTrainingRow[]
  researchRuns: ExecutiveResearchRunRow[] | null
  scoringFeedbackCount: number | null
  dossiers?: ExecutiveDossierRow[]
  brainFeedbackCount?: number | null
  commercial?: ExecutiveCommercialRow[]
  /** Canonical funnel authorities; null when the read failed. */
  funnelEvidence?: FunnelEvidence | null
  outcomes?: ExecutiveOutcomeRow[]
  actionEvents?: ExecutiveActionRow[]
  accountability?: ExecutiveAccountabilityRow[]
  drafts?: ExecutiveDraftRow[]
  aiTraces?: ExecutiveAiTraceRow[]
  feedback?: ExecutiveFeedbackRow[]
  coachingTasks?: ExecutiveCoachingTaskRow[]
  health?: Partial<Record<ExecutiveMetric, MetricHealth>>
}

export interface ExecutiveBrief {
  generatedAt: string
  windowDays: number
  window: { start: string; end: string }
  health: Record<ExecutiveMetric, MetricHealth>
  revenue: {
    wonCount: number
    lostCount: number
    winRatePct: number | null
    /** Collected total when collections exist; never an agreed-value estimate. */
    actualRevenue: number | 'NOT_TRACKED'
    actualRevenueBasis: 'NOT_TRACKED' | 'COLLECTED'
    actualRevenueLabel: 'Not tracked' | 'Collected revenue'
    pipelineEstimatedValue: number | null
    pipelineBasis: 'UNKNOWN' | 'ESTIMATE'
    unknownReasons: string[]
    wonHref: string
    lostHref: string
    pipelineHref: string
  }
  commercial: {
    basis: 'RECORDED' | 'NOT_TRACKED'
    contractValue: number
    invoicedValue: number
    collectedValue: number
    currency: string | null
    bySource: Array<{ source: string; contractValue: number; invoicedValue: number; collectedValue: number; wonCount: number }>
    wonCount: number
  }
  effectiveness: ExecutiveEffectiveness
  qualifiedOpportunities: {
    count: number
    byUrgency: Record<Urgency, number>
    top: Array<{ id: string; company: string; title: string; urgency: Urgency; href: string }>
    href: string
  }
  funnel: {
    extracted: number
    qualified: number
    contacted: number
    replied: number
    won: number
    lost: number
    hrefs: Record<'extracted' | 'qualified' | 'contacted' | 'replied' | 'won' | 'lost', string>
  }
  team: Array<{
    repId: string
    name: string
    openTasks: number
    overdue: number
    weakTrainingDays: number
    blockers: string[]
    href: string
  }>
  sources: Array<{
    source: OpsSource
    label: string
    extracted: number
    qualified: number
    contacted: number
    replies: number
    winRatePct: number | null
    href: string
  }>
  upwork: {
    spendConnects: number
    outcomes: { applied: number; interview: number; won: number; lost: number }
    jobsSaved: number
    href: string
  }
  training: {
    totalReps: number
    readyPcts: Array<{ repId: string; name: string; pct: number | null; href: string }>
    weakest: Array<{ repId: string; name: string; pct: number | null; weakDays: number; href: string }>
    href: string
  }
  decisionsNeeded: Array<{ kind: string; subject: string; reason: string; href: string }>
}

const DAY_MS = 86_400_000

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null
  const t = Date.parse(value)
  return Number.isNaN(t) ? null : t
}

function inWindow(value: string | null | undefined, start: number, end: number): boolean {
  const t = parseTime(value)
  return t !== null && t >= start && t < end
}

/** A lead qualifies at the canonical WORTH_PURSUING band; no score means not qualified. */
export function isQualifiedLead(score: number | null | undefined): boolean {
  return score != null && score >= QUALIFIED_MIN_SCORE
}

/** Upwork jobs use the same band when scored; unscored jobs rely on the stored verdict. */
export function isQualifiedUpworkJob(job: ExecutiveUpworkJobRow): boolean {
  if (job.canonicalScore != null) return job.canonicalScore >= QUALIFIED_MIN_SCORE
  return job.verdict === 'apply'
}

export function isOpenUpworkJob(job: ExecutiveUpworkJobRow): boolean {
  const status = mapLegacyStatus(job.status ?? 'SAVED')
  return status !== 'WON' && status !== 'LOST' && status !== 'ARCHIVED'
}

/** Dossier urgency mapped onto the same presentation scale as Upwork jobs. */
export function dossierUrgency(dossier: ExecutiveDossierRow): Urgency {
  if (dossier.urgency === 'URGENT') return 'critical'
  if (dossier.urgency === 'CURRENT') return 'high'
  return 'normal'
}

/** A job that can still be applied to — already-applied jobs are not "missing an application". */
export function isUnappliedUpworkJob(job: ExecutiveUpworkJobRow): boolean {
  const status = mapLegacyStatus(job.status ?? 'SAVED')
  return status === 'SAVED' || status === 'DRAFT_READY'
}

/** Stored budget as a single deterministic value: midpoint when both ends exist. */
export function budgetValue(job: ExecutiveUpworkJobRow): number | null {
  const min = job.budgetMin
  const max = job.budgetMax
  if (min != null && max != null) return (min + max) / 2
  if (max != null) return max
  if (min != null) return min
  return null
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Commercial outcomes: agreed contract value and collected revenue are
 * separate totals. Only lead-linked rows count; the source breakdown lets
 * management see which acquisition sources actually produce revenue.
 */
export function projectCommercial(rows: readonly ExecutiveCommercialRow[]): ExecutiveBrief['commercial'] {
  const bySource = new Map<string, { source: string; contractValue: number; invoicedValue: number; collectedValue: number; wonCount: number }>()
  const currencies = new Set<string>()
  let contractValue = 0
  let invoicedValue = 0
  let collectedValue = 0
  let wonCount = 0
  for (const row of rows) {
    if (!row.leadId) continue
    const rowContract = row.contractValue ?? 0
    const rowInvoiced = row.invoicedValue ?? 0
    const rowCollected = row.collectedValue ?? 0
    contractValue += rowContract
    invoicedValue += rowInvoiced
    collectedValue += rowCollected
    wonCount += 1
    if (row.contractCurrency) currencies.add(row.contractCurrency)
    if (row.invoicedCurrency) currencies.add(row.invoicedCurrency)
    if (row.collectedCurrency) currencies.add(row.collectedCurrency)
    const source = row.source?.trim() || 'unknown'
    const entry = bySource.get(source) ?? { source, contractValue: 0, invoicedValue: 0, collectedValue: 0, wonCount: 0 }
    entry.contractValue += rowContract
    entry.invoicedValue += rowInvoiced
    entry.collectedValue += rowCollected
    entry.wonCount += 1
    bySource.set(source, entry)
  }
  return {
    basis: wonCount > 0 ? 'RECORDED' : 'NOT_TRACKED',
    contractValue: round2(contractValue),
    invoicedValue: round2(invoicedValue),
    collectedValue: round2(collectedValue),
    currency: currencies.size === 1 ? [...currencies][0] : null,
    bySource: [...bySource.values()]
      .map((entry) => ({ ...entry, contractValue: round2(entry.contractValue), invoicedValue: round2(entry.invoicedValue), collectedValue: round2(entry.collectedValue) }))
      .sort((a, b) => b.contractValue - a.contractValue || a.source.localeCompare(b.source)),
    wonCount,
  }
}

/**
 * Urgency is a presentation label derived from stored score + urgency signal,
 * never a guess at the client's timeline. `low` is unused while qualification
 * already clears the WORTH_PURSUING band.
 */
export function upworkJobUrgency(job: ExecutiveUpworkJobRow): Urgency {
  const strong = job.canonicalScore != null
    && qualifyCanonicalScore(job.canonicalScore).qualification === 'STRONG'
  const signal = Boolean(job.urgencySignal?.trim())
  if (strong && signal) return 'critical'
  if (strong || signal || job.verdict === 'apply') return 'high'
  return 'normal'
}

function taskIsOverdue(task: ExecutiveTaskRow, now: number): boolean {
  return isOverdue(
    {
      source: 'ASSIGNED',
      kind: task.kind,
      priority: (task.priority as UnifiedTask['priority']) ?? 'NORMAL',
      status: task.status,
      dueAt: task.dueAt ?? undefined,
      createdAt: task.createdAt ?? '',
    } as UnifiedTask,
    now,
  )
}

function trainingReadiness(rows: ExecutiveTrainingRow[]): Omit<RepReadiness, 'repId' | 'name'> {
  return projectRepReadiness(
    rows.map((row) => ({
      exerciseId: row.exerciseId,
      status: row.status,
      score: null,
      answer: null,
      feedback: null,
      reviewedBy: null,
      completedAt: null,
    })),
  )
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

const DECISION_RANK: Record<string, number> = {
  OVERDUE_TASKS: 0,
  TASK_UNASSIGNED: 1,
  TASK_BLOCKED_ADMIN: 2,
  TRANSFER_REQUEST: 3,
  TRAINING_COACHING: 4,
  QUALIFIED_UPWORK: 5,
  QUALIFIED_LEAD: 6,
  QUALIFIED_DOSSIER: 7,
  SCORING_FEEDBACK: 8,
  BRAIN_FEEDBACK: 9,
  RESEARCH_RUN: 8,
}

/**
 * Build the brief. Deterministic: every list is sorted by a stable key and
 * every count derives only from `input`.
 */
export function buildExecutiveBrief(input: ExecutiveBriefInput, nowMs: number = Date.now()): ExecutiveBrief {
  const windowDays = Math.max(1, Math.min(365, Math.floor(input.windowDays) || 30))
  const end = new Date(nowMs)
  const start = new Date(nowMs - windowDays * DAY_MS)
  const startMs = start.getTime()
  const endMs = end.getTime()

  const health = {} as Record<ExecutiveMetric, MetricHealth>
  for (const metric of EXECUTIVE_METRICS) health[metric] = input.health?.[metric] ?? 'ok'

  const liveLeads = input.leads.filter((lead) => lead.archived !== true && lead.isTest !== true)
  const leadById = new Map(liveLeads.map((lead) => [lead.id, lead]))
  const convByLead = new Map(input.conversations.map((row) => [row.leadId, row]))
  const windowLeads = liveLeads.filter((lead) => inWindow(lead.createdAt, startMs, endMs))

  // ── Revenue: closed in the window vs pipeline estimate ────────────────────
  const closedWon = input.conversations.filter(
    (row) => inWindow(row.wonAt, startMs, endMs) && leadById.has(row.leadId),
  )
  const closedLost = input.conversations.filter(
    (row) => inWindow(row.lostAt, startMs, endMs) && leadById.has(row.leadId),
  )
  const wonCount = closedWon.length
  const lostCount = closedLost.length

  const openQualifiedJobs = input.upworkJobs.filter((job) => isOpenUpworkJob(job) && isQualifiedUpworkJob(job))
  const jobValues = openQualifiedJobs.map(budgetValue)
  const valuedJobs = jobValues.filter((value): value is number => value !== null)
  const pipelineEstimatedValue =
    valuedJobs.length > 0 ? Math.round(valuedJobs.reduce((sum, value) => sum + value, 0)) : null
  const pipelineBasis: 'UNKNOWN' | 'ESTIMATE' = pipelineEstimatedValue === null ? 'UNKNOWN' : 'ESTIMATE'

  const unknownReasons: string[] = []
  const commercial = projectCommercial(input.commercial ?? [])
  const actualRevenue: number | 'NOT_TRACKED' = commercial.collectedValue > 0 ? commercial.collectedValue : 'NOT_TRACKED'
  if (commercial.basis === 'NOT_TRACKED') {
    unknownReasons.push('Deal revenue is not stored on leads or Upwork jobs.')
  } else if (commercial.collectedValue === 0) {
    unknownReasons.push('Agreed contract value is recorded, but no collections have been recorded yet.')
  }
  const unvaluedJobs = openQualifiedJobs.length - valuedJobs.length
  if (unvaluedJobs > 0) {
    unknownReasons.push(`${plural(unvaluedJobs, 'qualified open Upwork opportunity')} have no stored budget.`)
  }
  const nonUpworkQualified = liveLeads.filter(
    (lead) => isQualifiedLead(lead.canonicalScore) && sourceBucket(lead.source) !== 'upwork',
  ).length
  if (nonUpworkQualified > 0) {
    unknownReasons.push(`LinkedIn/email deal value is not stored (${plural(nonUpworkQualified, 'qualified lead')}).`)
  }

  // ── Qualified opportunities (Upwork jobs + open dossiers) ────────────────
  const byUrgency: Record<Urgency, number> = { critical: 0, high: 0, normal: 0, low: 0 }
  for (const job of openQualifiedJobs) byUrgency[upworkJobUrgency(job)] += 1
  const actionableDossiers = (input.dossiers ?? []).filter(
    (dossier) => !dossier.convertedLeadId && (dossier.status === 'OPEN' || dossier.status === 'QUALIFIED'),
  )
  for (const dossier of actionableDossiers) byUrgency[dossierUrgency(dossier)] += 1
  const topJobs = [...openQualifiedJobs]
    .sort(
      (a, b) =>
        (b.canonicalScore ?? -1) - (a.canonicalScore ?? -1) ||
        (parseTime(b.createdAt) ?? 0) - (parseTime(a.createdAt) ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 5)
    .map((job) => ({
      id: job.id,
      company: job.clientName?.trim() || 'Client not recorded',
      title: job.title,
      urgency: upworkJobUrgency(job),
      href: `/upwork/${job.id}`,
    }))
  const URGENCY_ORDER: Record<Urgency, number> = { critical: 0, high: 1, normal: 2, low: 3 }
  const dossierTop = [...actionableDossiers]
    .sort(
      (a, b) =>
        URGENCY_ORDER[dossierUrgency(a)] - URGENCY_ORDER[dossierUrgency(b)] || a.id.localeCompare(b.id),
    )
    .slice(0, 5)
    .map((dossier) => ({
      id: dossier.id,
      company: dossier.company?.trim() || 'Company not recorded',
      title: dossier.title ?? 'Open opportunity',
      urgency: dossierUrgency(dossier),
      href: `/opportunities/${dossier.id}`,
    }))
  const topOpportunities = [...topJobs, ...dossierTop]
    .sort(
      (a, b) =>
        URGENCY_ORDER[a.urgency] - URGENCY_ORDER[b.urgency] || a.company.localeCompare(b.company),
    )
    .slice(0, 5)

  // ── Funnel: cohort created in the window, furthest stored state ───────────
  const funnel = {
    extracted: windowLeads.length,
    qualified: windowLeads.filter((lead) => isQualifiedLead(lead.canonicalScore)).length,
    contacted: windowLeads.filter((lead) => Boolean(convByLead.get(lead.id)?.lastSentAt)).length,
    replied: windowLeads.filter((lead) => Boolean(convByLead.get(lead.id)?.lastReplyAt)).length,
    won: windowLeads.filter((lead) => Boolean(convByLead.get(lead.id)?.wonAt)).length,
    lost: windowLeads.filter((lead) => Boolean(convByLead.get(lead.id)?.lostAt)).length,
  }

  // ── Sources ───────────────────────────────────────────────────────────────
  const sourceBuckets: Record<OpsSource, { extracted: number; qualified: number; contacted: number; replies: number; won: number; lost: number }> = {
    linkedin: { extracted: 0, qualified: 0, contacted: 0, replies: 0, won: 0, lost: 0 },
    upwork: { extracted: 0, qualified: 0, contacted: 0, replies: 0, won: 0, lost: 0 },
    other: { extracted: 0, qualified: 0, contacted: 0, replies: 0, won: 0, lost: 0 },
  }
  for (const lead of windowLeads) {
    const bucket = sourceBucket(lead.source)
    const row = sourceBuckets[bucket]
    row.extracted += 1
    if (isQualifiedLead(lead.canonicalScore)) row.qualified += 1
    const conv = convByLead.get(lead.id)
    if (conv?.lastSentAt) row.contacted += 1
    if (conv?.lastReplyAt) row.replies += 1
    if (conv?.wonAt) row.won += 1
    if (conv?.lostAt) row.lost += 1
  }
  const sources = (Object.keys(sourceBuckets) as OpsSource[])
    .map((bucket) => {
      const row = sourceBuckets[bucket]
      return {
        source: bucket,
        label: sourceLabel(bucket),
        extracted: row.extracted,
        qualified: row.qualified,
        contacted: row.contacted,
        replies: row.replies,
        winRatePct: winRate(row.won, row.lost),
        href: `/leads?source=${bucket}`,
      }
    })
    .filter((row) => row.extracted > 0 || row.qualified > 0 || row.contacted > 0 || row.replies > 0)
    .sort((a, b) => b.extracted - a.extracted || a.source.localeCompare(b.source))

  // ── Team workload + blockers ─────────────────────────────────────────────
  const trainingAvailable = health.training === 'ok'
  const trainingByRep = new Map<string, ExecutiveTrainingRow[]>()
  for (const row of input.trainingRows) {
    const list = trainingByRep.get(row.repId) ?? []
    list.push(row)
    trainingByRep.set(row.repId, list)
  }
  const readinessByRep = new Map<string, Omit<RepReadiness, 'repId' | 'name'>>()
  for (const rep of input.reps) {
    readinessByRep.set(rep.id, trainingAvailable ? trainingReadiness(trainingByRep.get(rep.id) ?? []) : projectRepReadiness([]))
  }

  const team = input.reps
    .map((rep) => {
      const open = input.tasks.filter((task) => task.assigneeRepId === rep.id)
      const overdue = open.filter((task) => taskIsOverdue(task, nowMs))
      const blockers: string[] = []
      if (overdue.length > 0) blockers.push(`${plural(overdue.length, 'overdue task')}`)
      const waitingOn = [...new Set(open.filter((task) => task.status === 'WAITING' && task.waitingOn).map((task) => task.waitingOn!))].sort()
      for (const reason of waitingOn) blockers.push(`Waiting on ${reason.toLowerCase()}`)
      const transfers = open.filter((task) => Boolean(task.transferRequestedTo))
      if (transfers.length > 0) blockers.push(`${plural(transfers.length, 'transfer request')} pending`)
      const readiness = readinessByRep.get(rep.id)
      return {
        repId: rep.id,
        name: rep.name,
        openTasks: open.length,
        overdue: overdue.length,
        weakTrainingDays: trainingAvailable && readiness ? readiness.weakDays.length : 0,
        blockers,
        href: `/team/${rep.id}`,
      }
    })
    .sort((a, b) => b.openTasks - a.openTasks || b.overdue - a.overdue || a.name.localeCompare(b.name))

  // ── Training readiness ───────────────────────────────────────────────────
  const readinessRows = input.reps
    .map((rep) => {
      const readiness = readinessByRep.get(rep.id)
      return {
        repId: rep.id,
        name: rep.name,
        pct: trainingAvailable && readiness ? readiness.pct : null,
        weakDays: trainingAvailable && readiness ? readiness.weakDays.length : 0,
        href: `/team/${rep.id}`,
      }
    })
    .sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || a.name.localeCompare(b.name))
  const readyPcts = readinessRows.map(({ repId, name, pct, href }) => ({ repId, name, pct, href }))
  const weakest = readinessRows
    .filter((row) => row.pct !== null && row.pct < 100)
    .sort((a, b) => (a.pct ?? 0) - (b.pct ?? 0) || b.weakDays - a.weakDays || a.name.localeCompare(b.name))
    .slice(0, 5)

  // ── Upwork expenditure + outcomes ────────────────────────────────────────
  const appsInWindow = input.upworkApplications.filter((app) => inWindow(app.submittedAt, startMs, endMs))
  const upwork = {
    spendConnects: appsInWindow.reduce((sum, app) => sum + (app.connectsSpent ?? 0) + (app.boostConnects ?? 0), 0),
    outcomes: {
      applied: appsInWindow.length,
      interview: appsInWindow.filter((app) => inWindow(app.interviewAt, startMs, endMs)).length,
      won: appsInWindow.filter((app) => inWindow(app.wonAt, startMs, endMs)).length,
      lost: appsInWindow.filter((app) => inWindow(app.lostAt, startMs, endMs)).length,
    },
    jobsSaved: input.upworkJobs.filter((job) => mapLegacyStatus(job.status ?? 'SAVED') === 'SAVED').length,
    href: '/upwork',
  }

  // ── Operational effectiveness ────────────────────────────────────────────
  const qualifiedUpworkJobs = input.upworkJobs.filter(isQualifiedUpworkJob).length
  const qualifiedOpenLeads = liveLeads.filter(
    (lead) =>
      isQualifiedLead(lead.canonicalScore) &&
      !convByLead.get(lead.id)?.lastSentAt &&
      !convByLead.get(lead.id)?.wonAt &&
      !convByLead.get(lead.id)?.lostAt,
  ).length
  const effectiveness = buildExecutiveEffectiveness({
    windowStartMs: startMs,
    windowEndMs: endMs,
    nowMs,
    funnelEvidence: input.funnelEvidence ?? null,
    openActionable: {
      upworkJobs: openQualifiedJobs.length,
      dossiers: actionableDossiers.length,
      qualifiedLeads: qualifiedOpenLeads,
    },
    outcomes: input.outcomes ?? [],
    actionEvents: input.actionEvents ?? [],
    accountability: input.accountability ?? [],
    reps: input.reps,
    drafts: input.drafts ?? [],
    aiTraces: input.aiTraces ?? [],
    feedback: input.feedback ?? [],
    coachingTasks: input.coachingTasks ?? [],
    upwork: {
      jobsSaved: upwork.jobsSaved,
      connectsSpent: upwork.spendConnects,
      qualifiedJobs: qualifiedUpworkJobs,
      outcomes: upwork.outcomes,
    },
    health: {
      effectiveness: health.effectiveness,
      commitments: health.commitments,
      communication: health.communication,
      aiCost: health.aiCost,
    },
  })

  // ── Decisions needing management attention ───────────────────────────────
  const decisionsNeeded: Array<{ kind: string; subject: string; reason: string; href: string }> = []
  for (const rep of team) {
    if (rep.overdue > 0) {
      decisionsNeeded.push({
        kind: 'OVERDUE_TASKS',
        subject: rep.name,
        reason: `${plural(rep.overdue, 'assigned task')} past due`,
        href: rep.href,
      })
    }
    const adminWaiting = input.tasks.filter((task) => task.assigneeRepId === rep.repId && task.status === 'WAITING' && task.waitingOn === 'ADMIN').length
    if (adminWaiting > 0) {
      decisionsNeeded.push({
        kind: 'TASK_BLOCKED_ADMIN',
        subject: rep.name,
        reason: `${plural(adminWaiting, 'task')} waiting on an admin decision`,
        href: rep.href,
      })
    }
    const transfers = input.tasks.filter((task) => task.assigneeRepId === rep.repId && Boolean(task.transferRequestedTo)).length
    if (transfers > 0) {
      decisionsNeeded.push({
        kind: 'TRANSFER_REQUEST',
        subject: rep.name,
        reason: `${plural(transfers, 'handoff request')} needs approval`,
        href: rep.href,
      })
    }
  }
  const repIds = new Set(input.reps.map((rep) => rep.id))
  const orphanTasks = input.tasks.filter((task) => !repIds.has(task.assigneeRepId))
  if (orphanTasks.length > 0) {
    decisionsNeeded.push({
      kind: 'TASK_UNASSIGNED',
      subject: plural(orphanTasks.length, 'unassigned task'),
      reason: 'Assigned to a rep missing from the directory',
      href: '/admin/people',
    })
  }
  if (trainingAvailable) {
    for (const rep of input.reps) {
      const readiness = readinessByRep.get(rep.id)
      if (readiness && readiness.needsCoaching > 0) {
        decisionsNeeded.push({
          kind: 'TRAINING_COACHING',
          subject: rep.name,
          reason: `${plural(readiness.needsCoaching, 'exercise')} need coaching review`,
          href: '/team/training',
        })
      }
    }
  }
  const unappliedJobs = openQualifiedJobs
    .filter((job) => isUnappliedUpworkJob(job) && !input.upworkApplications.some((app) => app.jobId === job.id))
    .sort((a, b) => (b.canonicalScore ?? -1) - (a.canonicalScore ?? -1) || a.id.localeCompare(b.id))
    .slice(0, 3)
  for (const job of unappliedJobs) {
    decisionsNeeded.push({
      kind: 'QUALIFIED_UPWORK',
      subject: job.title,
      reason: `Qualified (${job.canonicalScore ?? 'verdict apply'}) with no application recorded`,
      href: `/upwork/${job.id}`,
    })
  }
  const uncontactedLeads = windowLeads
    .filter((lead) => isQualifiedLead(lead.canonicalScore) && !convByLead.get(lead.id)?.lastSentAt)
    .sort((a, b) => (b.canonicalScore ?? -1) - (a.canonicalScore ?? -1) || a.id.localeCompare(b.id))
    .slice(0, 3)
  for (const lead of uncontactedLeads) {
    decisionsNeeded.push({
      kind: 'QUALIFIED_LEAD',
      subject: lead.company ?? 'Unknown company',
      reason: `Qualified (${lead.canonicalScore ?? 'score missing'}) with no outreach recorded`,
      href: `/leads/${lead.id}`,
    })
  }
  for (const dossier of actionableDossiers.slice(0, 3)) {
    decisionsNeeded.push({
      kind: 'QUALIFIED_DOSSIER',
      subject: dossier.company?.trim() || 'Opportunity',
      reason: `${dossierUrgency(dossier)} dossier is open and not converted`,
      href: `/opportunities/${dossier.id}`,
    })
  }
  if (input.scoringFeedbackCount && input.scoringFeedbackCount > 0 && health.scoringFeedback === 'ok') {
    decisionsNeeded.push({
      kind: 'SCORING_FEEDBACK',
      subject: 'Scoring feedback',
      reason: `${plural(input.scoringFeedbackCount, 'item')} recorded in this window`,
      href: '/admin/scoring-qa',
    })
  }
  if (input.brainFeedbackCount && input.brainFeedbackCount > 0) {
    decisionsNeeded.push({
      kind: 'BRAIN_FEEDBACK',
      subject: 'Recommendation feedback',
      reason: `${plural(input.brainFeedbackCount, 'feedback item')} recorded in this window`,
      href: '/admin/intelligence',
    })
  }
  if (health.researchRuns === 'ok' && input.researchRuns) {
    const failed = input.researchRuns.filter((run) => run.status === 'failed').slice(0, 3)
    for (const run of failed) {
      decisionsNeeded.push({
        kind: 'RESEARCH_RUN',
        subject: `Research run ${run.id.slice(0, 8)}`,
        reason: 'Run failed and needs a retry decision',
        href: '/content-v2',
      })
    }
  }
  decisionsNeeded.sort(
    (a, b) => (DECISION_RANK[a.kind] ?? 99) - (DECISION_RANK[b.kind] ?? 99) || a.subject.localeCompare(b.subject),
  )

  return {
    generatedAt: end.toISOString(),
    windowDays,
    window: { start: start.toISOString(), end: end.toISOString() },
    health,
    revenue: {
      wonCount,
      lostCount,
      winRatePct: winRate(wonCount, lostCount),
      actualRevenue,
      actualRevenueBasis: commercial.collectedValue > 0 ? 'COLLECTED' : 'NOT_TRACKED',
      actualRevenueLabel: commercial.collectedValue > 0 ? 'Collected revenue' : 'Not tracked',
      pipelineEstimatedValue,
      pipelineBasis,
      unknownReasons,
      wonHref: '/leads?view=won',
      lostHref: '/leads?view=lost',
      pipelineHref: '/upwork',
    },
    commercial,
    effectiveness,
    qualifiedOpportunities: {
      count: openQualifiedJobs.length + actionableDossiers.length,
      byUrgency,
      top: topOpportunities,
      href: '/upwork',
    },
    funnel: {
      ...funnel,
      hrefs: {
        extracted: '/leads',
        qualified: '/leads?sort=score&dir=desc',
        contacted: '/leads?view=new',
        replied: '/leads?view=needs_reply',
        won: '/leads?view=won',
        lost: '/leads?view=lost',
      },
    },
    team,
    sources,
    upwork,
    training: {
      totalReps: input.reps.length,
      readyPcts,
      weakest,
      href: '/team/training',
    },
    decisionsNeeded: decisionsNeeded.slice(0, 10),
  }
}
