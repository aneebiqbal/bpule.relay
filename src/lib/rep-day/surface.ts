/**
 * Rep daily surface — the eight things a rep must see on login.
 *
 * Pure projection over the canonical workspace payload. No I/O, no clocks, no
 * second scoring: every element is derived from `RepWorkspaceData` (targets,
 * accountability, Inbox truth, unified tasks, timeline) and the canonical
 * rep-day view. The surface is the contract the Rep Home renders, so the page
 * cannot invent a number the store did not produce.
 *
 * Deep links are routing, not presentation: an Upwork task opens its job
 * workspace, a conversation task opens `/chats` scoped to that lead, and a
 * commercial opportunity opens the existing inline Prepare surface.
 */
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import type { RepDayView } from '@/lib/rep-day/load'
import type { RepCoverageView } from '@/lib/coverage/load'
import type { UnifiedTask } from '@/lib/tasks/types'
import { V142_DOSSIERS } from '@/lib/opportunities/recovery-dossiers'
import { activityLabel } from '@/lib/accountability/default-targets'
import type { ActivityType } from '@/lib/domain/types'

export type RepOrigin = 'manual' | 'system'

export interface RepSurfaceProfile {
  profileId: string
  name: string
  channels: string[]
  target: number
  completed: number
  remaining: number
  status: string | null
  href: string
}

export interface RepSurfaceChannel {
  identityId: string
  name: string
  channel: string
  target: number
  completed: number
  remaining: number
  href: string
}

export interface RepSurfaceTarget {
  key: string
  label: string
  target: number
  completed: number
  remaining: number
  unit: 'count' | 'percent'
  measured: boolean
  seeded: boolean
  /** Completion is credited by the canonical accountability ledger. */
  origin: RepOrigin
}

export interface RepSurfaceCompleted {
  id: string
  label: string
  detail: string | null
  at: string
  origin: RepOrigin
  href: string | null
}

export interface RepSurfaceRemaining {
  key: 'replies' | 'followUps' | 'tasks' | 'targets'
  label: string
  count: number
  href: string
}

export interface RepSurfaceReply {
  id: string
  leadId: string
  company: string | null
  preview: string
  waited: string
  href: string
}

export interface RepSurfaceOverdue {
  id: string
  title: string
  dueAt: string
  waited: string
  href: string
  source: 'DERIVED' | 'ASSIGNED'
}

export type RepRelationship = 'opportunity' | 'talent' | 'partnership' | 'channel' | 'unknown'

export const RELATIONSHIP_LABELS: Record<RepRelationship, string> = {
  opportunity: 'Potential purchasing opportunity',
  talent: 'Talent relationship',
  partnership: 'Partnership / referral channel',
  channel: 'Channel preference',
  unknown: 'Unqualified',
}

export interface RepSurfaceOpportunity {
  id: string
  company: string
  title: string | null
  action: string
  relationship: RepRelationship
  href: string
  /** The primary action opens the existing inline Prepare surface. */
  prepare: boolean
}

export interface RepDailySurface {
  profiles: RepSurfaceProfile[]
  channels: RepSurfaceChannel[]
  targets: RepSurfaceTarget[]
  completed: RepSurfaceCompleted[]
  remaining: RepSurfaceRemaining[]
  replies: RepSurfaceReply[]
  overdue: RepSurfaceOverdue[]
  opportunities: RepSurfaceOpportunity[]
  counts: {
    profiles: number
    channels: number
    targetDone: number
    targetTotal: number
    completed: number
    remaining: number
    replies: number
    overdue: number
    opportunities: number
  }
}

// ── Relationship authority ───────────────────────────────────────────────────

const RELATIONSHIP_BY_LEAD = new Map(
  V142_DOSSIERS.map((dossier) => [dossier.leadId, dossier.relationship]),
)

/**
 * The six recovered dossiers keep their relationship type. A partnership,
 * talent relationship or channel preference is never presented as a deal.
 */
export function relationshipForLead(leadId: string | null | undefined): RepRelationship {
  if (!leadId) return 'unknown'
  return RELATIONSHIP_BY_LEAD.get(leadId) ?? 'unknown'
}

// ── Small pure helpers ───────────────────────────────────────────────────────

/** Stable id helpers. Unified ids carry a `derived:` / `assigned:` prefix. */
export function assignedIdFrom(id: string | null | undefined): string | null {
  if (!id || !id.startsWith('assigned:')) return null
  return id.slice('assigned:'.length)
}

export function isDerivedId(id: string | null | undefined): boolean {
  return Boolean(id && id.startsWith('derived:'))
}

function stripPrefix(id: string | null | undefined, prefix: string): string | null {
  if (!id || !id.startsWith(prefix)) return null
  return id.slice(prefix.length)
}

function upworkIdFrom(href: string | null | undefined): string | null {
  if (!href) return null
  const match = /\/upwork\/([^/?]+)/.exec(href)
  return match?.[1] ?? null
}

function opportunityIdFrom(value: string | null | undefined): string | null {
  if (!value) return null
  return stripPrefix(value, 'dossier:') ?? stripPrefix(value, 'opportunity:') ?? null
}

/** Age text against a supplied now, so server and client agree. */
export function waitedText(iso: string | null | undefined, now: number): string {
  if (!iso) return '—'
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return '—'
  const minutes = Math.max(0, Math.round((now - then) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours}h`
  return `${Math.round(hours / 24)}d`
}

function isOpenTask(task: UnifiedTask): boolean {
  return task.status === 'OPEN' || task.status === 'IN_PROGRESS' || task.status === 'WAITING'
}

// ── Deep links ───────────────────────────────────────────────────────────────

export interface RepLinkTarget {
  id?: string | null
  source?: 'DERIVED' | 'ASSIGNED' | null
  kind?: string | null
  type?: string | null
  channel?: string | null
  commercialIntent?: string | null
  leadId?: string | null
  jobId?: string | null
  href?: string | null
  destination?: string | null
}

export interface RepDeepLink {
  href: string
  /** True when the primary action opens the inline Prepare surface in place. */
  prepare: boolean
}

/**
 * Route one task to its canonical surface.
 *
 * - Upwork → `/upwork/<job>` (the job workspace).
 * - Conversation (reply / first message / follow-up) → `/chats` scoped to the
 *   lead, so the rep lands in the actual thread.
 * - Commercial opportunity → the existing inline Prepare surface; the row
 *   itself still links to the dossier/lead for full context.
 */
export function repTaskDeepLink(target: RepLinkTarget): RepDeepLink {
  const fallback = target.destination ?? target.href ?? '/dashboard'

  if (target.jobId) return { href: `/upwork/${target.jobId}`, prepare: false }
  if (target.channel === 'upwork' || target.type === 'UPWORK') {
    const jobId = upworkIdFrom(target.href) ?? upworkIdFrom(target.destination)
    if (jobId) return { href: `/upwork/${jobId}`, prepare: false }
  }

  const isConversation =
    target.kind === 'REPLY' || target.kind === 'SEND_MESSAGE' || target.kind === 'CONNECT' || target.type === 'INBOX_REPLY'
  const isFollowUp = target.kind === 'FOLLOW_UP' || target.type === 'FOLLOW_UP'
  if (target.leadId && (isConversation || isFollowUp || target.channel === 'linkedin')) {
    const view = isFollowUp ? 'followups' : 'waiting_me'
    return {
      href: `/chats?lead=${encodeURIComponent(target.leadId)}&view=${view}`,
      prepare: false,
    }
  }

  const isCommercial =
    target.type === 'OPPORTUNITY' || target.commercialIntent === 'opportunity' || target.kind === 'PROPOSAL'
  if (isCommercial) {
    const opportunityId = opportunityIdFrom(target.id) ?? opportunityIdFrom(target.href)
    const href = opportunityId
      ? `/opportunities/${opportunityId}`
      : target.leadId
        ? `/leads/${target.leadId}`
        : fallback
    return { href, prepare: true }
  }

  if (target.source === 'ASSIGNED') {
    const assignedId = assignedIdFrom(target.id)
    if (assignedId) return { href: `/tasks?task=assigned:${assignedId}`, prepare: false }
  }

  return { href: fallback, prepare: false }
}

/** The one obvious next-action label for a task. */
export function repNextActionLabel(target: RepLinkTarget): string {
  if (target.type === 'UPWORK' || target.jobId || target.channel === 'upwork') return 'Open job'
  const link = repTaskDeepLink(target)
  if (link.prepare) return 'Prepare'
  if (target.kind === 'REPLY' || target.type === 'INBOX_REPLY') return 'Reply'
  if (target.kind === 'FOLLOW_UP' || target.type === 'FOLLOW_UP') return 'Follow up'
  if (target.kind === 'MEETING') return 'Coordinate'
  // An assigned task's one completion control lives in My tasks; the ranked row
  // opens the task rather than offering a second completion path.
  return 'Open'
}

// ── Completion ───────────────────────────────────────────────────────────────

export interface RepCompletionAction {
  id: string
  label: string
  endpoint: string
  method: 'PATCH' | 'POST'
  body: Record<string, unknown>
  /** `task` writes task_events; `activity` writes action_events + daily_accountability. */
  credits: 'task' | 'activity'
  /** Manual completion is always rep-reported, never system-recorded. */
  origin: 'manual'
}

/**
 * The one contextual completion for an assigned task. Derived work (replies,
 * follow-ups, outreach) is credited by the send itself, so it never offers a
 * manual completion — that would let a rep log work Relay cannot verify.
 */
export function repCompletionForTask(task: {
  id: string | null | undefined
  source?: string | null
  status?: string | null
}): RepCompletionAction | null {
  const assignedId = assignedIdFrom(task.id)
  if (task.source !== 'ASSIGNED' || !assignedId) return null
  if (task.status === 'DONE' || task.status === 'CANCELLED') return null
  return {
    id: `complete:${assignedId}`,
    label: 'Mark done',
    endpoint: `/api/tasks/${assignedId}`,
    method: 'PATCH',
    body: { action: 'complete' },
    credits: 'task',
    origin: 'manual',
  }
}

/**
 * Manual completion of one target lane. Uses the single canonical writer
 * (`record_activity_event` via `/api/accountability/event`), so no second
 * completion store exists. `sourceEventId` makes the credit exactly-once.
 */
export function repCompletionForTarget(input: {
  identityId: string
  activityType: string
  businessDate: string
  idempotencyKey?: string
  label?: string
}): RepCompletionAction {
  const sourceEventId =
    input.idempotencyKey ?? `manual:${input.identityId}:${input.activityType}:${input.businessDate}`
  return {
    id: `log:${input.identityId}:${input.activityType}`,
    label: input.label ?? 'Log completion',
    endpoint: '/api/accountability/event',
    method: 'POST',
    body: {
      revenueIdentityId: input.identityId,
      activityType: input.activityType,
      sourceEventId,
    },
    credits: 'activity',
    origin: 'manual',
  }
}

// ── Derivation ───────────────────────────────────────────────────────────────

function targetsFromRepDay(repDay?: RepDayView | null): RepSurfaceTarget[] {
  return (repDay?.commitments ?? []).map((row) => ({
    key: row.key,
    label: row.label,
    target: row.target,
    completed: row.completed,
    remaining: row.remaining,
    unit: row.unit,
    measured: row.measured,
    seeded: row.seeded,
    origin: 'system' as const,
  }))
}

function targetsFromSummary(data: RepWorkspaceData): RepSurfaceTarget[] {
  const rows: RepSurfaceTarget[] = []
  for (const identity of data.targetSummary?.byIdentity ?? []) {
    for (const target of identity.targets ?? []) {
      const targetValue = target.personalTargetCount ?? target.targetCount
      if (targetValue <= 0 && target.completedCount <= 0) continue
      rows.push({
        key: `${identity.revenueIdentityId}:${target.activityType}`,
        label: activityLabel(target.activityType as ActivityType),
        target: targetValue,
        completed: target.completedCount,
        remaining: target.remaining,
        unit: 'count',
        measured: targetValue > 0,
        seeded: false,
        origin: 'system',
      })
    }
  }
  return rows
}

function channelsFromIdentities(data: RepWorkspaceData): RepSurfaceChannel[] {
  return (data.identities ?? []).map((identity) => {
    const targets = identity.targets ?? []
    return {
      identityId: identity.revenueIdentityId,
      name: identity.identityName,
      channel: identity.channel,
      target: targets.reduce((sum, t) => sum + (t.personalTargetCount ?? t.targetCount), 0),
      completed: targets.reduce((sum, t) => sum + t.completedCount, 0),
      remaining: targets.reduce((sum, t) => sum + Math.max(0, t.remaining), 0),
      href: `/workspace/${identity.revenueIdentityId}`,
    }
  })
}

function profilesFromToday(data: RepWorkspaceData): RepSurfaceProfile[] {
  return (data.profilesToday ?? []).map((profile) => ({
    profileId: profile.profileId,
    name: profile.name,
    channels: profile.channels,
    target: profile.personalTarget ?? profile.targetCount,
    completed: profile.completedCount,
    remaining: profile.remaining,
    status: profile.status,
    href: profile.identityIds[0] ? `/workspace/${profile.identityIds[0]}` : '/team/profiles',
  }))
}

function completedFromTimeline(data: RepWorkspaceData): RepSurfaceCompleted[] {
  if (data.completedActivities) return data.completedActivities
  // The canonical timeline is action_events / task_events — Relay-recorded.
  // Internal notes are conversation, not completed work, so they never count.
  return (data.activity ?? [])
    .filter((row) => !row.id.startsWith('note:'))
    .map((row) => ({
      id: row.id,
      label: row.event,
      detail: row.result ?? row.leadLabel ?? null,
      at: row.at,
      origin: 'system' as const,
      href: row.href,
    }))
}

function repliesFromTasks(data: RepWorkspaceData, now: number): RepSurfaceReply[] {
  return (data.unifiedTasks ?? [])
    .filter((task) => task.kind === 'REPLY' && isOpenTask(task))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(0, 5)
    .map((task) => ({
      id: task.id,
      leadId: task.leadId ?? '',
      company: task.companyName ?? task.profileName ?? 'Client',
      preview: task.reason || task.title,
      waited: waitedText(task.createdAt, now),
      href: repTaskDeepLink({
        id: task.id,
        source: task.source,
        kind: task.kind,
        channel: task.channel,
        leadId: task.leadId,
        href: task.action?.href,
      }).href,
    }))
    .filter((reply) => Boolean(reply.leadId))
}

function isOverdueTask(task: UnifiedTask, now: number): boolean {
  if (!isOpenTask(task)) return false
  if (task.dueAt) {
    const due = Date.parse(task.dueAt)
    return Number.isFinite(due) && due < now
  }
  // A derived reply waiting past the mild window is overdue without an
  // invented due date.
  if (task.source === 'DERIVED' && task.kind === 'REPLY') {
    const age = now - Date.parse(task.createdAt)
    return Number.isFinite(age) && age > 4 * 3_600_000
  }
  return false
}

function overdueFromTasks(data: RepWorkspaceData, now: number): RepSurfaceOverdue[] {
  return (data.unifiedTasks ?? [])
    .filter((task) => isOverdueTask(task, now))
    .sort((a, b) => {
      const aDue = a.dueAt ? Date.parse(a.dueAt) : Date.parse(a.createdAt)
      const bDue = b.dueAt ? Date.parse(b.dueAt) : Date.parse(b.createdAt)
      return aDue - bDue
    })
    .slice(0, 5)
    .map((task) => {
      const dueAt = task.dueAt ?? task.createdAt
      return {
        id: task.id,
        title: task.title,
        dueAt,
        waited: waitedText(dueAt, now),
        href: repTaskDeepLink({
          id: task.id,
          source: task.source,
          kind: task.kind,
          channel: task.channel,
          leadId: task.leadId,
          href: task.action?.href,
        }).href,
        source: task.source,
      }
    })
}

function opportunitiesFromTasks(data: RepWorkspaceData): RepSurfaceOpportunity[] {
  const fromTasks = (data.unifiedTasks ?? [])
    .filter(
      (task) =>
        isOpenTask(task) &&
        (task.commercialIntent === 'opportunity' ||
          (task.source === 'DERIVED' && (task.kind === 'RESEARCH' || task.kind === 'PROPOSAL'))),
    )
    .map((task) => {
      const link = repTaskDeepLink({
        id: task.id,
        source: task.source,
        kind: task.kind,
        channel: task.channel,
        commercialIntent: task.commercialIntent,
        leadId: task.leadId,
        href: task.action?.href,
      })
      return {
        id: task.id,
        company: task.companyName ?? task.profileName ?? 'Opportunity',
        title: task.title,
        action: task.nextAction ?? task.reason ?? 'Review the evidence and choose a next action',
        relationship: relationshipForLead(task.leadId),
        href: link.href,
        prepare: link.prepare,
      }
    })

  const fromDossiers = (data.v9?.dossiers ?? []).map((dossier) => ({
    id: `dossier:${dossier.id}`,
    company: dossier.companyName ?? 'Opportunity',
    title: dossier.title ?? 'Qualified opportunity',
    action: dossier.recommendedAction ?? 'Review the evidence and choose a next action',
    // A discovery dossier is a potential opportunity, never a confirmed deal.
    relationship: 'unknown' as const,
    href: `/opportunities/${dossier.id}`,
    prepare: true,
  }))

  const seen = new Set<string>()
  const merged: RepSurfaceOpportunity[] = []
  for (const row of [...fromTasks, ...fromDossiers]) {
    const key = row.id.replace(/^derived:/, '')
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(row)
  }
  return merged.slice(0, 6)
}

/**
 * Derive the eight rep-day elements. Pure and deterministic for a given
 * `now`, so the server render, the hydration pass and the tests agree.
 */
export function deriveRepDailySurface(input: {
  data: RepWorkspaceData
  repDay?: RepDayView | null
  coverage?: RepCoverageView | null
  now?: number
}): RepDailySurface {
  const data = input.data
  const now = input.now ?? Date.now()
  const repDay = input.repDay ?? data.repDay ?? null

  const profiles = profilesFromToday(data)
  const channels = channelsFromIdentities(data)
  const targets = repDay?.commitments?.length ? targetsFromRepDay(repDay) : targetsFromSummary(data)
  const completed = completedFromTimeline(data)
  const replies = repliesFromTasks(data, now)
  const overdue = overdueFromTasks(data, now)
  const opportunities = opportunitiesFromTasks(data)

  const openTasks = (data.unifiedTasks ?? []).filter(isOpenTask)
  const assignedOpen = openTasks.filter((task) => task.source === 'ASSIGNED')
  const replyTasks = openTasks.filter((task) => task.kind === 'REPLY')
  const followUpTasks = openTasks.filter((task) => task.kind === 'FOLLOW_UP')
  const targetRemaining = data.targetSummary?.totalRemaining ?? 0

  // The rep-day inbox counts are the canonical authority. The task counts are
  // a fallback for a missing day payload, never a competing number — showing
  // the task count over the inbox count made Rep Home read 21 while /chats
  // showed 2 for the same day.
  const repliesWaiting = data.day?.repliesWaiting ?? replyTasks.length
  const followUpsDue = data.day?.followUpsDue ?? followUpTasks.length
  const remaining: RepSurfaceRemaining[] = [
    { key: 'replies', label: 'Client replies', count: repliesWaiting, href: '/chats?view=waiting_me' },
    { key: 'followUps', label: 'Follow-ups', count: followUpsDue, href: '/chats?view=followups' },
    { key: 'tasks', label: 'Assigned tasks', count: assignedOpen.length, href: '/tasks?view=today' },
    { key: 'targets', label: 'Target actions', count: targetRemaining, href: '/dashboard#targets' },
  ]

  return {
    profiles,
    channels,
    targets,
    completed,
    remaining,
    replies,
    overdue,
    opportunities,
    counts: {
      profiles: profiles.length,
      channels: channels.length,
      targetDone: data.targetSummary?.totalCompleted ?? 0,
      targetTotal: data.targetSummary?.totalTarget ?? 0,
      completed: completed.length,
      remaining: remaining.reduce((sum, row) => sum + row.count, 0),
      replies: remaining[0].count,
      overdue: overdue.length,
      opportunities: opportunities.length,
    },
  }
}
