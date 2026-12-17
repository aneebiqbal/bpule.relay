import type { TeamDaySummary } from '@/lib/rep-day/team'
import type { PeopleDirectory } from '@/lib/operations/people'
import type { TimelineRow } from '@/lib/operations/activity'
import type { CoveragePlan, CoverageProfileResult, CoverageStatus } from '@/lib/coverage/engine'
import type { IdentityPlanProgress } from '@/lib/targets/load-plan-progress'
import type { OrganizationDailySummary } from '@/lib/execution/accountability'
import type { CanonicalAssignmentSet } from '@/lib/profiles/canonical'
import type { UnifiedTaskPriority, UnifiedTaskStatus } from '@/lib/tasks/types'
import { isInviteEmail } from '@/lib/auth/invitations'

/**
 * Team Command Center — one derived operational picture.
 *
 * Every number is computed here from the canonical contracts (Team Day, People
 * directory, Coverage plan, daily-plan progress, canonical assignments). The
 * page renders; it never recomputes. Pure derivations are unit-testable.
 */

export interface CommandSummary {
  people: number
  working: number
  behind: number
  onLeave: number
  repliesWaiting: number
  overdueTasks: number
  unassignedProfiles: number
  unacknowledged: number
  target: number
  completed: number
  remaining: number
  coverage: Record<CoverageStatus, number>
}

export type CommandSeverity = 'critical' | 'attention'

/** The only profile facts the command center needs beyond the canonical set. */
export interface CommandProfileFact {
  profileId: string
  profileName: string
  channels: string[]
  pendingAcknowledgementRepIds: string[]
}

export interface CommandAction {
  id: string
  rank: number
  severity: CommandSeverity
  category: 'coverage' | 'assignment' | 'acknowledgement' | 'target' | 'task'
  title: string
  detail: string
  href: string
  profileId?: string
  repId?: string
}

export interface CommandMatrixAssignment {
  profileId: string
  profileName: string
  channels: string[]
  role: 'PRIMARY' | 'OPERATOR' | 'BACKUP'
  shared: boolean
  target: number
  completed: number
  remaining: number
  contribution: number
  allocation: number | null
  status: string | null
}

export interface CommandMatrixRow {
  repId: string
  repName: string
  roleLabel: string
  availability: string | null
  assignments: CommandMatrixAssignment[]
}

export interface CommandTargetRow {
  identityId: string
  identityName: string
  channel: string
  /** Canonical channel reference; wins over the legacy enum for naming. */
  channelId?: string | null
  profileId: string | null
  profileName: string
  target: number
  completed: number
  remaining: number
  allocated: boolean
  shared: boolean
  pace: IdentityPlanProgress['pace']
  expectedByNow: number
  contributors: Array<{ repId: string; repName: string; completedCount: number; allocation: number | null }>
}

/**
 * One channel's contribution for one employee. The denominator is the rep's
 * allocated share when the plan is allocated, otherwise the shared lane target.
 * `hasTarget` is false only when the canonical plan carries no requirement, so
 * the surface can show "No target" instead of an invented 0%.
 */
/** One requirement lane behind a channel segment, at plan level. */
export interface CommandChannelLane {
  activityType: string
  label: string
  target: number
  completed: number
  remaining: number
  targetable: boolean
}

/** An exact ledger event behind a rep's contribution (`source_event_ids`). */
export interface CommandChannelAction {
  id: string
  actionType: string
  occurredAt: string
}

/** An open task on the same channel, so a click reveals real assigned work. */
export interface CommandChannelTask {
  id: string
  title: string
  status: UnifiedTaskStatus
  dueAt: string | null
  overdue: boolean
}

export interface CommandChannelProgress {
  identityId: string
  channel: string
  profileId: string
  profileName: string
  target: number
  completed: number
  remaining: number
  hasTarget: boolean
  shared: boolean
  /** Exact requirement lanes behind the segment. Empty when there is no plan. */
  lanes: CommandChannelLane[]
  /** Exact recorded actions behind this rep's contribution, newest first. */
  actions: CommandChannelAction[]
  /** Open assigned work on this channel for this rep. */
  tasks: CommandChannelTask[]
}

export interface CommandCenterData {
  businessDate: string
  timezone: string
  isWorkingDay: boolean
  summary: CommandSummary
  actions: CommandAction[]
  matrix: CommandMatrixRow[]
  /** Per-employee, per-channel progress for the execution rows. */
  channelProgressByRep: Record<string, CommandChannelProgress[]>
  targets: CommandTargetRow[]
  coverage: CoveragePlan
  profiles: CommandProfileFact[]
  timeline: TimelineRow[] | null
  /** Canonical inputs already loaded for this request, exposed so a surface can
   *  merge them without a second query wave. */
  team: TeamDaySummary
  directory: PeopleDirectory
  accountability: OrganizationDailySummary | null
  /** Optional so existing callers/tests can still build a CommandCenterData.
   *  `loadTeamCommandCenter` always populates them. */
  canonical?: CanonicalAssignmentSet
  progress?: IdentityPlanProgress[]
}

export interface CommandCenterInput {
  businessDate: string
  timezone: string
  isWorkingDay: boolean
  team: TeamDaySummary
  directory: PeopleDirectory
  plan: CoveragePlan
  progress: IdentityPlanProgress[]
  canonical: CanonicalAssignmentSet
  profiles: CommandProfileFact[]
  timeline: TimelineRow[] | null
  repNameById: Map<string, string>
  /** Canonical daily accountability — the authority for the summary totals. */
  accountability?: OrganizationDailySummary
  /** Exact ledger events by id, so channel segments can reveal their records. */
  eventsById?: Map<string, CommandChannelAction>
}

/** The queue ranks everything; the surface shows at most this many. */
export const COMMAND_ACTION_LIMIT = 12

const SEVERITY_RANK: Record<CommandSeverity, number> = { critical: 0, attention: 1 }
const CATEGORY_RANK: Record<CommandAction['category'], number> = {
  coverage: 0,
  assignment: 1,
  acknowledgement: 2,
  target: 3,
  task: 4,
}

/** Target rows: one per channel identity, lanes counted once, contributions named. */
export function buildCommandTargets(
  progress: IdentityPlanProgress[],
  repNameById: Map<string, string>,
): CommandTargetRow[] {
  return progress.map((row) => {
    const contributors = row.contributions.map((contribution) => ({
      repId: contribution.repId,
      repName: repNameById.get(contribution.repId) ?? 'Unknown',
      completedCount: contribution.completedCount,
      allocation:
        row.lanes.find((lane) => lane.allocations.some((allocation) => allocation.repId === contribution.repId))
          ?.allocations.find((allocation) => allocation.repId === contribution.repId)?.targetCount ?? null,
    }))
    return {
      identityId: row.identityId,
      identityName: row.identityName,
      channel: row.channel,
      channelId: row.channelId ?? null,
      profileId: row.personId,
      profileName: row.personName,
      target: row.target,
      completed: row.completed,
      remaining: row.remaining,
      allocated: row.allocated,
      // No allocation rows means a SHARED plan: every operator contributes to
      // this one requirement. Allocated plans are never marked shared.
      shared: !row.allocated,
      pace: row.pace,
      expectedByNow: row.expectedByNow,
      contributors,
    }
  })
}

/** Operator × profile matrix from the canonical assignment set. */
export function buildCommandMatrix(input: {
  directory: PeopleDirectory
  canonical: CanonicalAssignmentSet
  progress: IdentityPlanProgress[]
}): CommandMatrixRow[] {
  const progressByIdentity = new Map(input.progress.map((row) => [row.identityId, row]))
  const rows = new Map<string, CommandMatrixRow>()

  const ensure = (repId: string, repName: string, roleLabel: string, availability: string | null): CommandMatrixRow => {
    let row = rows.get(repId)
    if (!row) {
      row = { repId, repName, roleLabel, availability, assignments: [] }
      rows.set(repId, row)
    }
    return row
  }

  for (const profile of input.canonical.profiles) {
    const seats: Array<{ repId: string; repName: string; role: 'PRIMARY' | 'OPERATOR' | 'BACKUP' }> = []
    if (profile.primaryRepId) {
      seats.push({ repId: profile.primaryRepId, repName: profile.primaryRepName ?? 'Unknown', role: 'PRIMARY' })
    }
    for (const operator of profile.operators) {
      seats.push({ repId: operator.repId, repName: operator.repName, role: 'OPERATOR' })
    }
    for (const backup of profile.backups) {
      seats.push({ repId: backup.repId, repName: backup.repName, role: 'BACKUP' })
    }

    const identityProgress = profile.identityIds
      .map((identityId) => progressByIdentity.get(identityId))
      .filter((row): row is IdentityPlanProgress => Boolean(row))
    const target = identityProgress.reduce((sum, row) => sum + row.target, 0)
    const completed = identityProgress.reduce((sum, row) => sum + row.completed, 0)
    const status = identityProgress.find((row) => row.pace === 'complete') ? 'completed' : identityProgress[0]?.pace ?? null

    for (const seat of seats) {
      const directoryRow = input.directory.rows.find((row) => row.repId === seat.repId)
      const row = ensure(
        seat.repId,
        seat.repName,
        directoryRow?.roleLabel ?? 'Rep',
        directoryRow?.availability ?? null,
      )
      const contribution = identityProgress.reduce(
        (sum, progress) =>
          sum + (progress.contributions.find((entry) => entry.repId === seat.repId)?.completedCount ?? 0),
        0,
      )
      const allocation = identityProgress.reduce(
        (sum, progress) =>
          sum + (progress.allocations.find((entry) => entry.repId === seat.repId)?.targetCount ?? 0),
        0,
      )
      row.assignments.push({
        profileId: profile.profileId,
        profileName: profile.profileName,
        channels: profile.channels,
        role: seat.role,
        shared: seat.role === 'OPERATOR',
        target,
        completed,
        remaining: Math.max(0, target - completed),
        contribution,
        allocation: allocation > 0 ? allocation : null,
        status,
      })
    }
  }

  return [...rows.values()].sort(
    (a, b) => b.assignments.length - a.assignments.length || a.repName.localeCompare(b.repName),
  )
}

/**
 * Per-employee, per-channel progress. Only seats that can execute (PRIMARY and
 * OPERATOR) contribute; backups never execute. A shared plan carries the lane
 * target for each operator, an allocated plan carries only that rep's share —
 * so the same channel never double-counts a requirement.
 */
export function buildCommandChannelProgress(input: {
  canonical: CanonicalAssignmentSet
  progress: IdentityPlanProgress[]
  /** Exact ledger events by id, so a segment can reveal its records. */
  eventsById?: Map<string, CommandChannelAction>
}): Record<string, CommandChannelProgress[]> {
  const progressByIdentity = new Map(input.progress.map((row) => [row.identityId, row]))
  const out = new Map<string, CommandChannelProgress[]>()
  const ensure = (repId: string): CommandChannelProgress[] => {
    let list = out.get(repId)
    if (!list) {
      list = []
      out.set(repId, list)
    }
    return list
  }

  for (const profile of [...input.canonical.profiles, ...input.canonical.ambiguous]) {
    for (const chain of profile.identityChains) {
      const plan = progressByIdentity.get(chain.identityId)
      if (!plan) continue
      const seats: string[] = []
      if (chain.primaryRepId) seats.push(chain.primaryRepId)
      for (const operator of chain.operators) seats.push(operator.repId)
      for (const repId of new Set(seats)) {
        const completed = plan.contributions.find((entry) => entry.repId === repId)?.completedCount ?? 0
        const allocation = plan.allocations.find((entry) => entry.repId === repId)?.targetCount ?? 0
        // An allocated plan belongs only to the reps holding a share; a shared
        // plan carries the one lane requirement for every executor.
        if (plan.allocated && allocation === 0) continue
        const shared = !plan.allocated
        const target = shared ? plan.target : allocation
        const contribution = plan.contributions.find((entry) => entry.repId === repId)
        const actions = (contribution?.sourceEventIds ?? [])
          .map((id) => input.eventsById?.get(id))
          .filter((row): row is CommandChannelAction => Boolean(row))
          .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
        ensure(repId).push({
          identityId: chain.identityId,
          channel: chain.channel,
          profileId: profile.profileId,
          profileName: profile.profileName,
          target,
          completed,
          remaining: Math.max(0, target - completed),
          hasTarget: target > 0,
          shared,
          lanes: plan.lanes.map((lane) => ({
            activityType: lane.activityType,
            label: lane.label ?? lane.activityType,
            target: lane.targetCount,
            completed: lane.completedCount,
            remaining: Math.max(0, lane.targetCount - lane.completedCount),
            targetable: lane.targetable,
          })),
          actions,
          tasks: [],
        })
      }
    }
  }
  return Object.fromEntries(out)
}

/**
 * Attach a rep's open assigned work to the matching channel segment. Pure: the
 * segment then reveals the exact tasks behind its progress, not just a link.
 */
export function attachChannelTasks(
  byRep: Record<string, CommandChannelProgress[]>,
  tasks: Array<{
    assigneeRepId: string
    revenueIdentityId: string | null
    id: string
    title: string
    status: UnifiedTaskStatus
    dueAt: string | null
    overdue: boolean
  }>,
): Record<string, CommandChannelProgress[]> {
  const out: Record<string, CommandChannelProgress[]> = {}
  for (const [repId, segments] of Object.entries(byRep)) {
    out[repId] = segments.map((segment) => ({
      ...segment,
      tasks: tasks
        .filter((task) => task.assigneeRepId === repId && task.revenueIdentityId === segment.identityId)
        .map((task) => ({
          id: task.id,
          title: task.title,
          status: task.status,
          dueAt: task.dueAt,
          overdue: task.overdue,
        })),
    }))
  }
  return out
}

/** Ranked action queue — the admin's next move, most urgent first. */
export function buildCommandActions(input: {
  plan: CoveragePlan
  canonical: CanonicalAssignmentSet
  directory: PeopleDirectory
  targets: CommandTargetRow[]
  profiles: CommandProfileFact[]
}): CommandAction[] {
  const actions: CommandAction[] = []
  const push = (action: Omit<CommandAction, 'rank'>) => actions.push({ ...action, rank: 0 })

  for (const item of input.plan.requiresApproval) {
    push({
      id: `approval:${item.profileId}:${item.kind}`,
      severity: 'critical',
      category: 'coverage',
      title: item.kind === 'RESTORE_PRIMARY' ? `Restore ${item.toRepName}` : `Cover ${item.fromRepName}`,
      detail: `${item.profileName} · ${item.reason}`,
      href: `/team/profiles/${item.profileId}`,
      profileId: item.profileId,
      repId: item.toRepId,
    })
  }

  for (const profile of input.plan.profiles) {
    if (profile.status === 'UNCOVERED') {
      push({
        id: `uncovered:${profile.profileId}`,
        severity: 'critical',
        category: 'coverage',
        title: `${profile.name} is uncovered`,
        detail: profile.primaryRepName ? `Primary ${profile.primaryRepName} is unavailable` : 'No primary operator',
        href: `/team/profiles/${profile.profileId}`,
        profileId: profile.profileId,
        repId: profile.primaryRepId ?? undefined,
      })
    } else if (profile.status === 'AT_RISK') {
      push({
        id: `at-risk:${profile.profileId}`,
        severity: 'attention',
        category: 'coverage',
        title: `${profile.name} is at risk`,
        detail: profile.ineligibleReason ?? 'No eligible backup can take over',
        href: `/team/profiles/${profile.profileId}`,
        profileId: profile.profileId,
      })
    }
    if (profile.coverageExpiring) {
      push({
        id: `expiring:${profile.profileId}`,
        severity: 'attention',
        category: 'coverage',
        title: `${profile.name} cover ends today`,
        detail: `Temporary cover ${profile.activeCoveringRepName ?? '—'} expires today`,
        href: `/team/profiles/${profile.profileId}`,
        profileId: profile.profileId,
      })
    }
  }

  for (const profile of input.canonical.unassigned) {
    push({
      id: `unassigned:${profile.profileId}`,
      severity: 'attention',
      category: 'assignment',
      title: `${profile.profileName} has no one assigned`,
      detail: profile.channels.length > 0 ? `Channels: ${profile.channels.join(', ')}` : 'No channel identity',
      href: `/team/profiles/${profile.profileId}`,
      profileId: profile.profileId,
    })
  }

  for (const profile of input.profiles) {
    if (profile.pendingAcknowledgementRepIds.length > 0) {
      // Acknowledgement is the rep's action, so the alert opens their surface —
      // never a profile detail that cannot resolve it.
      const repId = profile.pendingAcknowledgementRepIds[0]
      push({
        id: `ack:${profile.profileId}`,
        severity: 'attention',
        category: 'acknowledgement',
        title: `${profile.profileName} needs acknowledgement`,
        detail: `${profile.channels.length > 0 ? `${profile.channels.join(' · ')} · ` : ''}${profile.pendingAcknowledgementRepIds.length} assignment${profile.pendingAcknowledgementRepIds.length === 1 ? '' : 's'} not confirmed`,
        href: repId ? `/team/${repId}` : `/team/profiles/${profile.profileId}`,
        profileId: profile.profileId,
        repId,
      })
    }
  }

  for (const row of input.directory.rows) {
    if (row.overdueTasks > 0) {
      push({
        id: `overdue:${row.repId}`,
        severity: 'attention',
        category: 'task',
        title: `${row.repName} has ${row.overdueTasks} overdue task${row.overdueTasks === 1 ? '' : 's'}`,
        detail: 'Assigned work past due',
        href: `/team/${row.repId}?tab=work&view=overdue`,
        repId: row.repId,
      })
    }
  }

  for (const target of input.targets) {
    if (target.target > 0 && target.completed < target.expectedByNow) {
      push({
        id: `target:${target.identityId}`,
        severity: 'attention',
        category: 'target',
        title: `${target.profileName} · ${target.channel} is behind`,
        detail: `${target.completed} of ${target.target} by now (${target.expectedByNow} expected)`,
        href: `/team/profiles/${target.profileId ?? ''}`,
        profileId: target.profileId ?? undefined,
      })
    }
  }

  return actions
    .map((action) => ({
      ...action,
      rank:
        SEVERITY_RANK[action.severity] * 100 +
        CATEGORY_RANK[action.category] * 10 +
        (action.category === 'coverage' ? 0 : 1),
    }))
    .sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title))
}

export function deriveCommandSummary(input: {
  team: TeamDaySummary
  plan: CoveragePlan
  canonical: CanonicalAssignmentSet
  targets: CommandTargetRow[]
  profiles: CommandProfileFact[]
  accountability?: OrganizationDailySummary
}): CommandSummary {
  const coverage: Record<CoverageStatus, number> = { COVERED: 0, BACKUP_ACTIVE: 0, AT_RISK: 0, UNCOVERED: 0 }
  for (const profile of input.plan.profiles) coverage[profile.status] += 1
  const requirement = input.accountability?.requirement
  const completed = input.accountability?.completed
  return {
    people: input.team.counts.ACTIVE + input.team.counts.READY_TO_CLOSE + input.team.counts.NOT_STARTED,
    working: input.team.counts.ACTIVE + input.team.counts.READY_TO_CLOSE,
    behind: input.team.counts.AT_RISK + input.team.counts.CRITICAL,
    onLeave: input.plan.profiles.filter((profile) => profile.primaryAvailability === 'ON_LEAVE').length,
    repliesWaiting: input.team.totals.repliesWaiting,
    overdueTasks: 0,
    unassignedProfiles: input.canonical.unassigned.length,
    unacknowledged: input.profiles.filter((profile) => profile.pendingAcknowledgementRepIds.length > 0).length,
    // Canonical accountability when available; otherwise the same unique-lane
    // sum the target rows already carry.
    target: requirement ?? input.targets.reduce((sum, row) => sum + row.target, 0),
    completed: completed ?? input.targets.reduce((sum, row) => sum + row.completed, 0),
    remaining: Math.max(
      0,
      (requirement ?? input.targets.reduce((sum, row) => sum + row.target, 0)) -
        (completed ?? input.targets.reduce((sum, row) => sum + row.completed, 0)),
    ),
    coverage,
  }
}

export function deriveCommandCenter(input: CommandCenterInput): CommandCenterData {
  const targets = buildCommandTargets(input.progress, input.repNameById)
  const summary = deriveCommandSummary({
    team: input.team,
    plan: input.plan,
    canonical: input.canonical,
    targets,
    profiles: input.profiles,
    accountability: input.accountability,
  })
  // Overdue tasks come from the People directory, not Team Day (which has no
  // per-rep overdue counter), so the summary reflects the same source as the
  // People page.
  summary.overdueTasks = input.directory.rows.reduce((sum, row) => sum + row.overdueTasks, 0)
  summary.onLeave = input.directory.rows.filter((row) => row.availability === 'ON_LEAVE').length
  summary.people = input.directory.rows.length
  return {
    businessDate: input.businessDate,
    timezone: input.timezone,
    isWorkingDay: input.isWorkingDay,
    summary,
    actions: buildCommandActions({
      plan: input.plan,
      canonical: input.canonical,
      directory: input.directory,
      targets,
      profiles: input.profiles,
    }),
    matrix: buildCommandMatrix({
      directory: input.directory,
      canonical: input.canonical,
      progress: input.progress,
    }),
    targets,
    coverage: input.plan,
    profiles: input.profiles,
    timeline: input.timeline,
    team: input.team,
    directory: input.directory,
    accountability: input.accountability ?? null,
    canonical: input.canonical,
    progress: input.progress,
    channelProgressByRep: buildCommandChannelProgress({
      canonical: input.canonical,
      progress: input.progress,
      eventsById: input.eventsById,
    }),
  }
}

/** Coverage profile names by id — used by the page for drilldown labels. */
export function coverageProfileName(plan: CoveragePlan, profileId: string): string | null {
  return plan.profiles.find((profile: CoverageProfileResult) => profile.profileId === profileId)?.name ?? null
}

/* ------------------------------------------------------------------ *
 * V15 Team workspace — pure permission, validation and overview logic.
 * The UI renders; these functions decide what is allowed and true.
 * ------------------------------------------------------------------ */

export type TeamActorAction =
  | 'person.invite'
  | 'person.role'
  | 'person.activate'
  | 'profile.create'
  | 'profile.assign'
  | 'profile.channel'
  | 'target.edit'
  | 'task.create'
  | 'task.edit'
  | 'task.bulk'

export interface TeamActor {
  isOwner: boolean
  isAdmin: boolean
  isManager: boolean
  capabilities: ReadonlySet<string>
}

/**
 * One authority for every Team workspace action. Mirrors the server gates in
 * `src/app/api/team/**` so a disabled control and a rejected request can never
 * disagree. Role grants are data (`capabilities`), never hard-coded names.
 */
export function canPerformTeamAction(
  actor: TeamActor,
  action: TeamActorAction,
  targetRole?: string | null,
): boolean {
  // People management writes `organization_roles`, whose RLS policy admits
  // org admins only — the same gate as the canonical invitation route.
  const memberManager = actor.isOwner || actor.isAdmin
  const identityManager =
    actor.isOwner || actor.isAdmin || actor.capabilities.has('MANAGE_REVENUE_IDENTITIES')
  const targetManager =
    actor.isOwner || actor.isAdmin || actor.capabilities.has('MANAGE_TEAM_TARGETS')
  const taskManager = actor.isOwner || actor.isAdmin || actor.isManager

  switch (action) {
    case 'person.invite':
    case 'person.activate':
      return memberManager
    case 'person.role':
      // Only an owner may grant another owner.
      return memberManager && (targetRole !== 'OWNER' || actor.isOwner)
    case 'profile.create':
    case 'profile.assign':
    case 'profile.channel':
      return identityManager
    case 'target.edit':
      return targetManager
    case 'task.create':
    case 'task.edit':
    case 'task.bulk':
      return taskManager
    default:
      return false
  }
}

export const PERSON_ROLES = ['OWNER', 'ADMIN', 'MANAGER', 'MEMBER'] as const
export type PersonRole = (typeof PERSON_ROLES)[number]

export interface PersonDraft {
  name: string
  email: string
  role: PersonRole
  active: boolean
}

/**
 * Validate the compact "add person" form. Pure: the same rules run on the
 * server route, so the client can pre-check without trusting its own answer.
 */
export function parsePersonDraft(raw: unknown): { ok: true; value: PersonDraft } | { ok: false; errors: string[] } {
  const errors: string[] = []
  const body = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const role = typeof body.role === 'string' ? (body.role.toUpperCase() as PersonRole) : 'MEMBER'
  const active = body.active !== false

  if (!isInviteEmail(email)) errors.push('Enter a valid email address.')
  if (name.length === 0) errors.push('Name is required.')
  if (name.length > 120) errors.push('Name is too long.')
  if (!(PERSON_ROLES as readonly string[]).includes(role)) errors.push('Choose a valid role.')

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: { name, email, role, active } }
}

export const TEAM_TASK_KINDS = [
  'REVIEW',
  'REQUEST_UPDATE',
  'FOLLOW_UP',
  'CALL',
  'RESEARCH',
  'PREPARE_PROPOSAL',
  'ADMIN',
  'CUSTOM',
] as const

export const TEAM_TASK_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'CRITICAL'] as const

export interface TaskDraft {
  assigneeRepIds: string[]
  kind: (typeof TEAM_TASK_KINDS)[number]
  title: string
  description: string | null
  priority: (typeof TEAM_TASK_PRIORITIES)[number]
  dueAt: string | null
  profileId: string | null
  revenueIdentityId: string | null
}

/** Validate a quick-create / duplicate task draft. Pure. */
export function parseTaskDraft(raw: unknown): { ok: true; value: TaskDraft } | { ok: false; errors: string[] } {
  const errors: string[] = []
  const body = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const kind = typeof body.kind === 'string' ? body.kind : 'REVIEW'
  const priority = typeof body.priority === 'string' ? body.priority : 'NORMAL'
  const assignees = Array.isArray(body.assigneeRepIds)
    ? body.assigneeRepIds.filter((value): value is string => typeof value === 'string' && value.length > 0)
    : []
  const dueAt = typeof body.dueAt === 'string' && body.dueAt.trim() ? body.dueAt.trim() : null

  if (title.length === 0) errors.push('Title is required.')
  if (title.length > 200) errors.push('Title is too long.')
  if (!(TEAM_TASK_KINDS as readonly string[]).includes(kind)) errors.push('Choose a valid task type.')
  if (!(TEAM_TASK_PRIORITIES as readonly string[]).includes(priority)) errors.push('Choose a valid priority.')
  if (assignees.length === 0) errors.push('Choose at least one assignee.')
  if (dueAt && Number.isNaN(Date.parse(dueAt))) errors.push('Due date is not valid.')

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      assigneeRepIds: [...new Set(assignees)],
      kind: kind as TaskDraft['kind'],
      title,
      description: typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null,
      priority: priority as TaskDraft['priority'],
      dueAt,
      profileId: typeof body.profileId === 'string' && body.profileId ? body.profileId : null,
      revenueIdentityId:
        typeof body.revenueIdentityId === 'string' && body.revenueIdentityId ? body.revenueIdentityId : null,
    },
  }
}

/** Bulk edit patch drafted in the Work tab. */
export interface TaskBulkPatch {
  assigneeRepId: string | null
  dueAt: string | null
  priority: UnifiedTaskPriority | null
  status: UnifiedTaskStatus | null
}

export interface TaskSelectionState {
  ids: string[]
  patch: TaskBulkPatch
}

export type TaskSelectionAction =
  | { type: 'toggle'; id: string }
  | { type: 'set'; ids: string[] }
  | { type: 'clear' }
  | { type: 'patch'; patch: Partial<TaskBulkPatch> }

export const EMPTY_TASK_PATCH: TaskBulkPatch = {
  assigneeRepId: null,
  dueAt: null,
  priority: null,
  status: null,
}

/** Selection + bulk-patch reducer. Pure, so the Work tab state is testable. */
export function reduceTaskSelection(
  state: TaskSelectionState,
  action: TaskSelectionAction,
): TaskSelectionState {
  switch (action.type) {
    case 'toggle': {
      const ids = state.ids.includes(action.id)
        ? state.ids.filter((id) => id !== action.id)
        : [...state.ids, action.id]
      return { ...state, ids }
    }
    case 'set':
      return { ...state, ids: [...new Set(action.ids)] }
    case 'clear':
      return { ...state, ids: [], patch: EMPTY_TASK_PATCH }
    case 'patch':
      return { ...state, patch: { ...state.patch, ...action.patch } }
    default:
      return state
  }
}

export interface TeamOverviewInput {
  summary: CommandSummary
  coverage: CoveragePlan
  matrix: CommandMatrixRow[]
  /** Assigned open work; `overdue` is precomputed by the loader. */
  tasks: Array<{ status: string; waitingOn?: string | null; overdue: boolean }>
  followUpsOverdue: number
  opportunities: number
}

export interface TeamOverview {
  coverageCovered: number
  coverageTotal: number
  coverageAtRisk: number
  operators: number
  target: number
  completed: number
  remaining: number
  unassignedProfiles: number
  overdueTasks: number
  commitments: number
  blocked: number
  opportunities: number
}

/**
 * The 30-second team picture. Every figure is a canonical count already
 * present in the command center or the task rows; nothing is recomputed from a
 * second source.
 */
export function buildTeamOverview(input: TeamOverviewInput): TeamOverview {
  const blocked = input.tasks.filter((task) => task.status === 'WAITING' || Boolean(task.waitingOn)).length
  return {
    coverageCovered: input.coverage.counts.COVERED + input.coverage.counts.BACKUP_ACTIVE,
    coverageTotal: input.coverage.totalProfiles,
    coverageAtRisk: input.coverage.counts.AT_RISK + input.coverage.counts.UNCOVERED,
    operators: input.matrix.length,
    target: input.summary.target,
    completed: input.summary.completed,
    remaining: input.summary.remaining,
    unassignedProfiles: input.summary.unassignedProfiles,
    overdueTasks: input.summary.overdueTasks,
    commitments: input.followUpsOverdue + blocked,
    blocked,
    opportunities: input.opportunities,
  }
}
