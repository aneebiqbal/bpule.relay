'use client'

/**
 * Relay — Rep Home: the representative's daily command center.
 *
 * Composition: one decision block (progress), one prioritized execution queue,
 * and a context rail (manager attention, coaching, Upwork). Every figure is a
 * canonical projection over `RepWorkspaceData`; nothing is invented here.
 * Check-in state is reported separately from recorded activity.
 */
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, ChevronRight, Clock3 } from 'lucide-react'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import type { UnifiedTask } from '@/lib/tasks/types'
import type { RepCoverageView } from '@/lib/coverage/load'
import type { DailyAction } from '@/lib/daily-actions/types'
import { projectDailyActions } from '@/lib/daily-actions/project'
import { deriveQueueAnswer } from '@/lib/rep-home/execution-queue'
import { REP_V3_PRIMARY_CTA } from '@/lib/rep-home/v3-present'
import { relativeWait } from '@/lib/rep-home/action-presentation'
import { selectAssignedOpenTasks, selectAssignedOverdueTasks } from '@/lib/tasks/rank-unified-tasks'
import { RepDayControl, repDayStartTime } from '@/components/coverage/rep-day-control'
import { RepProfilesToday } from '@/components/coverage/rep-profiles-today'
import { ProfileOptimizationCard } from '@/components/coverage/profile-optimization-card'
import { AssignedWorkLanes } from '@/components/rep/assigned-work-lanes'
import { AcknowledgementBanner } from '@/components/coverage/acknowledgement-banner'
import { UpworkRepHomeSummary } from '@/components/upwork/rep-home-summary'
import { RepHomeTrend } from '@/components/rep/rep-home-trend'
import { RepCompletionButton } from '@/components/rep/rep-completion-button'
import { ProfileSwitcher } from '@/components/shell/profile-switcher'
import {
  deriveRepDailySurface,
  repCompletionForTarget,
  repCompletionForTask,
  repNextActionLabel,
  repTaskDeepLink,
  waitedText,
  RELATIONSHIP_LABELS,
  type RepDeepLink,
  type RepRelationship,
} from '@/lib/rep-day/surface'
import {
  OpsAvatar,
  OpsChip,
  OpsEyebrow,
  OpsMeter,
  OpsPageHeader,
  OpsPanel,
  OpsPanelHeader,
  OpsRing,
  OpsStatStrip,
} from '@/components/ops/kit'

function toPriority(priority: UnifiedTask['priority']): 'critical' | 'high' | 'normal' | 'watch' {
  if (priority === 'CRITICAL') return 'critical'
  if (priority === 'HIGH') return 'high'
  if (priority === 'LOW') return 'watch'
  return 'normal'
}

/** Map the deterministic urgency class onto the existing visual priority scale. */
function fromUrgency(urgency: DailyAction['urgency']): UnifiedTask['priority'] {
  if (urgency === 'P0' || urgency === 'P1') return 'CRITICAL'
  if (urgency === 'P2') return 'HIGH'
  if (urgency === 'P6') return 'LOW'
  return 'NORMAL'
}

const PRIORITY_DOT: Record<'critical' | 'high' | 'normal' | 'watch', string> = {
  critical: 'bg-ops-danger',
  high: 'bg-ops-warning',
  watch: 'bg-ops-cobalt',
  normal: 'bg-ops-stone/60',
}

const PRIORITY_TEXT: Record<'critical' | 'high' | 'normal' | 'watch', string> = {
  critical: 'text-ops-danger',
  high: 'text-ops-warning',
  watch: 'text-ops-cobalt',
  normal: 'text-ops-graphite',
}

function PriorityMark({ priority }: { priority: 'critical' | 'high' | 'normal' | 'watch' }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.12em] ${PRIORITY_TEXT[priority]}`}>
      <span className={`size-1.5 rounded-full ${PRIORITY_DOT[priority]}`} aria-hidden />
      {priority === 'normal' ? 'Normal' : priority}
    </span>
  )
}

function actionLabel(action: DailyAction, inboxCtaById?: Map<string, string>): string {
  if (action.type === 'INBOX_REPLY') return inboxCtaById?.get(action.id) ?? 'Reply'
  switch (action.type) {
    case 'TASK':
      return 'Open task'
    case 'FOLLOW_UP':
      return 'Follow up'
    case 'TARGET':
      return 'Continue'
    case 'COVERAGE':
      return 'Review coverage'
    case 'READINESS':
      return 'Confirm access'
    case 'UPWORK':
      return 'Open job'
    case 'OPPORTUNITY':
      return 'Open opportunity'
  }
}

function primaryActionLabel(action: DailyAction, inboxCtaById?: Map<string, string>): string {
  if (action.type === 'INBOX_REPLY') return inboxCtaById?.get(action.id) ?? 'Reply'
  switch (action.type) {
    case 'FOLLOW_UP':
      return 'Follow up'
    case 'UPWORK':
    case 'OPPORTUNITY':
    case 'TASK':
      return 'Open'
    default:
      return actionLabel(action, inboxCtaById)
  }
}

/** Deep link for one ranked DailyAction, routed by its canonical surface. */
function deepLinkForAction(
  action: DailyAction,
  workspaceByProfileId?: Map<string, string>,
): RepDeepLink {
  if (action.type === 'TARGET') {
    const profileId = action.id.startsWith('target:') ? action.id.slice('target:'.length) : null
    const identityId = profileId ? workspaceByProfileId?.get(profileId) : null
    if (identityId) return { href: `/workspace/${identityId}`, prepare: false }
  }
  const unifiedId = action.id.startsWith('task:') ? action.id.slice('task:'.length) : null
  return repTaskDeepLink({
    id: action.id,
    source: unifiedId?.startsWith('assigned:') ? 'ASSIGNED' : 'DERIVED',
    type: action.type,
    channel: action.channel,
    leadId: action.leadId,
    href: action.destination,
  })
}

/** Deep link for one unified task. */
function deepLinkForTask(task: UnifiedTask): RepDeepLink {
  return repTaskDeepLink({
    id: task.id,
    source: task.source,
    kind: task.kind,
    channel: task.channel,
    commercialIntent: task.commercialIntent,
    leadId: task.leadId,
    href: task.action?.href,
  })
}

function nextLabelForAction(action: DailyAction, inboxCtaById?: Map<string, string>): string {
  const unifiedId = action.id.startsWith('task:') ? action.id.slice('task:'.length) : null
  const label = repNextActionLabel({
    id: action.id,
    source: unifiedId?.startsWith('assigned:') ? 'ASSIGNED' : 'DERIVED',
    type: action.type,
    channel: action.channel,
    leadId: action.leadId,
    href: action.destination,
  })
  return label === 'Open' ? primaryActionLabel(action, inboxCtaById) : label
}

function upNextActionText(data: RepWorkspaceData): string {
  if (data.isWorkingDay === false) return 'Next: no target work due today. Answer anyone who replied.'
  const profiles = data.profilesToday ?? []
  const next = profiles.find((p) => p.remaining > 0)
  if (next) return `Next: continue ${next.name} · ${next.channels[0] ?? 'channel'} — ${next.remaining} actions remaining.`
  if (data.repDay && data.repDay.state !== 'CLOSED') return 'Next: close out today when you are done.'
  return 'Next: no remaining target work today.'
}

type QueueFilter = 'all' | 'INBOX_REPLY' | 'FOLLOW_UP' | 'TASK' | 'OPPORTUNITY'

const QUEUE_FILTERS: Array<{ value: QueueFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'INBOX_REPLY', label: 'Clients' },
  { value: 'FOLLOW_UP', label: 'Follow-ups' },
  { value: 'TASK', label: 'Tasks' },
  { value: 'OPPORTUNITY', label: 'Opportunities' },
]

const RELATIONSHIP_TONE: Record<RepRelationship, 'neutral' | 'warning' | 'cobalt'> = {
  opportunity: 'cobalt',
  talent: 'warning',
  partnership: 'warning',
  channel: 'warning',
  unknown: 'neutral',
}

export function V4RepHome({
  data,
  role,
  greeting,
  coverage,
  now,
}: {
  data: RepWorkspaceData
  role: 'admin' | 'rep' | 'sourcer' | 'manager'
  /** Server-computed in the viewer's timezone so SSR and hydration agree. */
  greeting: string
  /** Today's own + temporarily covered profiles. */
  coverage?: RepCoverageView | null
  /** Server-computed epoch so the projection is identical on both renders. */
  now?: number
}) {
  const router = useRouter()
  const unified = useMemo(() => data.unifiedTasks ?? [], [data.unifiedTasks])
  const assignedOpen = useMemo(() => selectAssignedOpenTasks(unified), [unified])
  const assignedOverdue = useMemo(() => selectAssignedOverdueTasks(unified), [unified])
  const assignedUnread = useMemo(
    () => assignedOpen.reduce((sum, task) => sum + (task.unreadCount ?? 0), 0),
    [assignedOpen],
  )
  const isWorkingDay = data.isWorkingDay
  const inboxCtaById = useMemo(() => {
    const labels = new Map<string, string>()
    for (const task of unified) {
      if (task.kind === 'REPLY' || task.kind === 'SEND_MESSAGE') {
        labels.set(`task:${task.id}`, task.action.label)
      }
    }
    return labels
  }, [unified])
  const nextActions = useMemo(() => {
    const actions = projectDailyActions({ data, coverage: coverage ?? data.coverage, now: now ?? 0, limit: 8 })
    return isWorkingDay ? actions : actions.filter((action) => action.type !== 'TARGET')
  }, [data, coverage, now, isWorkingDay])
  const queueAnswer = useMemo(
    () =>
      deriveQueueAnswer({
        data,
        actions: nextActions,
        assignedOpen: assignedOpen.length,
        assignedOverdue: assignedOverdue.length,
      }),
    [data, nextActions, assignedOpen, assignedOverdue],
  )
  const workspaceByProfileId = useMemo(() => {
    const map = new Map<string, string>()
    for (const profile of data.profilesToday ?? []) {
      if (profile.identityIds[0]) map.set(profile.profileId, profile.identityIds[0])
    }
    return map
  }, [data.profilesToday])
  const surface = useMemo(
    () => deriveRepDailySurface({ data, repDay: data.repDay, coverage: coverage ?? data.coverage, now }),
    [data, coverage, now],
  )
  const loggableTargets = useMemo(() => {
    const rows: Array<{ identityId: string; activityType: string; label: string; remaining: number }> = []
    for (const identity of data.targetSummary?.byIdentity ?? []) {
      for (const target of identity.targets ?? []) {
        const personal = target.personalTargetCount ?? target.targetCount
        if (personal <= 0 || target.remaining <= 0) continue
        rows.push({
          identityId: identity.revenueIdentityId,
          activityType: target.activityType,
          label: `${identity.identityName} · ${data.activityLabels?.[target.activityType] ?? target.activityType}`,
          remaining: target.remaining,
        })
      }
    }
    return rows.sort((a, b) => b.remaining - a.remaining).slice(0, 4)
  }, [data.targetSummary])

  const targetTotal = data.targetSummary?.totalTarget ?? 0
  const targetDone = data.targetSummary?.totalCompleted ?? 0
  const targetRemaining = data.targetSummary?.totalRemaining ?? 0
  const started = repDayStartTime(data.repDay)
  const targetProgressPct =
    isWorkingDay && targetTotal > 0 ? Math.min(100, Math.round((targetDone / targetTotal) * 100)) : 0

  const [expanded, setExpanded] = useState<string | null>(null)
  const [filter, setFilter] = useState<QueueFilter>('all')
  const toggleExpanded = (id: string) => setExpanded((current) => (current === id ? null : id))

  const filterCounts = useMemo(() => {
    const counts: Record<QueueFilter, number> = {
      all: nextActions.length,
      INBOX_REPLY: 0,
      FOLLOW_UP: 0,
      TASK: 0,
      OPPORTUNITY: 0,
    }
    for (const action of nextActions) {
      if (action.type === 'INBOX_REPLY') counts.INBOX_REPLY += 1
      else if (action.type === 'FOLLOW_UP') counts.FOLLOW_UP += 1
      else if (action.type === 'TASK') counts.TASK += 1
      else if (action.type === 'OPPORTUNITY') counts.OPPORTUNITY += 1
    }
    return counts
  }, [nextActions])

  const visibleActions = useMemo(
    () => (filter === 'all' ? nextActions : nextActions.filter((action) => action.type === filter)),
    [nextActions, filter],
  )

  // The oldest client reply is the one decision the rep must not miss.
  const oldestReply = surface.replies[0] ?? null
  const repliesWaiting = data.day.repliesWaiting
  const waitingOnClient = data.day.waitingOnClient
  const followUpsDue = data.day.followUpsDue
  const recordedToday = surface.completed.length
  const manualToday = surface.completed.filter((row) => row.origin === 'manual').length
  const systemToday = recordedToday - manualToday

  // Manager attention: work only the manager can unblock, plus readiness gaps.
  const attention = useMemo(() => {
    const items: Array<{ key: string; label: string; href: string; tone: 'danger' | 'warning' | 'cobalt' }> = []
    if (assignedOverdue.length > 0) {
      items.push({
        key: 'overdue',
        label: `${assignedOverdue.length} assigned task${assignedOverdue.length === 1 ? '' : 's'} overdue`,
        href: '/tasks?source=ASSIGNED&view=overdue',
        tone: 'danger',
      })
    }
    if (assignedUnread > 0) {
      items.push({
        key: 'unread',
        label: `${assignedUnread} unread comment${assignedUnread === 1 ? '' : 's'} on your work`,
        href: '/tasks?source=ASSIGNED&view=all',
        tone: 'warning',
      })
    }
    const readiness = new Map((coverage ?? data.coverage)?.readiness?.map((row) => [row.profileId, row.ready]) ?? [])
    const profiles = coverage ?? data.coverage
    if (profiles) {
      const pending = [...profiles.own, ...profiles.covering].filter((profile) => !readiness.get(profile.profileId)).length
      if (pending > 0) {
        items.push({
          key: 'access',
          label: `${pending} profile${pending === 1 ? ' needs' : 's need'} access confirmation`,
          href: '/dashboard#profiles',
          tone: 'warning',
        })
      }
    }
    return items.slice(0, 4)
  }, [assignedOverdue.length, assignedUnread, coverage, data.coverage])

  // Coaching: the most recent manager comment on assigned work, plus training.
  const latestFeedback = useMemo(() => {
    const withComment = assignedOpen
      .filter((task) => task.latestComment)
      .sort((a, b) => Date.parse(b.latestComment!.createdAt) - Date.parse(a.latestComment!.createdAt))[0]
    return withComment ?? null
  }, [assignedOpen])
  const trainingDay = data.v9?.trainingDay ?? null

  return (
    <div className="space-y-5">
      <OpsPageHeader
        eyebrow="My day"
        title={`Good ${greeting}, ${data.rep.name.split(' ')[0]}`}
        description={
          isWorkingDay
            ? 'Progress, people waiting, and the one thing to do next.'
            : 'Day off — numbers are not due. Still answer anyone who replied.'
        }
        meta={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <RepDayControl repDay={data.repDay} />
            {started && <span className="text-[12px] text-ops-graphite">Started {started}</span>}
            <span className="hidden h-3 w-px bg-ops-line sm:block" aria-hidden />
            <span className="text-[12px] text-ops-graphite">
              <span className="font-medium text-ops-ink">{targetDone}</span>
              <span className="text-ops-stone"> / {targetTotal} target</span>
            </span>
            <span className="hidden h-3 w-px bg-ops-line sm:block" aria-hidden />
            <span className="text-[12px] text-ops-graphite">
              <span className="font-medium text-ops-ink">{data.repDay?.businessDate ?? ''}</span>
            </span>
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ProfileSwitcher role={role} />
            <Link
              href={REP_V3_PRIMARY_CTA.href}
              className="inline-flex items-center gap-1.5 rounded-lg bg-ops-ink px-3.5 py-2 text-[13px] font-medium text-ops-surface transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
            >
              {REP_V3_PRIMARY_CTA.label}
            </Link>
            <Link
              href="/chats"
              className="inline-flex items-center gap-1.5 rounded-lg border border-ops-line bg-ops-surface px-3 py-2 text-[13px] font-medium text-ops-ink transition-colors hover:bg-ops-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
            >
              Open Inbox
            </Link>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {/* ── Daily progress ─────────────────────────────────────────── */}
          <OpsPanel>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="flex items-center gap-4">
                <OpsRing
                  value={targetProgressPct}
                  size={92}
                  stroke={9}
                  tone={targetProgressPct >= 100 ? 'success' : targetProgressPct > 0 ? 'accent' : 'neutral'}
                  label="Today's target completion"
                >
                  <span className="text-[17px] font-semibold leading-none tabular-nums text-ops-ink">
                    {targetProgressPct}%
                  </span>
                </OpsRing>
                <div className="min-w-0">
                  <OpsEyebrow>Daily target</OpsEyebrow>
                  <p className="mt-1.5 text-[15px] font-medium text-ops-ink">
                    <span className="tabular-nums">{targetDone}</span>{' '}
                    <span className="text-ops-stone">/ {targetTotal}</span>
                  </p>
                  <p className="mt-0.5 text-[12px] text-ops-graphite">
                    {isWorkingDay ? `${targetRemaining} remaining` : 'No target due today'}
                  </p>
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <OpsStatStrip
                  columns={2}
                  items={[
                    {
                      key: 'replies',
                      label: 'Client replies',
                      value: repliesWaiting,
                      hint: 'waiting on you',
                      tone: repliesWaiting > 0 ? 'warning' : 'neutral',
                      href: '/chats?view=waiting_me',
                      definition: 'Canonical Inbox authority: the latest meaningful message is a client reply.',
                    },
                    {
                      key: 'followups',
                      label: 'Follow-ups due',
                      value: followUpsDue,
                      hint: 'scheduled',
                      href: '/chats?view=followups',
                      definition: 'Follow-ups that are due to send today.',
                    },
                    {
                      key: 'waiting',
                      label: 'Waiting on clients',
                      value: waitingOnClient,
                      hint: 'awaiting reply',
                      tone: 'neutral',
                      href: '/chats?view=waiting_them',
                      definition: 'Canonical Inbox authority: the latest meaningful message is outbound.',
                    },
                    {
                      key: 'overdue',
                      label: 'Overdue',
                      value: surface.overdue.length,
                      hint: 'past due',
                      tone: surface.overdue.length > 0 ? 'danger' : 'neutral',
                      href: '/tasks?view=overdue',
                      definition: 'Open work past its due date.',
                    },
                    {
                      key: 'recorded',
                      label: 'Recorded today',
                      value: recordedToday,
                      hint: `${manualToday} manual · ${systemToday} system`,
                      definition: 'Activity credited to the canonical ledger today. Check-in is not activity.',
                    },
                  ]}
                />
              </div>
            </div>
            {isWorkingDay && loggableTargets.length > 0 && (
              <div className="mt-4 border-t border-ops-line/70 pt-4">
                <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">
                  Log a completion
                </p>
                <ul className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {loggableTargets.map((row) => (
                    <li key={`${row.identityId}:${row.activityType}`} className="flex items-center justify-between gap-3">
                      <p className="min-w-0 truncate text-[12px] text-ops-graphite">
                        {row.label}
                        <span className="text-ops-stone"> · {row.remaining} left</span>
                      </p>
                      <RepCompletionButton
                        action={repCompletionForTarget({
                          identityId: row.identityId,
                          activityType: row.activityType,
                          businessDate: data.repDay?.businessDate ?? '',
                          label: 'Log',
                        })}
                        makeAction={() =>
                          repCompletionForTarget({
                            identityId: row.identityId,
                            activityType: row.activityType,
                            businessDate: data.repDay?.businessDate ?? '',
                            idempotencyKey: `manual:${row.identityId}:${row.activityType}:${data.repDay?.businessDate ?? ''}:${crypto.randomUUID()}`,
                            label: 'Log',
                          })
                        }
                        className="shrink-0"
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </OpsPanel>

          {/* ── Assigned work lanes ─────────────────────────────────────── */}
          <AssignedWorkLanes
            rows={data.targetSummary?.byIdentity ?? []}
            labels={data.activityLabels ?? {}}
            channelLabels={data.channelLabels ?? {}}
            isWorkingDay={isWorkingDay}
          />

          {/* ── Execution queue ────────────────────────────────────────── */}
          <OpsPanel>
            <OpsPanelHeader
              eyebrow="Execution queue"
              title="Do this next"
              hint={queueAnswer.hint}
              action={
                <Link
                  href="/tasks?view=today"
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                >
                  All today <ChevronRight className="size-3.5" aria-hidden />
                </Link>
              }
            />

            {repliesWaiting > 0 && oldestReply && (
              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-ops-accent/5 px-3.5 py-2.5 ring-1 ring-ops-accent/15">
                <span className="size-1.5 shrink-0 rounded-full bg-ops-accent" aria-hidden />
                <p className="min-w-0 flex-1 text-[12px] text-ops-graphite">
                  <span className="font-medium text-ops-ink">{repliesWaiting} client{repliesWaiting === 1 ? '' : 's'} waiting</span>
                  <span className="text-ops-stone"> · oldest {oldestReply.waited} — {oldestReply.company}</span>
                </p>
                <button
                  type="button"
                  onClick={() => setFilter('INBOX_REPLY')}
                  className="shrink-0 rounded-md bg-ops-ink px-2.5 py-1 text-[11px] font-medium text-ops-surface transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                >
                  Answer clients
                </button>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter the execution queue">
              {QUEUE_FILTERS.map((option) => {
                const count = filterCounts[option.value]
                const isActive = filter === option.value
                if (option.value !== 'all' && count === 0) return null
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setFilter(option.value)}
                    className={
                      isActive
                        ? 'rounded-full bg-ops-ink px-2.5 py-1 text-[11px] font-medium text-ops-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40'
                        : 'rounded-full border border-ops-line bg-ops-surface px-2.5 py-1 text-[11px] font-medium text-ops-graphite transition-colors hover:text-ops-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40'
                    }
                  >
                    {option.label}
                    {option.value !== 'all' ? <span className="ml-1 tabular-nums opacity-70">{count}</span> : null}
                  </button>
                )
              })}
            </div>

            {visibleActions.length > 0 ? (
              <ol className="mt-3 divide-y divide-ops-line/70 overflow-hidden rounded-xl ring-1 ring-ops-line">
                {visibleActions.map((action: DailyAction, index) => {
                  const isOpen = expanded === action.id
                  const link = deepLinkForAction(action, workspaceByProfileId)
                  const nextLabel = nextLabelForAction(action, inboxCtaById)
                  const facts: Array<[string, string]> = [
                    ['Why it matters', action.reason],
                    ['Do this', action.nextAction?.trim() || 'Act on this now'],
                    ['Evidence', action.evidence?.trim() || '—'],
                    ['Prepare', action.preparation?.trim() || '—'],
                    ['Next milestone', action.nextMilestone?.trim() || '—'],
                  ]
                  return (
                    <li key={action.id} className="transition-colors hover:bg-ops-surface-2/60">
                      <div className="flex items-start gap-3 px-4 py-3.5">
                        <Link
                          href={link.href}
                          className="flex min-w-0 flex-1 items-start gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                        >
                          <span className="w-6 shrink-0 pt-0.5 text-[11px] font-medium tabular-nums text-ops-stone">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-[11px] font-medium text-ops-graphite">{action.profile}</p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                              <PriorityMark priority={toPriority(fromUrgency(action.urgency))} />
                              <p className="text-[14px] font-medium text-ops-ink">{action.subject}</p>
                            </div>
                            <p className="mt-0.5 text-[12px] text-ops-graphite">{action.reason}</p>
                            <p className="mt-1 text-[11px] text-ops-stone">{action.age}</p>
                          </div>
                        </Link>
                        {link.prepare ? (
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-controls={`today-prepare-${action.id}`}
                            onClick={() => toggleExpanded(action.id)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ops-ink px-3 py-1.5 text-[12px] font-medium text-ops-surface transition-colors hover:bg-ops-cobalt active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                          >
                            {nextLabel}
                            <ChevronRight
                              className={`size-3.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${isOpen ? 'rotate-90' : ''}`}
                              aria-hidden
                            />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => router.push(link.href)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ops-ink px-3 py-1.5 text-[12px] font-medium text-ops-surface transition-colors hover:bg-ops-cobalt active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                          >
                            {nextLabel}
                            <ChevronRight className="size-3.5" aria-hidden />
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
                        {!link.prepare && (
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-controls={`today-prepare-${action.id}`}
                            onClick={() => toggleExpanded(action.id)}
                            className="inline-flex items-center gap-1 rounded-full border border-ops-line bg-ops-surface px-2.5 py-1 text-[11px] font-medium text-ops-graphite transition-colors hover:text-ops-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                          >
                            {isOpen ? 'Close preparation' : 'Prepare'}
                            <ChevronRight
                              className={`size-3 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${isOpen ? 'rotate-90' : ''}`}
                              aria-hidden
                            />
                          </button>
                        )}
                        {action.preparationMinutes != null && (
                          <span className="text-[11px] text-ops-stone">{action.preparationMinutes}m in preparation</span>
                        )}
                        {action.leadId && (
                          <Link
                            href={`/leads/${action.leadId}`}
                            className="text-[11px] font-medium text-ops-graphite underline-offset-2 hover:text-ops-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                          >
                            Record outcome
                          </Link>
                        )}
                      </div>
                      <div
                        id={`today-prepare-${action.id}`}
                        className={isOpen ? 'mx-4 mb-4 rounded-xl bg-ops-surface-2/70 p-3 ring-1 ring-ops-line/70' : 'hidden'}
                      >
                        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-x-4">
                          {facts.map(([label, value]) => (
                            <div key={label} className="min-w-0">
                              <dt className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">{label}</dt>
                              <dd className="mt-0.5 text-[12px] text-ops-ink">{value}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    </li>
                  )
                })}
              </ol>
            ) : (
              <div className="mt-4 rounded-xl px-4 py-5 ring-1 ring-ops-line">
                <p className="text-[13px] font-medium text-ops-ink">Nothing in this view.</p>
                <p className="mt-1 text-[12px] text-ops-graphite">{upNextActionText(data)}</p>
              </div>
            )}
          </OpsPanel>

          {/* ── Assigned tasks ──────────────────────────────────────────── */}
          <OpsPanel>
            <OpsPanelHeader
              eyebrow="Assigned tasks"
              title="Manager-assigned work"
              hint={`${assignedOpen.length} open${assignedOverdue.length > 0 ? ` · ${assignedOverdue.length} overdue` : ''}${assignedUnread > 0 ? ` · ${assignedUnread} unread` : ''}`}
              action={
                <Link
                  href="/tasks?source=ASSIGNED&view=all"
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                >
                  View all <ChevronRight className="size-3.5" aria-hidden />
                </Link>
              }
            />
            {assignedOpen.length === 0 ? (
              <p className="mt-3 rounded-xl px-4 py-5 text-[13px] text-ops-graphite ring-1 ring-ops-line">
                No manager-assigned tasks open.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-ops-line/70 overflow-hidden rounded-xl ring-1 ring-ops-line">
                {assignedOpen.slice(0, 5).map((task) => {
                  const completion = repCompletionForTask(task)
                  return (
                    <li key={task.id} className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-ops-surface-2/60">
                      <Link
                        href={deepLinkForTask(task).href}
                        className="min-w-0 flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                      >
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <PriorityMark priority={toPriority(task.priority)} />
                          <p className="truncate text-[13px] font-medium text-ops-ink">{task.title}</p>
                        </div>
                        <p className="mt-0.5 truncate text-[12px] text-ops-graphite">
                          {task.createdByName
                            ? `Assigned by ${task.createdByName}`
                            : [task.companyName, task.profileName].filter(Boolean).join(' · ') || 'Assigned to you'}
                        </p>
                        <p className="mt-1 truncate text-[11px] text-ops-stone">
                          {(task.unreadCount ?? 0) > 0 && task.latestComment ? (
                            <>
                              <span className="font-medium text-ops-ink">New comment</span>
                              {' · '}
                              <span suppressHydrationWarning>{relativeWait(task.latestComment.createdAt, now ?? Date.now())}</span>
                            </>
                          ) : task.status === 'WAITING' ? (
                            `Waiting${task.waitingOn ? ` · ${task.waitingOn}` : ''}`
                          ) : task.latestComment ? (
                            `${task.latestComment.authorName ?? 'Update'}: ${task.latestComment.body}`
                          ) : (
                            'No discussion yet'
                          )}
                        </p>
                        <p suppressHydrationWarning className="mt-0.5 text-[11px] text-ops-stone">
                          {task.dueAt
                            ? `Due ${relativeWait(task.dueAt, now ?? Date.now())}`
                            : `Assigned ${relativeWait(task.createdAt, now ?? Date.now())}`}
                        </p>
                      </Link>
                      {completion ? (
                        <RepCompletionButton action={completion} className="shrink-0" />
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-ops-ink px-2 py-1 text-[11px] font-medium text-ops-surface">
                          {task.action.label}
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </OpsPanel>

          {/* ── Profiles & channels ────────────────────────────────────── */}
          <section id="profiles" aria-label="My assigned profiles" className="space-y-4">
            <AcknowledgementBanner acknowledgements={(coverage ?? data.coverage)?.acknowledgements ?? []} />
            <RepProfilesToday coverage={coverage ?? data.coverage} profilesToday={data.profilesToday} role={role} />
            {(data.optimization?.length ?? 0) > 0 && (
              <ProfileOptimizationCard items={data.optimization ?? []} />
            )}
          </section>

          {/* ── Recent activity ────────────────────────────────────────── */}
          <section aria-label="My recent work" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
              <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ops-stone">My recent work</p>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href="/tasks?view=today"
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                >
                  Today <ChevronRight className="size-3.5" aria-hidden />
                </Link>
                <Link
                  href="/reports/activity"
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                >
                  Activity report <ChevronRight className="size-3.5" aria-hidden />
                </Link>
              </div>
            </div>
            <RepHomeTrend
              trendPoints={data.trendPoints}
              targetWindows={data.targetWindows}
              outcomeEvents={data.outcomeEvents}
              tasksCompletedToday={data.tasksCompletedToday}
              isWorkingDay={isWorkingDay}
            />
          </section>
        </div>

        {/* ── Context rail ────────────────────────────────────────────── */}
        <aside className="min-w-0 space-y-5">
          <OpsPanel>
            <OpsPanelHeader eyebrow="Manager attention" title="Needs your manager" />
            {attention.length === 0 ? (
              <p className="mt-3 flex items-center gap-2 text-[12px] text-ops-graphite">
                <span className="size-1.5 rounded-full bg-ops-success" aria-hidden />
                Nothing blocked on your manager.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {attention.map((item) => {
                  const inner = (
                    <>
                      <span
                        className={`mt-0.5 size-1.5 shrink-0 rounded-full ${
                          item.tone === 'danger'
                            ? 'bg-ops-danger'
                            : item.tone === 'warning'
                              ? 'bg-ops-warning'
                              : 'bg-ops-cobalt'
                        }`}
                        aria-hidden
                      />
                      <span className="min-w-0 text-[12px] text-ops-graphite">{item.label}</span>
                      <ChevronRight className="ml-auto size-3.5 shrink-0 text-ops-stone" aria-hidden />
                    </>
                  )
                  const cls =
                    'flex items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-ops-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40'
                  return (
                    <li key={item.key}>
                      {item.href === '#' ? (
                        <span className={cls}>{inner}</span>
                      ) : (
                        <Link href={item.href} className={cls}>
                          {inner}
                        </Link>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </OpsPanel>

          <OpsPanel>
            <OpsPanelHeader eyebrow="Coaching" title="Feedback & learning" />
            <div className="mt-3 space-y-3">
              {latestFeedback?.latestComment ? (
                <Link
                  href={deepLinkForTask(latestFeedback).href}
                  className="block rounded-lg bg-ops-surface-2/70 p-3 ring-1 ring-ops-line/70 transition-colors hover:bg-ops-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                >
                  <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">
                    {latestFeedback.createdByName ?? 'Manager'} on your work
                  </p>
                  <p className="mt-1 text-[12px] leading-relaxed text-ops-ink">{latestFeedback.latestComment.body}</p>
                  <p className="mt-1 text-[11px] text-ops-stone">
                    {relativeWait(latestFeedback.latestComment.createdAt, now ?? Date.now())}
                  </p>
                </Link>
              ) : (
                <p className="text-[12px] text-ops-graphite">No new feedback on your work.</p>
              )}
              <div className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5">
                <p className="min-w-0 text-[12px] text-ops-graphite">
                  {trainingDay != null ? `Training day ${trainingDay} not started` : 'Training on track'}
                </p>
                <Link
                  href="/training"
                  className="shrink-0 text-[12px] font-medium text-ops-cobalt transition-colors hover:text-ops-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                >
                  Open
                </Link>
              </div>
            </div>
          </OpsPanel>

          <OpsPanel>
            <OpsPanelHeader eyebrow="Signals" title="Notable this week" />
            {!(data.signalFeed ?? []).length ? (
              <p className="mt-3 text-[12px] text-ops-graphite">No notable lead changes right now.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {(data.signalFeed ?? []).slice(0, 3).map((signal) => (
                  <li key={signal.id}>
                    <Link
                      href={`/leads/${signal.leadId}`}
                      className="block rounded-lg px-2 py-1.5 transition-colors hover:bg-ops-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                    >
                      <p className="truncate text-[12px] font-medium text-ops-ink">{signal.company}</p>
                      <p className="truncate text-[11px] text-ops-stone">{signal.title}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </OpsPanel>

          {(data.resumeWork ?? []).length > 0 && (
            <OpsPanel>
              <OpsPanelHeader eyebrow="Drafts" title="Resume where you left off" />
              <ul className="mt-3 space-y-2">
                {(data.resumeWork ?? []).slice(0, 3).map((row) => (
                  <li key={row.id}>
                    <Link
                      href={`/leads/${row.id}`}
                      className="flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-ops-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-medium text-ops-ink">{row.company}</span>
                        <span className="block truncate text-[11px] text-ops-stone">{row.state}</span>
                      </span>
                      <ChevronRight className="size-3.5 shrink-0 text-ops-stone" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </OpsPanel>
          )}

          <UpworkRepHomeSummary jobs={data.upworkJobs ?? []} now={now ?? Date.now()} />
        </aside>
      </div>
    </div>
  )
}
