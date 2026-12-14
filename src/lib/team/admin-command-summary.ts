/**
 * Admin / Owner Command Center assembly.
 *
 * Team execution rows reuse Manager assembly so status parity is guaranteed
 * for the same underlying snapshots.
 */
import { qualifyCanonicalScore } from '@/lib/scoring/qualification'
import { stageRatioPct } from '@/lib/operations/reports'
import type { TeamDaySummary } from '@/lib/rep-day/team'
import type { ProfileCompletionStatus } from '@/lib/rep-home/profile-completion'
import type { TeamLivePayload } from '@/lib/admin/team-live'
import type { DailyActivity, ActivityTrendPoint } from '@/lib/performance/activity-model'
import {
  assembleManagerHomeTeamData,
  type ManagerActivityItem,
  type ManagerHomeTeamData,
  type ManagerTeamRow,
} from '@/lib/team/manager-home-summary'
import type { AttentionSignal } from '@/lib/team/attention-policy'

export interface OrgHealthMetrics {
  activeOpportunities: number
  repliesWaiting: number
  repliesCritical: number
  followUpsOverdue: number
  overdueTasks: number
  /** Open tasks currently blocked on someone. */
  waitingTasks: number
  /** Rep handoff requests awaiting a manager decision. */
  transferRequests: number
  /** Unread internal task comments for the viewer. */
  unreadTaskUpdates: number
  meetingsThisWeek: number
  wins: number
}

export interface PipelineStageHealth {
  key: string
  label: string
  count: number
  conversionPct: number | null
  stalledCount: number
  href: string
}

export interface StuckOpportunity {
  id: string
  company: string
  reason: string
  severity: 'attention' | 'critical'
  href: string
  ownerName: string | null
}

export interface ProfilePerformanceRow {
  identityId: string
  name: string
  channel: string
  assignedLeads: number
  messagesSent: number
  replies: number
  meetings: number
  proposals: number
  wins: number
  replyRate: number | null
}

/** Profile execution for today: one row per sending profile, canonical completion. */
export interface AdminProfileExecutionRow {
  profileId: string
  name: string
  channels: string[]
  assignedReps: string[]
  targetCount: number
  completedCount: number
  remaining: number
  status: ProfileCompletionStatus | null
  followUps: number
  proposals: number
}

/** Today's sales movement — canonical executed events and new-pipeline counts. */
export interface AdminMovement {
  newLeadsToday: number
  qualifiedToday: number
  repliesHandledToday: number
  followupsToday: number
  meetingsToday: number
  winsToday: number
  draftsGeneratedToday: number
  applicationsToday: number
}

/** Yesterday's persisted totals for the today-vs-yesterday comparison. */
export interface AdminYesterday {
  completed: number
  replies: number
  followups: number
  meetings: number
  wins: number
  proposals: number
  newLeads: number
}

export function emptyMovement(): AdminMovement {
  return {
    newLeadsToday: 0,
    qualifiedToday: 0,
    repliesHandledToday: 0,
    followupsToday: 0,
    meetingsToday: 0,
    winsToday: 0,
    draftsGeneratedToday: 0,
    applicationsToday: 0,
  }
}

export function emptyYesterday(): AdminYesterday {
  return { completed: 0, replies: 0, followups: 0, meetings: 0, wins: 0, proposals: 0, newLeads: 0 }
}

export interface AdminCommandCenterData {
  orgName: string
  isOwner: boolean
  health: OrgHealthMetrics
  attention: AttentionSignal[]
  team: ManagerHomeTeamData
  rows: ManagerTeamRow[]
  pipeline: PipelineStageHealth[]
  stuck: StuckOpportunity[]
  profiles: ProfilePerformanceRow[]
  /** Active channel identities with no rep assignment — surfaced, never buried. */
  unassignedProfiles?: number
  /** Upwork proposal coverage: usable profiles, unassigned ones, reps with none. */
  upworkCoverage?: {
    upworkIdentities: number
    upworkUnassigned: number
    repsWithoutUpwork: number
  }
  activity: ManagerActivityItem[]
  /** 12-week org daily activity for the team heatmap (null when unavailable). */
  activityDaily?: DailyActivity[] | null
  /** Pre-merged trend points (replies, meetings, wins) for the org trend. */
  trendPoints?: ActivityTrendPoint[] | null
  /** Today's executed replies / follow-ups per rep — the same rule as Team Performance. */
  executionByRep?: Map<string, { repliesSent: number; followupsSent: number }> | null
  /** Assigned tasks completed today, by assignee. */
  tasksCompletedTodayByRep?: Map<string, number>
  /** Org-wide today totals for the team progress visual. */
  executionToday?: {
    repliesHandled: number
    followupsCompleted: number
    tasksCompleted: number
    meetings: number
  } | null
  /** Org-wide daily target and completion sums — the truthful denominator. */
  teamTarget: number
  teamCompleted: number
  /** True when the canonical accountability read failed; the headline is a fallback, not the truth. */
  accountabilityError: boolean
  /** Unique targetable lanes — the organization's real requirement. */
  orgRequirement: number
  /** Every unique lane, including tracked-only (non-targetable) lanes. */
  orgTracked: number
  /** Sum of personal expectations (solo lanes + allocations). */
  orgAssigned: number
  /** Shared work with no explicit allocation. */
  orgUnallocated: number
  /** Canonical rep-day contract for today — the authority for state and remaining work. */
  teamDay: TeamDaySummary
  /** Per-profile today completion, the profile-first view of execution. */
  profileExecution: AdminProfileExecutionRow[]
  /** Today's sales movement. */
  movement: AdminMovement
  /** Yesterday's persisted totals. */
  yesterday: AdminYesterday
  scopeNote: 'organization'
}

export interface OpenLeadFact {
  id: string
  company: string
  status: string
  ownerRepId: string | null
  ownerName: string | null
  revenueIdentityId: string | null
  canonicalScore: number | null
  updatedAt: string | null
  lastOutboundAt: string | null
}

const FUNNEL: Array<{ key: string; label: string; match: (s: string) => boolean; href: string }> = [
  { key: 'qualified', label: 'Qualified', match: (s) => s === 'new', href: '/leads?filter=new' },
  { key: 'contacted', label: 'Contacted', match: (s) => s === 'contacted', href: '/leads?filter=contacted' },
  {
    key: 'conversation',
    label: 'Conversation',
    match: (s) => s === 'followed_up' || s === 'replied',
    href: '/leads?filter=reply',
  },
  { key: 'meeting', label: 'Meeting', match: (s) => s === 'meeting' || s === 'meeting_booked', href: '/leads' },
  { key: 'proposal', label: 'Proposal', match: (s) => s === 'proposal' || s === 'proposed', href: '/leads' },
  { key: 'won', label: 'Won', match: (s) => s === 'won', href: '/leads?filter=won' },
]

export function buildPipelineHealth(leads: OpenLeadFact[], now = Date.now()): PipelineStageHealth[] {
  const stages = FUNNEL.map((step) => {
    const matched = leads.filter((l) => step.match(l.status))
    const stalledCount = matched.filter((l) => {
      const ts = l.lastOutboundAt ?? l.updatedAt
      if (!ts) return false
      const ageDays = (now - new Date(ts).getTime()) / 86_400_000
      return ageDays > 7 && l.status !== 'won'
    }).length
    return { step, count: matched.length, stalledCount }
  })

  return stages.map((row, i) => {
    const prev = i === 0 ? null : stages[i - 1].count
    const conversionPct = stageRatioPct(row.count, prev)
    return {
      key: row.step.key,
      label: row.step.label,
      count: row.count,
      conversionPct,
      stalledCount: row.stalledCount,
      href: row.step.href,
    }
  })
}

export function buildStuckOpportunities(leads: OpenLeadFact[], now = Date.now()): StuckOpportunity[] {
  const stuck: StuckOpportunity[] = []

  for (const lead of leads) {
    if (['won', 'lost', 'dead', 'no'].includes(lead.status)) continue

    if (!lead.revenueIdentityId) {
      stuck.push({
        id: lead.id,
        company: lead.company,
        reason: 'Qualified lead with no profile assignment',
        severity: 'attention',
        href: `/leads/${lead.id}`,
        ownerName: lead.ownerName,
      })
      continue
    }

    if (lead.status === 'replied') {
      const ageH = lead.updatedAt ? (now - new Date(lead.updatedAt).getTime()) / 3_600_000 : null
      stuck.push({
        id: lead.id,
        company: lead.company,
        reason: ageH != null && ageH > 12 ? 'Reply waiting too long' : 'Reply waiting',
        severity: ageH != null && ageH > 12 ? 'critical' : 'attention',
        href: `/leads/${lead.id}?tab=conversation`,
        ownerName: lead.ownerName,
      })
      continue
    }

    const score = lead.canonicalScore
    if (score != null) {
      const band = qualifyCanonicalScore(score).qualification
      if ((band === 'STRONG' || band === 'WORTH_PURSUING') && lead.status === 'new') {
        stuck.push({
          id: lead.id,
          company: lead.company,
          reason: 'High buyer intent with no activity',
          severity: 'attention',
          href: `/leads/${lead.id}`,
          ownerName: lead.ownerName,
        })
      }
    }
  }

  return stuck
    .sort((a, b) => {
      if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1
      return a.company.localeCompare(b.company)
    })
    .slice(0, 12)
}

/**
 * Profile exceptions are real operational signals: a profile with a target that
 * has not been started, or one materially behind pace. Derived from the same
 * canonical completion status Rep Home uses — never a new score.
 */
export function buildProfileAttentionSignals(
  profiles: ReadonlyArray<AdminProfileExecutionRow>,
): AttentionSignal[] {
  const signals: AttentionSignal[] = []
  for (const profile of profiles) {
    if (profile.targetCount <= 0) continue
    const owner = profile.assignedReps.join(', ') || 'Unassigned'
    if (profile.completedCount === 0) {
      signals.push({
        category: 'PROFILE_NOT_STARTED',
        repId: profile.profileId,
        repName: profile.name,
        count: 1,
        reason: `Not started · 0 / ${profile.targetCount}`,
        severity: 'attention',
        oldestAgeHours: null,
        href: '/team/profiles',
        subject: owner,
      })
      continue
    }
    if (profile.status === 'AT_RISK' || profile.status === 'BEHIND') {
      signals.push({
        category: 'PROFILE_BEHIND',
        repId: profile.profileId,
        repName: profile.name,
        count: profile.remaining,
        reason: `${profile.status === 'AT_RISK' ? 'At risk' : 'Behind'} · ${profile.remaining} remaining`,
        severity: profile.status === 'AT_RISK' ? 'critical' : 'attention',
        oldestAgeHours: null,
        href: '/team/profiles',
        subject: owner,
      })
    }
  }
  return signals
}

export function buildOrgAttentionExtras(input: {
  missingProfileCount: number
  stuckCritical: number
  unassignedTasks?: number
}): AttentionSignal[] {
  const extras: AttentionSignal[] = []
  if (input.missingProfileCount > 0) {
    extras.push({
      category: 'NO_PROFILE_ASSIGNMENT',
      repId: 'org',
      repName: 'Organization',
      count: input.missingProfileCount,
      reason: `${input.missingProfileCount} leads have no profile assignment — select them and assign a profile`,
      severity: input.missingProfileCount >= 5 ? 'critical' : 'attention',
      oldestAgeHours: null,
      href: '/leads?filter=missing_profile',
    })
  }
  if ((input.unassignedTasks ?? 0) > 0) {
    extras.push({
      category: 'UNASSIGNED_TASKS',
      repId: 'org',
      repName: 'Organization',
      count: input.unassignedTasks!,
      reason: `${input.unassignedTasks} open tasks have inactive assignees`,
      severity: input.unassignedTasks! >= 3 ? 'critical' : 'attention',
      oldestAgeHours: null,
      href: '/tasks?source=ASSIGNED',
    })
  }
  return extras
}

export function assembleAdminCommandCenter(input: {
  orgName: string
  isOwner: boolean
  teamDay: TeamDaySummary
  teamLive: TeamLivePayload
  allowedRepIds: Set<string>
  openLeads: OpenLeadFact[]
  profiles: ProfilePerformanceRow[]
  activity: ManagerActivityItem[]
  meetingsThisWeek: number
  wins: number
  overdueTasksByRep?: Map<string, number>
  unassignedTasks?: number
  waitingTasks?: number
  transferRequests?: number
  unreadTaskUpdates?: number
  outcomeEventsByRep?: Map<string, { meetings: number; wins: number }>
  profileExecution?: AdminProfileExecutionRow[]
  movement?: AdminMovement
  yesterday?: AdminYesterday
  teamTarget?: number
  teamCompleted?: number
  accountabilityError?: boolean
  orgRequirement?: number
  orgTracked?: number
  orgAssigned?: number
  orgUnallocated?: number
  /** Canonical org-wide Inbox counts — the one truth for reply/follow-up metrics. */
  inboxCounts?: { needsReply: number; followups: number }
  /** Canonical per-rep Inbox counts over each rep's executable profiles. */
  inboxCountsByRep?: Map<string, { needsReply: number; waitingOnClient: number; followups: number; staleFollowups: number }>
}): AdminCommandCenterData {
  const team = assembleManagerHomeTeamData({
    teamName: input.orgName,
    teamDay: input.teamDay,
    teamLive: input.teamLive,
    allowedRepIds: input.allowedRepIds,
    activity: input.activity,
    overdueTasksByRep: input.overdueTasksByRep,
    outcomeEventsByRep: input.outcomeEventsByRep,
    inboxCountsByRep: input.inboxCountsByRep,
  })

  const missingProfileCount = input.openLeads.filter((l) => !l.revenueIdentityId).length
  const stuck = buildStuckOpportunities(input.openLeads)
  const extras = buildOrgAttentionExtras({
    missingProfileCount,
    stuckCritical: stuck.filter((s) => s.severity === 'critical').length,
    unassignedTasks: input.unassignedTasks,
  })

  const profileSignals = buildProfileAttentionSignals(input.profileExecution ?? [])
  const attention = [...extras, ...team.attention, ...profileSignals].sort((a, b) => {
    const rank = { critical: 0, attention: 1, normal: 2 } as const
    const bySev = rank[a.severity] - rank[b.severity]
    if (bySev !== 0) return bySev
    return b.count - a.count
  })

  const repliesCritical = attention
    .filter((s) => s.category === 'REPLIES_WAITING' && s.severity === 'critical')
    .reduce((n, s) => n + s.count, 0)

  const activeOpportunities = input.openLeads.filter(
    (l) => !['won', 'lost', 'dead', 'no'].includes(l.status),
  ).length

  return {
    orgName: input.orgName,
    isOwner: input.isOwner,
    health: {
      activeOpportunities,
      repliesWaiting: input.inboxCounts?.needsReply ?? team.metrics.repliesWaiting,
      repliesCritical,
      followUpsOverdue: input.inboxCounts?.followups ?? team.metrics.followUpsOverdue,
      overdueTasks: [...(input.overdueTasksByRep?.values() ?? [])].reduce((sum, n) => sum + n, 0),
      waitingTasks: input.waitingTasks ?? 0,
      transferRequests: input.transferRequests ?? 0,
      unreadTaskUpdates: input.unreadTaskUpdates ?? 0,
      meetingsThisWeek: input.meetingsThisWeek,
      wins: input.wins,
    },
    attention: attention.slice(0, 15),
    team,
    rows: team.rows,
    pipeline: buildPipelineHealth(input.openLeads),
    stuck,
    profiles: input.profiles,
    activity: input.activity.slice(0, 15),
    teamDay: input.teamDay,
    teamTarget: input.teamTarget ?? 0,
    teamCompleted: input.teamCompleted ?? 0,
    accountabilityError: input.accountabilityError ?? false,
    orgRequirement: input.orgRequirement ?? input.teamTarget ?? 0,
    orgTracked: input.orgTracked ?? input.orgRequirement ?? input.teamTarget ?? 0,
    orgAssigned: input.orgAssigned ?? 0,
    orgUnallocated: input.orgUnallocated ?? 0,
    profileExecution: input.profileExecution ?? [],
    movement: input.movement ?? emptyMovement(),
    yesterday: input.yesterday ?? emptyYesterday(),
    scopeNote: 'organization',
  }
}
