import type { CommandCenterData } from '@/lib/team/command-center'
import type { PeopleDirectory, PeopleRow } from '@/lib/operations/people'
import type { OrganizationDailySummary } from '@/lib/execution/accountability'
import { lanePersonalTarget } from '@/lib/execution/accountability'
import { computeCapacity, type CapacityPlan } from '@/lib/execution/capacity'
import type { CoverageStatus } from '@/lib/coverage/engine'
import type { AvailabilityState } from '@/lib/coverage/engine'

/**
 * Admin Team Command Center — one row per rep, merged from the canonical
 * contracts the rest of the product already uses.
 *
 * No second ledger: credited work comes from the daily accountability summary,
 * personal targets from `lanePersonalTarget` (solo lanes + allocations), effort
 * from the execution catalog, capacity from `rep_capacity_settings`. Nothing
 * here is recomputed from raw events.
 */

export interface AdminTeamCommandProfile {
  profileId: string
  profileName: string
  role: 'PRIMARY' | 'OPERATOR' | 'BACKUP'
  channels: string[]
  /** Lane requirement for the profile (counted once, never per operator). */
  target: number
  completed: number
  remaining: number
  /** This rep's credited contribution today. */
  contribution: number
  /** Explicit allocation, or null on a shared/solo lane. */
  allocation: number | null
  /** Lane pace for this profile (on_track/behind/at_risk/complete/no_plan). */
  status: string | null
  coverage: CoverageStatus | null
}

export interface AdminTeamCommandRow {
  repId: string
  repName: string
  roleLabel: string
  status: string
  availability: AvailabilityState | null
  dayState: string | null
  profiles: AdminTeamCommandProfile[]
  primaryCount: number
  operatorCount: number
  backupCount: number
  identityCount: number
  /** Personal expectation: solo lanes + explicit allocations. */
  assigned: number
  /** Credited completion today. */
  completed: number
  remaining: number
  /** Lanes this rep works that carry no explicit allocation for anyone. */
  sharedTarget: number
  repliesWaiting: number
  followUpsOverdue: number
  highPriority: number
  openLeads: number
  overdueTasks: number
  actionsToday: number
  pipelineCreated: number
  meetings: number
  wins: number
  upworkIdentities: number
  availableMinutes: number | null
  plannedMinutes: number
  utilizationPct: number | null
  capacityStatus: 'available' | 'near_capacity' | 'overloaded' | 'not_configured'
  overloadMinutes: number
  checkInAt: string | null
  closedAt: string | null
  lastActivityAt: string | null
  minutesRemaining: number | null
  warnings: string[]
  blockers: string[]
  pendingApprovals: string[]
}

export interface AdminTeamCommandSummary {
  reps: number
  assigned: number
  completed: number
  remaining: number
  overdue: number
  /** Organization requirement with no personal share — never mixed into a rep. */
  unallocated: number
  capacity: { available: number; near_capacity: number; overloaded: number; not_configured: number }
  noAssignments: number
  attention: number
}

export interface AdminTeamCommandDashboard {
  businessDate: string
  timezone: string
  isWorkingDay: boolean
  summary: AdminTeamCommandSummary
  rows: AdminTeamCommandRow[]
}

export interface AdminTeamCommandInput {
  data: CommandCenterData
  capacityByRep: Record<string, number | null>
  /** Canonical activity key → effective effort minutes. */
  effortByActivity: Record<string, number>
}

const EMPTY_CAPACITY = { available: 0, near_capacity: 0, overloaded: 0, not_configured: 0 }

function capacityFor(
  repId: string,
  accountability: OrganizationDailySummary | null,
  capacityByRep: Record<string, number | null>,
  effortByActivity: Record<string, number>,
): Pick<AdminTeamCommandRow, 'plannedMinutes' | 'availableMinutes' | 'utilizationPct' | 'capacityStatus' | 'overloadMinutes'> {
  const activities =
    accountability?.lanes
      .filter((lane) => lane.seats.includes(repId))
      .map((lane) => ({
        key: lane.activityType,
        units: lanePersonalTarget(lane, repId),
        effortMinutes: effortByActivity[lane.activityType] ?? 0,
      }))
      .filter((activity) => activity.units > 0) ?? []
  const plannedMinutes = activities.reduce(
    (sum, activity) => sum + activity.units * activity.effortMinutes,
    0,
  )
  const availableMinutes = capacityByRep[repId] ?? null
  if (availableMinutes === null) {
    return {
      plannedMinutes,
      availableMinutes: null,
      utilizationPct: null,
      capacityStatus: 'not_configured',
      overloadMinutes: 0,
    }
  }
  const plan: CapacityPlan = computeCapacity({ availableMinutes, activities })
  return {
    plannedMinutes: plan.plannedMinutes,
    availableMinutes: plan.availableMinutes,
    utilizationPct: plan.availableMinutes > 0 ? Math.round(plan.utilization * 100) : null,
    capacityStatus: plan.band === 'no_capacity' ? 'not_configured' : plan.band,
    overloadMinutes: plan.overloadMinutes,
  }
}

/** Merge the canonical inputs into one rep row. Exposed for unit tests. */
export function buildAdminTeamCommand(input: AdminTeamCommandInput): AdminTeamCommandDashboard {
  const { data, capacityByRep, effortByActivity } = input
  const accountability = data.accountability
  const directory: PeopleDirectory = data.directory

  const dayByRep = new Map(data.matrix.map((row) => [row.repId, row]))
  const teamByRep = new Map(data.team.reps.map((row) => [row.repId, row]))
  const directoryByRep = new Map(directory.rows.map((row) => [row.repId, row]))
  const summaryByRep = new Map((accountability?.reps ?? []).map((row) => [row.repId, row]))
  const coverageByProfile = new Map(data.coverage.profiles.map((profile) => [profile.profileId, profile]))
  const approvalsByRep = new Map<string, string[]>()
  for (const item of data.coverage.requiresApproval) {
    const list = approvalsByRep.get(item.toRepId) ?? []
    list.push(`${item.profileName}: ${item.reason}`)
    approvalsByRep.set(item.toRepId, list)
  }

  const repIds = [
    ...new Set([...directory.rows.map((row) => row.repId), ...data.matrix.map((row) => row.repId)]),
  ]

  const rows: AdminTeamCommandRow[] = repIds.map((repId) => {
    const directoryRow: PeopleRow | undefined = directoryByRep.get(repId)
    const matrix = dayByRep.get(repId)
    const summary = summaryByRep.get(repId)

    const profiles: AdminTeamCommandProfile[] = (matrix?.assignments ?? []).map((assignment) => ({
      profileId: assignment.profileId,
      profileName: assignment.profileName,
      role: assignment.role,
      channels: assignment.channels,
      target: assignment.target,
      completed: assignment.completed,
      remaining: assignment.remaining,
      contribution: assignment.contribution,
      allocation: assignment.allocation,
      status: assignment.status,
      coverage: coverageByProfile.get(assignment.profileId)?.status ?? null,
    }))

    const warnings: string[] = []
    if (directoryRow && directoryRow.overdueTasks > 0) warnings.push(`${directoryRow.overdueTasks} overdue task${directoryRow.overdueTasks === 1 ? '' : 's'}`)
    if (directoryRow && directoryRow.repliesWaiting > 0) warnings.push(`${directoryRow.repliesWaiting} repl${directoryRow.repliesWaiting === 1 ? 'y' : 'ies'} waiting`)
    if (directoryRow && directoryRow.followUpsOverdue > 0) warnings.push(`${directoryRow.followUpsOverdue} follow-up${directoryRow.followUpsOverdue === 1 ? '' : 's'} due`)
    for (const profile of profiles) {
      if (profile.coverage === 'UNCOVERED') warnings.push(`${profile.profileName} uncovered`)
      else if (profile.coverage === 'AT_RISK') warnings.push(`${profile.profileName} at risk`)
    }
    const behind = profiles.filter((profile) => profile.target > 0 && profile.status === 'behind')
    for (const profile of behind) warnings.push(`${profile.profileName} behind target`)

    const blockers = profiles
      .filter((profile) => profile.coverage === 'UNCOVERED' || profile.coverage === 'AT_RISK')
      .map((profile) => `${profile.profileName} ${profile.coverage === 'UNCOVERED' ? 'uncovered' : 'at risk'}`)
    const pendingApprovals = approvalsByRep.get(repId) ?? []

    const capacity = capacityFor(repId, accountability, capacityByRep, effortByActivity)
    if (capacity.capacityStatus === 'overloaded') warnings.push(`Overloaded by ${capacity.overloadMinutes} min`)

    return {
      repId,
      repName: directoryRow?.repName ?? matrix?.repName ?? 'Unknown',
      roleLabel: directoryRow?.roleLabel ?? 'Rep',
      status: directoryRow?.status ?? 'On track',
      availability: directoryRow?.availability ?? null,
      dayState: directoryRow?.dayState ?? null,
      profiles,
      primaryCount: profiles.filter((profile) => profile.role === 'PRIMARY').length,
      operatorCount: profiles.filter((profile) => profile.role === 'OPERATOR').length,
      backupCount: profiles.filter((profile) => profile.role === 'BACKUP').length,
      identityCount: directoryRow?.responsibilities.length ?? 0,
      assigned: summary?.assigned ?? profiles.reduce((sum, profile) => sum + (profile.allocation ?? 0), 0),
      completed: summary?.completed ?? directoryRow?.completedToday ?? 0,
      remaining: summary?.remaining ?? Math.max(0, profiles.reduce((sum, profile) => sum + profile.remaining, 0)),
      sharedTarget: summary?.sharedTarget ?? 0,
      repliesWaiting: directoryRow?.repliesWaiting ?? 0,
      followUpsOverdue: directoryRow?.followUpsOverdue ?? 0,
      highPriority: directoryRow?.highPriority ?? 0,
      openLeads: directoryRow?.openLeads ?? 0,
      overdueTasks: directoryRow?.overdueTasks ?? 0,
      actionsToday: teamByRep.get(repId)?.actionsToday ?? directoryRow?.completedToday ?? 0,
      pipelineCreated: teamByRep.get(repId)?.pipelineCreated ?? 0,
      meetings: directoryRow?.meetings ?? 0,
      wins: directoryRow?.wins ?? 0,
      upworkIdentities: (directoryRow?.responsibilities ?? []).filter((row) =>
        row.channels.includes('upwork'),
      ).length,
      ...capacity,
      checkInAt: teamByRep.get(repId)?.checkInAt ?? null,
      closedAt: teamByRep.get(repId)?.closedAt ?? null,
      lastActivityAt: directoryRow?.lastActivityAt ?? teamByRep.get(repId)?.lastActivityAt ?? null,
      minutesRemaining: teamByRep.get(repId)?.minutesRemaining ?? null,
      warnings,
      blockers,
      pendingApprovals,
    }
  })

  const capacity = { ...EMPTY_CAPACITY }
  for (const row of rows) capacity[row.capacityStatus] += 1

  return {
    businessDate: data.businessDate,
    timezone: data.timezone,
    isWorkingDay: data.isWorkingDay,
    summary: {
      reps: rows.length,
      assigned: rows.reduce((sum, row) => sum + row.assigned, 0),
      completed: rows.reduce((sum, row) => sum + row.completed, 0),
      remaining: rows.reduce((sum, row) => sum + row.remaining, 0),
      overdue: rows.reduce((sum, row) => sum + row.overdueTasks, 0),
      unallocated: accountability?.unallocated ?? 0,
      capacity,
      noAssignments: rows.filter((row) => row.profiles.length === 0).length,
      attention: rows.filter((row) => row.status !== 'On track' || row.warnings.length > 0 || row.blockers.length > 0).length,
    },
    rows,
  }
}
