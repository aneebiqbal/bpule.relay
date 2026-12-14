/**
 * Manager overview — the 30-second team answer, as pure derivations.
 *
 * Client-safe on purpose: the Today surface filters this in the browser, while
 * the server loader (`load-manager-home.ts`) builds the same shapes from the
 * canonical team-day, team-live, coverage-plan and assigned-task reads. No
 * second status derivation: row status is Manager Home's, coverage status is
 * the coverage engine's, task status is `assigned_tasks`.
 */
import type { TeamDaySummary } from '@/lib/rep-day/team'
import type { CoveragePlan, CoverageStatus } from '@/lib/coverage/engine'
import type { ManagerHomeTeamData } from '@/lib/team/manager-home-summary'
import type { RepStatus } from '@/lib/team/attention-policy'
import { classifyUnifiedTaskTab } from '@/lib/tasks/rank-unified-tasks'
import type { UnifiedTask } from '@/lib/tasks/types'

export type ManagerOverviewFocus =
  | 'all'
  | 'overdue'
  | 'blocked'
  | 'commitments'
  | 'opportunities'
  | 'coverage'
  | 'unassigned'

export interface ManagerOverviewFilter {
  repId: string
  profileId: string
  channel: string
  status: RepStatus | 'ALL'
  focus: ManagerOverviewFocus
}

export const MANAGER_OVERVIEW_FILTER_DEFAULT: ManagerOverviewFilter = {
  repId: 'all',
  profileId: 'all',
  channel: 'all',
  status: 'ALL',
  focus: 'all',
}

export interface ManagerProfileCoverageRow {
  profileId: string
  name: string
  channel: string
  primaryRepId: string | null
  primaryRepName: string | null
  backupRepIds: string[]
  backupRepNames: string[]
  status: CoverageStatus
  gapMinutes: number
}

export interface ManagerRepOverviewRow {
  repId: string
  repName: string
  status: RepStatus
  activeProfile: string | null
  channel: string | null
  primaryProfileId: string | null
  primaryProfile: string | null
  backupProfileIds: string[]
  backupProfiles: string[]
  target: number
  completed: number
  remaining: number
  targetPct: number
  /** Daily target lanes per channel, from the canonical team-live goals. */
  channelTargets: Array<{
    channel: string
    activity: string
    target: number
    completed: number
    remaining: number
  }>
  repliesWaiting: number
  /** Canonical follow-ups due — outstanding client commitments. */
  commitments: number
  /** Follow-ups older than the staleness window (historical backlog). */
  staleFollowups: number
  /** Leads waiting on the client — not yet actionable. */
  waitingOnClient: number
  /** WAITING tasks — blocked activities. */
  blocked: number
  overdue: number
  /** High-priority open leads — commercial opportunities. */
  opportunities: number
  coverageGapProfiles: string[]
  /** Rep-day state machine result; null when the rep is outside team day. */
  dayState?: string | null
  lastActivityAt?: string | null
  exceptionState?: string | null
  hasProfileAssignment?: boolean
  requiredRemaining?: number
  availability?: string | null
  checkInAt?: string | null
  currentWork?: string | null
  qualityFlags?: number
}

export interface ManagerOverview {
  businessDate: string
  isWorkingDay: boolean
  headcount: number
  workingNow: number
  needsAttention: number
  critical: number
  onTrack: number
  profileCount: number
  covered: number
  backupActive: number
  atRisk: number
  uncovered: number
  missingCoverage: number
  targetTotal: number
  targetCompleted: number
  targetRemaining: number
  targetPct: number
  unassigned: number
  overdueTasks: number
  waitingTasks: number
  commitments: number
  /** Follow-ups older than the staleness window (historical backlog). */
  staleFollowUps: number
  /** Commitments a rep can act on now: due, not historical. */
  actionableFollowUps: number
  /** Leads waiting on the client — future, not yet actionable. */
  waitingOnClient: number
  opportunities: number
  meetings: number
  wins: number
  rows: ManagerRepOverviewRow[]
  profiles: ManagerProfileCoverageRow[]
}

/** Profiles the managed team actually works — primary, backup or active seat. */
export function coverageRowsForTeam(
  plan: Pick<CoveragePlan, 'profiles'> | null,
  allowedRepIds: Set<string>,
): ManagerProfileCoverageRow[] {
  if (!plan) return []
  return plan.profiles
    .filter((profile) => {
      if (profile.primaryRepId && allowedRepIds.has(profile.primaryRepId)) return true
      if (profile.backups.some((backup) => allowedRepIds.has(backup.repId))) return true
      return profile.activeOperators.some((operator) => allowedRepIds.has(operator.repId))
    })
    .map((profile) => ({
      profileId: profile.profileId,
      name: profile.name,
      channel: profile.channels[0] ?? 'other',
      primaryRepId: profile.primaryRepId,
      primaryRepName: profile.primaryRepName,
      backupRepIds: profile.backups.map((backup) => backup.repId),
      backupRepNames: profile.backups.map((backup) => backup.name),
      status: profile.status,
      gapMinutes: profile.coverageGaps.reduce((sum, gap) => sum + gap.minutes, 0),
    }))
}

export function deriveManagerOverview(input: {
  data: ManagerHomeTeamData
  teamDay: TeamDaySummary
  coverage: Pick<CoveragePlan, 'profiles'> | null
  allowedRepIds: Set<string>
  waitingByRep?: Map<string, number>
  unassigned?: number
  /** Canonical team-live goals, for the per-channel target lanes. */
  teamLive?: {
    people: Array<{
      repId: string
      goals: Array<{ identityId: string; label: string; target: number; completed: number; remaining: number }>
      identities: Array<{ id: string; channel: string }>
    }>
  }
}): ManagerOverview {
  const profiles = coverageRowsForTeam(input.coverage, input.allowedRepIds)
  const waiting = input.waitingByRep ?? new Map<string, number>()
  const liveByRep = new Map((input.teamLive?.people ?? []).map((person) => [person.repId, person]))
  const rows: ManagerRepOverviewRow[] = input.data.rows.map((row) => {
    const primary = profiles.find((profile) => profile.primaryRepId === row.repId) ?? null
    const backups = profiles.filter((profile) => profile.backupRepIds.includes(row.repId))
    const gaps = profiles.filter(
      (profile) =>
        (profile.primaryRepId === row.repId || profile.backupRepIds.includes(row.repId)) &&
        (profile.status === 'AT_RISK' || profile.status === 'UNCOVERED'),
    )
    const live = liveByRep.get(row.repId)
    const channelByIdentity = new Map((live?.identities ?? []).map((identity) => [identity.id, identity.channel]))
    const channelTargets = (live?.goals ?? []).map((goal) => ({
      channel: channelByIdentity.get(goal.identityId) ?? 'other',
      activity: goal.label,
      target: goal.target,
      completed: goal.completed,
      remaining: goal.remaining,
    }))
    return {
      repId: row.repId,
      repName: row.repName,
      status: row.status,
      activeProfile: row.activeProfile,
      channel: row.channel,
      primaryProfileId: primary?.profileId ?? null,
      primaryProfile: primary?.name ?? null,
      backupProfileIds: backups.map((profile) => profile.profileId),
      backupProfiles: backups.map((profile) => profile.name),
      target: row.totalTarget ?? 0,
      completed: row.completedToday,
      remaining: Math.max(0, (row.totalTarget ?? 0) - row.completedToday),
      targetPct: row.targetPct,
      channelTargets,
      repliesWaiting: row.repliesWaiting,
      commitments: row.followUpsOverdue,
      staleFollowups: row.staleFollowups ?? 0,
      waitingOnClient: row.waitingOnClient ?? 0,
      blocked: waiting.get(row.repId) ?? 0,
      overdue: row.overdueTasks,
      opportunities: row.highPriority,
      coverageGapProfiles: gaps.map((profile) => profile.name),
      dayState: row.dayState,
      lastActivityAt: row.lastActivityAt,
      exceptionState: row.exceptionState,
      hasProfileAssignment: row.hasProfileAssignment ?? false,
      requiredRemaining: row.requiredRemaining ?? 0,
      availability: row.availability ?? null,
      checkInAt: row.checkInAt ?? null,
      currentWork: row.currentWork ?? null,
      qualityFlags: row.qualityFlags ?? 0,
    }
  })

  const targetTotal = rows.reduce((sum, row) => sum + row.target, 0)
  const targetCompleted = rows.reduce((sum, row) => sum + row.completed, 0)
  // Coverage counts use the FULL coverage plan, not the team-filtered rows.
  // Filtering to seated reps first dropped unassigned/uncovered profiles from
  // the denominator, so Today reported 7/7 while Team reported 7/8 — the exact
  // coverage inconsistency this fixes.
  const coveragePopulation = input.coverage?.profiles ?? profiles
  const countStatus = (status: CoverageStatus) =>
    coveragePopulation.filter((profile) => profile.status === status).length
  const covered = countStatus('COVERED')
  const backupActive = countStatus('BACKUP_ACTIVE')
  const atRisk = countStatus('AT_RISK')
  const uncovered = countStatus('UNCOVERED')

  return {
    businessDate: input.teamDay.businessDate,
    isWorkingDay: input.teamDay.isWorkingDay,
    headcount: input.data.memberCount,
    workingNow: input.teamDay.counts.ACTIVE + input.teamDay.counts.READY_TO_CLOSE,
    needsAttention: input.data.needsAttentionCount,
    critical: rows.filter((row) => row.status === 'Critical').length,
    onTrack: rows.filter((row) => row.status === 'On track').length,
    profileCount: coveragePopulation.length,
    covered,
    backupActive,
    atRisk,
    uncovered,
    missingCoverage: atRisk + uncovered,
    targetTotal,
    targetCompleted,
    targetRemaining: Math.max(0, targetTotal - targetCompleted),
    targetPct: targetTotal > 0 ? Math.round((targetCompleted / targetTotal) * 100) : 0,
    unassigned: input.unassigned ?? 0,
    overdueTasks: rows.reduce((sum, row) => sum + row.overdue, 0),
    waitingTasks: rows.reduce((sum, row) => sum + row.blocked, 0),
    commitments: input.data.metrics.followUpsOverdue,
    staleFollowUps: rows.reduce((sum, row) => sum + (row.staleFollowups ?? 0), 0),
    actionableFollowUps: Math.max(0, rows.reduce((sum, row) => sum + row.commitments, 0) - rows.reduce((sum, row) => sum + (row.staleFollowups ?? 0), 0)),
    waitingOnClient: rows.reduce((sum, row) => sum + (row.waitingOnClient ?? 0), 0),
    opportunities: input.data.metrics.highPriority,
    meetings: input.data.metrics.meetings,
    wins: input.data.metrics.wins,
    rows,
    profiles,
  }
}

export function filterManagerOverview(
  overview: ManagerOverview,
  filter: ManagerOverviewFilter,
): { rows: ManagerRepOverviewRow[]; profiles: ManagerProfileCoverageRow[] } {
  const rows = overview.rows.filter((row) => {
    if (filter.repId !== 'all' && row.repId !== filter.repId) return false
    if (filter.status !== 'ALL' && row.status !== filter.status) return false
    if (filter.channel !== 'all' && row.channel !== filter.channel) return false
    if (
      filter.profileId !== 'all' &&
      row.primaryProfileId !== filter.profileId &&
      !row.backupProfileIds.includes(filter.profileId)
    ) {
      return false
    }
    switch (filter.focus) {
      case 'overdue':
        return row.overdue > 0
      case 'blocked':
        return row.blocked > 0
      case 'commitments':
        return row.commitments > 0
      case 'opportunities':
        return row.opportunities > 0
      case 'coverage':
        return row.coverageGapProfiles.length > 0
      case 'unassigned':
        return row.activeProfile == null
      default:
        return true
    }
  })

  const profiles = overview.profiles.filter((profile) => {
    if (filter.profileId !== 'all' && profile.profileId !== filter.profileId) return false
    if (filter.channel !== 'all' && profile.channel !== filter.channel) return false
    if (
      filter.repId !== 'all' &&
      profile.primaryRepId !== filter.repId &&
      !profile.backupRepIds.includes(filter.repId)
    ) {
      return false
    }
    return true
  })

  return { rows, profiles }
}

/** Task filter for the direct-action queue. Focus maps to a canonical tab. */
export function filterManagerTasks(
  tasks: UnifiedTask[],
  filter: ManagerOverviewFilter,
  options: { now?: number; assigneeIds?: Set<string>; gapProfileIds?: Set<string> } = {},
): UnifiedTask[] {
  const now = options.now ?? Date.now()
  return tasks.filter((task) => {
    if (filter.repId !== 'all' && task.assigneeRepId !== filter.repId) return false
    if (filter.profileId !== 'all' && task.profileId !== filter.profileId) return false
    if (filter.channel !== 'all' && task.channel !== filter.channel) return false
    switch (filter.focus) {
      case 'overdue':
        return classifyUnifiedTaskTab(task, now) === 'overdue'
      case 'blocked':
        return task.status === 'WAITING'
      case 'commitments':
        return task.kind === 'FOLLOW_UP'
      case 'opportunities':
        return task.priority === 'HIGH' || task.priority === 'CRITICAL'
      case 'coverage':
        return task.profileId != null && Boolean(options.gapProfileIds?.has(task.profileId))
      case 'unassigned':
        return Boolean(options.assigneeIds && !options.assigneeIds.has(task.assigneeRepId))
      default:
        return true
    }
  })
}
