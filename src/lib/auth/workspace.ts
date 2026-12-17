import { createServerSupabase } from '@/lib/supabase/server'
import { cache } from 'react'
import { getCurrentUser } from './current'
import { createScoutStore } from '@/lib/store'
import { isDemoMode } from '@/lib/ai/config'
import {
  currentInstant,
  isOrgWorkingDay,
  minutesRemaining as minutesRemainingIn,
  orgDate,
  workdayProgress as workdayProgressAt,
  type OperatingPolicy,
} from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { getInboxCountsForRep } from '@/lib/operations/inbox-counts'


/**
 * Centralized authorization for the Rep Workspace.
 *
 * Single source of truth for:
 * - Which revenue identities a rep is authorized to represent
 * - Whether a specific revenue identity is assigned to the current rep
 * - The full daily workspace context for the current rep
 *
 * Every server endpoint that touches identity-dependent data should
 * go through these helpers. Never trust a client-supplied identity ID
 * without calling assertRevenueIdentityAssignedToRep.
 */

export interface AuthorizedIdentity {
  assignmentId: string
  revenueIdentityId: string
  identityName: string
  title: string | null
  channel: string
  /** Canonical execution channel reference; null for a legacy enum channel. */
  channelId?: string | null
  profileId: string | null
  /** Canonical person key (`profiles.person_id ?? profiles.id`). */
  personId: string | null
  profileUrl: string | null
  status: 'active' | 'archived'
  /** `assigned` = primary ownership; `coverage` = active temporary cover. */
  access: 'assigned' | 'coverage'
  /** When this responsibility started — drives the deterministic NEW state. */
  assignedAt: string | null
}

export interface RepWorkspace {
  repId: string
  repName: string
  orgId: string
  timezone: string
  isWorkingDay: boolean
  identities: AuthorizedIdentity[]
  hasAssignments: boolean
}

/**
 * Get all authorized revenue identities for the current rep.
 * Server-side only. Uses the authenticated session.
 * Works in both demo and supabase modes via the store.
 */
async function resolveAuthorizedIdentities(): Promise<AuthorizedIdentity[]> {
  const store = await createScoutStore()
  // Workable = canonical assignments plus active temporary coverage, so a
  // covering rep can open and generate from the profile they are covering.
  const assigned = await store.listMyWorkableIdentities()

  // Resolve the canonical person for each sender account so progress and
  // coverage group the way the directory does.
  const profileIds = [
    ...new Set(assigned.map((identity) => identity.profileId).filter((id): id is string => Boolean(id))),
  ]
  const personIdByProfile = new Map<string, string>()
  if (profileIds.length > 0) {
    const profileRes = await store
      .getSupabaseClient()
      .from('profiles')
      .select('id, person_id')
      .in('id', profileIds)
    if (profileRes.error) throw profileRes.error
    for (const row of profileRes.data ?? []) {
      personIdByProfile.set(row.id as string, (row.person_id as string | null) ?? (row.id as string))
    }
  }

  return assigned.map((identity) => ({
    assignmentId: identity.assignmentId,
    revenueIdentityId: identity.id,
    identityName: identity.identityName,
    title: identity.title,
    channel: identity.channel,
    channelId: identity.channelId ?? null,
    profileId: identity.profileId,
    personId: identity.profileId ? (personIdByProfile.get(identity.profileId) ?? identity.profileId) : null,
    profileUrl: identity.profileUrl,
    status: identity.status,
    access: identity.access,
    assignedAt: identity.assignedAt ?? null,
  }))
}

export const getAuthorizedIdentities = cache(resolveAuthorizedIdentities)

/**
 * Assert that a specific revenue identity is assigned to the current rep.
 * Returns the authorized identity on success, throws on violation.
 *
 * Use this before any identity-dependent operation.
 */
export async function assertRevenueIdentityAssignedToRep(
  revenueIdentityId: string,
): Promise<AuthorizedIdentity> {
  const identities = await getAuthorizedIdentities()
  const match = identities.find((i) => i.revenueIdentityId === revenueIdentityId)
  if (!match) {
    throw new UnauthorizedError(revenueIdentityId)
  }
  return match
}

/**
 * Check if the given identity is assigned to the current rep (boolean).
 * Non-throwing variant for conditional UI logic.
 */
export async function isRevenueIdentityAssignedToRep(
  revenueIdentityId: string,
): Promise<boolean> {
  const identities = await getAuthorizedIdentities()
  return identities.some((i) => i.revenueIdentityId === revenueIdentityId)
}

/**
 * Get the full workspace context for the current rep.
 * Includes authorized identities and working day info.
 */
async function resolveCurrentRepWorkspace(): Promise<RepWorkspace | null> {
  const user = await getCurrentUser()
  if (!user) return null

  const identities = await getAuthorizedIdentities()
  const policy = await loadOperatingPolicy(user.organization.id)
  const now = currentInstant()

  return {
    repId: user.rep.id,
    repName: user.rep.name,
    orgId: user.organization.id,
    timezone: policy.timezone,
    isWorkingDay: isOrgWorkingDay(policy, orgDate(now, policy.timezone, policy.dailyResetTime)),
    identities,
    hasAssignments: identities.length > 0,
  }
}

export const getCurrentRepWorkspace = cache(resolveCurrentRepWorkspace)

/**
 * Get the daily workspace with targets, accountability, and progress.
 * This is the canonical API response for the rep's Today page.
 * Uses the store layer so it works in both demo and supabase modes.
 */
async function resolveDailyWorkspace(): Promise<{
  rep: { id: string; name: string }
  orgId: string
  isWorkingDay: boolean
  businessDate: string
  timezone: string
  workdayProgress: number
  minutesRemaining: number
  policy: OperatingPolicy
  hasAssignments: boolean
  identities: AuthorizedIdentity[]
  targetSummary: {
    totalTarget: number
    totalCompleted: number
    totalRemaining: number
    overallStatus: 'on_track' | 'at_risk' | 'completed' | 'missed'
    byIdentity: Array<{
      assignmentId: string
      revenueIdentityId: string
      identityName: string
      title: string | null
      channel: string
      channelId?: string | null
      targets: Array<{
        targetId: string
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
      outreachRemaining: number
    }>
  }
  day: {
    totalRemaining: number
    repliesWaiting: number
    followUpsDue: number
    outreachRemaining: number
    isComplete: boolean
  }
}> {
  const user = await getCurrentUser()
  if (!user) {
    throw new Error('Not signed in')
  }

  const store = await createScoutStore()
  const org = user.organization
  const rep = user.rep
  // The business date and workday window come from the organization's clock,
  // never from the server's UTC date or the browser's timezone.
  const policy = await loadOperatingPolicy(org.id)
  const now = currentInstant()
  const businessDate = orgDate(now, policy.timezone, policy.dailyResetTime)
  const workingDay = isOrgWorkingDay(policy, businessDate)
  const identities = await getAuthorizedIdentities()

  if (identities.length === 0) {
    return {
      rep: { id: rep.id, name: rep.name },
      orgId: org.id,
      isWorkingDay: workingDay,
      businessDate,
      timezone: policy.timezone,
      workdayProgress: workdayProgressAt(now, policy, businessDate),
      minutesRemaining: minutesRemainingIn(now, policy, businessDate),
      policy,
      hasAssignments: false,
      identities: [],
      targetSummary: {
        totalTarget: 0,
        totalCompleted: 0,
        totalRemaining: 0,
        overallStatus: 'on_track',
        byIdentity: [],
      },
      day: {
        totalRemaining: 0,
        repliesWaiting: 0,
        followUpsDue: 0,
        outreachRemaining: 0,
        isComplete: false,
      },
    }
  }

  const accountability = await store.getMyTodayAccountability()

  let repliesWaiting = 0
  let followUpsDue = 0
  if (!isDemoMode()) {
    const client = await createServerSupabase()
    // Canonical Inbox authority: the rep-day "mandatory" work is the same
    // waiting_on_rep / follow_up_due truth the Inbox shows.
    const counts = await getInboxCountsForRep(client, {
      orgId: org.id,
      repId: rep.id,
      executableIdentities: identities.map((identity) => ({
        id: identity.revenueIdentityId,
        profileId: identity.profileId,
      })),
      coveredIdentityIds: identities
        .filter((identity) => identity.access === 'coverage')
        .map((identity) => identity.revenueIdentityId),
    }).catch(() => null)
    repliesWaiting = counts?.needsReply ?? 0
    followUpsDue = counts?.followups ?? 0
  }

  const byIdentity = accountability.assignedIdentities.map((ai) => {
    const targets = ai.targets.map((t) => ({
      targetId: t.targetId,
      activityType: t.activityType,
      targetCount: t.targetCount,
      personalTargetCount: t.personalTargetCount ?? t.targetCount,
      completedCount: t.completedCount,
      remaining: t.remaining,
      status: t.status,
      targetable: t.targetable ?? true,
      laneTarget: t.laneTarget ?? t.targetCount,
      allocation: t.allocation ?? null,
      shared: t.shared ?? false,
    }))
    const outreachRemaining = targets
      .filter((t) => t.activityType === 'dm' || t.activityType === 'connection_request')
      .reduce((s, t) => s + t.remaining, 0)
    return {
      assignmentId: ai.assignmentId,
      revenueIdentityId: ai.identity.id,
      identityName: ai.identity.identityName,
      title: ai.identity.title,
      channel: ai.identity.channel,
      channelId: ai.identity.channelId ?? null,
      targets,
      outreachRemaining,
    }
  })

  const outreachRemaining = byIdentity.reduce((sum, ident) => sum + ident.outreachRemaining, 0)

  return {
    rep: { id: rep.id, name: rep.name },
    orgId: org.id,
    isWorkingDay: workingDay,
    businessDate,
    timezone: policy.timezone,
    workdayProgress: workdayProgressAt(now, policy, businessDate),
    minutesRemaining: minutesRemainingIn(now, policy, businessDate),
    policy,
    hasAssignments: true,
    identities,
    targetSummary: {
      totalTarget: accountability.totalTarget,
      totalCompleted: accountability.totalCompleted,
      totalRemaining: accountability.totalRemaining,
      overallStatus: accountability.overallStatus,
      byIdentity,
    },
    day: {
      totalRemaining: accountability.totalRemaining + repliesWaiting + followUpsDue,
      repliesWaiting,
      followUpsDue,
      outreachRemaining,
      isComplete: accountability.totalRemaining === 0 && repliesWaiting === 0 && followUpsDue === 0,
    },
  }
}

export const getDailyWorkspace = cache(resolveDailyWorkspace)

export class UnauthorizedError extends Error {
  constructor(public revenueIdentityId: string) {
    super(`Not authorized to access revenue identity: ${revenueIdentityId}`)
    this.name = 'UnauthorizedError'
  }
}
