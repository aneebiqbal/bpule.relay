import { channelLabel } from '@/lib/profiles/channel'

/**
 * Rep Today — the assigned-work lane projection.
 *
 * One lane per (channel identity, activity requirement). Every number is the
 * canonical `daily_target_plans` + `daily_accountability` figure the dashboard
 * already renders in its headline total, so the lanes can never disagree with
 * the "Required activities" KPI. Nothing is recalculated here.
 *
 * A lane is the rep's work only when the canonical personal-expectation rule
 * gives it one (`personalTargetCount > 0`): an explicit allocation, or a solo
 * lane. Shared, unallocated lanes are deliberately absent — they are not this
 * rep's requirement to be behind on.
 */

export interface AssignedLaneRow {
  revenueIdentityId: string
  identityName: string
  channel: string
  /** Canonical execution channel reference; wins over `channel` for naming. */
  channelId?: string | null
  personId?: string | null
  personName?: string | null
  targets: Array<{
    activityType: string
    targetCount: number
    personalTargetCount: number
    completedCount: number
    remaining: number
    status: string
    targetable?: boolean
    laneTarget?: number
    allocation?: number | null
    shared?: boolean
  }>
}

export interface AssignedLane {
  identityId: string
  identityName: string
  channel: string
  /** Stable channel key: the canonical id when configured, else the enum. */
  channelKey: string
  channelName: string
  /** Grouping key for the profile (person) filter. */
  profileKey: string
  profileName: string
  activityType: string
  label: string
  /** The rep's requirement for this lane. */
  assigned: number
  completed: number
  remaining: number
  overCompleted: number
  status: string
}

export interface AssignedLaneGroup {
  key: string
  title: string
  subtitle: string
  lanes: AssignedLane[]
  assigned: number
  completed: number
  remaining: number
  overCompleted: number
}

export interface AssignedLaneFilter {
  profileId: string | null
  channel: string | null
}

export type AssignedLaneGrouping = 'channel' | 'profile'

/** Why an authorized lane carries no personal expectation. */
export type SharedLaneReason =
  | 'shared_requirement'
  | 'unallocated'
  | 'paused'
  | 'tracked_only'
  | 'no_target'

export const SHARED_LANE_REASON_LABELS: Record<SharedLaneReason, string> = {
  shared_requirement: 'Shared executable requirement',
  unallocated: 'Requirement with no personal allocation',
  paused: 'Paused · no applicable target today',
  tracked_only: 'Tracked only · not a requirement',
  no_target: 'No applicable target',
}

export interface AssignedSharedLane extends AssignedLane {
  reason: SharedLaneReason
  reasonLabel: string
}

export interface AssignedLanesResult {
  lanes: AssignedLane[]
  /** Authorized lanes with no personal expectation, shown separately. */
  shared: AssignedSharedLane[]
  groups: AssignedLaneGroup[]
  profiles: Array<{ id: string; name: string }>
  channels: Array<{ id: string; name: string }>
  totals: {
    assigned: number
    completed: number
    remaining: number
    overCompleted: number
    laneCount: number
    profileCount: number
    channelCount: number
    sharedCount: number
  }
}

export const NO_ASSIGNED_LANE_FILTER: AssignedLaneFilter = { profileId: null, channel: null }

function profileKeyOf(row: AssignedLaneRow): string {
  return row.personId ?? row.revenueIdentityId
}

function profileNameOf(row: AssignedLaneRow): string {
  return row.personName ?? row.identityName
}

export function buildAssignedLanes(
  rows: readonly AssignedLaneRow[],
  labels: Readonly<Record<string, string>>,
  filter: AssignedLaneFilter = NO_ASSIGNED_LANE_FILTER,
  grouping: AssignedLaneGrouping = 'channel',
  channelLabels: Readonly<Record<string, string>> = {},
): AssignedLanesResult {
  const lanes: AssignedLane[] = []
  const shared: AssignedSharedLane[] = []
  for (const row of rows) {
    const profileKey = profileKeyOf(row)
    const channelKey = row.channelId ?? row.channel
    if (filter.profileId && filter.profileId !== profileKey) continue
    if (filter.channel && filter.channel !== channelKey) continue

    for (const target of row.targets) {
      const base = {
        identityId: row.revenueIdentityId,
        identityName: row.identityName,
        channel: row.channel,
        channelKey,
        channelName: channelLabels[channelKey] ?? channelLabel(row.channel),
        profileKey,
        profileName: profileNameOf(row),
        activityType: target.activityType,
        label: labels[target.activityType] ?? target.activityType,
        assigned: target.personalTargetCount,
        completed: target.completedCount,
        remaining: Math.max(0, target.personalTargetCount - target.completedCount),
        overCompleted: Math.max(0, target.completedCount - target.personalTargetCount),
        status: target.status,
      }

      // A lane with a personal expectation is this rep's work. Everything else
      // is reported separately — never silently dropped and never presented as
      // a personal target.
      if (target.personalTargetCount > 0) {
        lanes.push(base)
        continue
      }
      const reason = sharedReasonFor(target)
      shared.push({
        ...base,
        assigned: target.laneTarget ?? target.targetCount,
        remaining: Math.max(0, (target.laneTarget ?? target.targetCount) - target.completedCount),
        reason,
        reasonLabel: SHARED_LANE_REASON_LABELS[reason],
      })
    }
  }

  const groups = groupLanes(lanes, grouping)
  const profiles = uniqueKeys(lanes.map((lane) => ({ id: lane.profileKey, name: lane.profileName })))
  const channels = uniqueKeys(lanes.map((lane) => ({ id: lane.channelKey, name: lane.channelName })))

  return {
    lanes,
    shared,
    groups,
    profiles,
    channels,
    totals: {
      assigned: sum(lanes, (lane) => lane.assigned),
      completed: sum(lanes, (lane) => lane.completed),
      remaining: sum(lanes, (lane) => lane.remaining),
      overCompleted: sum(lanes, (lane) => lane.overCompleted),
      laneCount: lanes.length,
      profileCount: profiles.length,
      channelCount: channels.length,
      sharedCount: shared.length,
    },
  }
}

function sharedReasonFor(target: {
  targetable?: boolean
  laneTarget?: number
  targetCount?: number
  allocation?: number | null
  shared?: boolean
}): SharedLaneReason {
  if (target.targetable === false) return 'tracked_only'
  if (target.shared && target.allocation == null) return 'shared_requirement'
  if (target.allocation === 0) return 'unallocated'
  if ((target.laneTarget ?? target.targetCount ?? 0) === 0) return 'paused'
  return 'no_target'
}

function groupLanes(lanes: readonly AssignedLane[], grouping: AssignedLaneGrouping): AssignedLaneGroup[] {
  const byKey = new Map<string, AssignedLane[]>()
  for (const lane of lanes) {
    const key = grouping === 'channel' ? lane.channelKey : lane.profileKey
    const list = byKey.get(key) ?? []
    list.push(lane)
    byKey.set(key, list)
  }

  return [...byKey.entries()].map(([key, groupLanes]) => {
    const first = groupLanes[0]
    const title = grouping === 'channel' ? first.channelName : first.profileName
    const subtitle =
      grouping === 'channel'
        ? `${new Set(groupLanes.map((lane) => lane.profileKey)).size} profile${
            new Set(groupLanes.map((lane) => lane.profileKey)).size === 1 ? '' : 's'
          }`
        : [...new Set(groupLanes.map((lane) => lane.channelName))].join(' · ')
    return {
      key,
      title,
      subtitle,
      lanes: groupLanes,
      assigned: sum(groupLanes, (lane) => lane.assigned),
      completed: sum(groupLanes, (lane) => lane.completed),
      remaining: sum(groupLanes, (lane) => lane.remaining),
      overCompleted: sum(groupLanes, (lane) => lane.overCompleted),
    }
  })
}

function sum(rows: readonly AssignedLane[], select: (lane: AssignedLane) => number): number {
  return rows.reduce((total, row) => total + select(row), 0)
}

function uniqueKeys(values: Array<{ id: string; name: string }>): Array<{ id: string; name: string }> {
  const seen = new Map<string, string>()
  for (const value of values) seen.set(value.id, value.name)
  return [...seen.entries()].map(([id, name]) => ({ id, name }))
}
