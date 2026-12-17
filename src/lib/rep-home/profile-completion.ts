import type { ActivityType } from '@/lib/domain/types'
import type { AuthorizedIdentity } from '@/lib/auth/workspace'
import type { WarningThresholds } from '@/lib/org-clock'
import { activityLabel } from '@/lib/accountability/default-targets'
import { channelLabel } from '@/lib/profiles/channel'
import { computePace } from '@/lib/rep-day/pacing'

/**
 * Per-profile daily completion, derived from the canonical targets and
 * accountability rows the rep-day OS already reads.
 *
 * A profile is a `profiles` row; its channel identities are the assigned
 * `revenue_identities` that point at it. Completion is the sum of those
 * identities' targets. Status comes from the canonical pacing function, never
 * a new score.
 */

export type ProfileCompletionStatus = 'COMPLETE' | 'ON_TRACK' | 'BEHIND' | 'AT_RISK' | 'NOT_STARTED'

export interface ProfileTodayTarget {
  activityType: ActivityType
  label: string
  targetCount: number
  completedCount: number
  /** This rep's allocated share of the lane; 0 when SHARED. */
  allocatedTarget: number
  /** The profile's total for this lane across EVERY operator. */
  profileCompletedCount: number
  remaining: number
}

export interface ProfileToday {
  profileId: string
  name: string
  title: string | null
  channels: string[]
  /** Registry-resolved channel names, parallel to `channels`. */
  channelNames: string[]
  identityIds: string[]
  targetCount: number
  completedCount: number
  /** The profile's total across EVERY operator, not just this rep. */
  profileCompletedCount: number
  remaining: number
  /** This rep's expected share when the lane is ALLOCATED; 0 when SHARED. */
  allocatedTarget: number
  /**
   * Canonical personal expectation: the rep's allocation, or the solo lane
   * target. 0 when the lane is shared and unallocated — the rep was never
   * assigned that work, so it is not theirs to be behind on.
   */
  personalTarget?: number
  /** Account-wide lane target with no personal allocation. */
  sharedLane?: boolean
  status: ProfileCompletionStatus | null
  targets: ProfileTodayTarget[]
  /** Earliest responsibility start for the person — the NEW signal. */
  assignedAt: string | null
}

/** Null when there is no target to be behind on — unknown is not zero. */
export function profileCompletionStatus(
  targetCount: number,
  completedCount: number,
  workdayProgress: number,
  thresholds: WarningThresholds,
): ProfileCompletionStatus | null {
  if (targetCount <= 0) return null
  if (completedCount >= targetCount) return 'COMPLETE'

  const pace = computePace({
    workdayProgress,
    commitmentProgress: completedCount / targetCount,
    mandatoryRemaining: 0,
    exceptionApproved: false,
    thresholds,
  })

  switch (pace.band) {
    case 'complete':
      return 'COMPLETE'
    case 'on_pace':
      return 'ON_TRACK'
    case 'behind':
      return 'BEHIND'
    case 'materially_behind':
      return 'AT_RISK'
    case 'not_started':
      return 'NOT_STARTED'
    case 'waived':
      return 'ON_TRACK'
  }
}

export interface ProfileWarning {
  id: string
  message: string
  tone: 'info' | 'warning' | 'danger'
}

/**
 * Operational warnings from canonical facts only — remaining work, unanswered
 * replies, due follow-ups, and profiles that have not been started.
 */
export function buildProfileWarnings(
  profiles: ProfileToday[],
  day: { repliesWaiting: number; followUpsDue: number; isComplete: boolean },
): ProfileWarning[] {
  if (day.isComplete) {
    return [{ id: 'complete', message: "Today's work is complete.", tone: 'info' }]
  }

  const warnings: ProfileWarning[] = []
  if (day.repliesWaiting > 0) {
    warnings.push({
      id: 'replies-waiting',
      message: `${day.repliesWaiting} ${day.repliesWaiting === 1 ? 'reply has' : 'replies have'} waited for an answer today.`,
      tone: 'warning',
    })
  }
  if (day.followUpsDue > 0) {
    warnings.push({
      id: 'followups-due',
      message: `${day.followUpsDue} follow-up${day.followUpsDue === 1 ? '' : 's'} due.`,
      tone: 'warning',
    })
  }

  for (const profile of profiles) {
    // A shared, unallocated lane is not this rep's commitment; never warn that
    // they are behind on work they were never assigned.
    const personal = profile.personalTarget ?? profile.targetCount
    if (personal === 0) continue
    if (profile.completedCount === 0) {
      warnings.push({
        id: `not-started-${profile.profileId}`,
        message: `${profile.name} has not been started today.`,
        tone: 'warning',
      })
    } else if (profile.remaining > 0 && (profile.status === 'BEHIND' || profile.status === 'AT_RISK')) {
      warnings.push({
        id: `behind-${profile.profileId}`,
        message: `${profile.name} has ${profile.remaining} remaining.`,
        tone: profile.status === 'AT_RISK' ? 'danger' : 'warning',
      })
    }
  }

  return warnings
}

export function buildProfilesToday(
  identities: AuthorizedIdentity[],
  byIdentity: Array<{
    revenueIdentityId: string
    identityName: string
    title: string | null
    channel: string
    /** Canonical execution channel reference; null for a legacy enum channel. */
    channelId?: string | null
    targets: Array<{
      activityType: string
      targetCount: number
      /** Canonical personal expectation from the store; falls back to the lane. */
      personalTargetCount?: number
      completedCount: number
      remaining: number
    }>
  }>,
  workdayProgress: number,
  thresholds: WarningThresholds,
  /** identityId → every operator's combined completion. Defaults to the rep's own. */
  profileTotals?: Map<string, number>,
  /** `${identityId}:${activityType}` → every operator's combined completion. */
  profileTotalsByActivity?: Map<string, number>,
  /** `${identityId}:${activityType}` → this rep's allocated share. */
  allocationsByRep?: Map<string, number>,
  /** Canonical display labels from the catalog; falls back to legacy labels. */
  activityLabels?: Record<string, string>,
  /** Canonical channel id/slug → configured name; falls back to legacy labels. */
  channelLabels?: Record<string, string>,
): ProfileToday[] {
  // Group by the canonical person, not the sender account: a person who sells
  // on two channels must see one card whose total is the sum of both lanes.
  const profileIdByIdentity = new Map(
    identities.map((i) => [i.revenueIdentityId, i.personId ?? i.profileId]),
  )
  const grouped = new Map<string, ProfileToday>()

  for (const row of byIdentity) {
    // An identity with no linked profile is its own profile key.
    const profileId = profileIdByIdentity.get(row.revenueIdentityId) ?? row.revenueIdentityId
    let entry = grouped.get(profileId)
    if (!entry) {
      entry = {
        profileId,
        name: row.identityName,
        title: row.title,
        channels: [],
        channelNames: [],
        identityIds: [],
        targetCount: 0,
        completedCount: 0,
        profileCompletedCount: 0,
        remaining: 0,
        allocatedTarget: 0,
        personalTarget: 0,
        status: null,
        targets: [],
        assignedAt: null,
      }
      grouped.set(profileId, entry)
    }
    const assignedAt = identities
      .filter((identity) => identity.revenueIdentityId === row.revenueIdentityId)
      .map((identity) => identity.assignedAt)
      .filter((value): value is string => Boolean(value))
      .sort()[0]
    if (assignedAt && (!entry.assignedAt || assignedAt < entry.assignedAt)) entry.assignedAt = assignedAt
    if (!entry.channels.includes(row.channel)) entry.channels.push(row.channel)
    const channelName = channelLabels?.[row.channelId ?? row.channel] ?? channelLabel(row.channel)
    if (!entry.channelNames.includes(channelName)) entry.channelNames.push(channelName)
    if (!entry.identityIds.includes(row.revenueIdentityId)) entry.identityIds.push(row.revenueIdentityId)
    entry.targetCount += row.targets.reduce((sum, t) => sum + t.targetCount, 0)
    entry.completedCount += row.targets.reduce((sum, t) => sum + t.completedCount, 0)
    entry.profileCompletedCount += profileTotals?.get(row.revenueIdentityId)
      ?? row.targets.reduce((sum, t) => sum + t.completedCount, 0)
    for (const target of row.targets) {
      const activityType = target.activityType as ActivityType
      const allocated = allocationsByRep?.get(`${row.revenueIdentityId}:${target.activityType}`) ?? 0
      entry.allocatedTarget += allocated
      // The store already resolved allocation-vs-solo-lane; reuse it rather
      // than recomputing a second rule here.
      entry.personalTarget = (entry.personalTarget ?? 0) + (target.personalTargetCount ?? target.targetCount)
      entry.targets.push({
        activityType,
        label: activityLabels?.[target.activityType] ?? activityLabel(activityType),
        targetCount: target.targetCount,
        completedCount: target.completedCount,
        allocatedTarget: allocated,
        profileCompletedCount:
          profileTotalsByActivity?.get(`${row.revenueIdentityId}:${activityType}`)
          ?? profileTotals?.get(row.revenueIdentityId)
          ?? target.completedCount,
        remaining: target.remaining,
      })
    }
  }

  for (const entry of grouped.values()) {
    // Personal commitment decides remaining and status. A shared, unallocated
    // lane has no personal target, so the rep cannot be "behind" on it; the
    // account-wide plan stays visible through targetCount/profileCompletedCount.
    const personalTarget = entry.personalTarget ?? 0
    entry.sharedLane = personalTarget === 0 && entry.targetCount > 0
    entry.remaining = Math.max(0, personalTarget - entry.completedCount)
    entry.status = profileCompletionStatus(
      personalTarget,
      entry.completedCount,
      workdayProgress,
      thresholds,
    )
  }

  return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name))
}
