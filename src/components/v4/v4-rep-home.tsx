'use client'

/**
 * Relay V7 — Rep Home: personal daily work cockpit.
 *
 * Above the fold story: My Day → next actions → assigned profiles → manager
 * tasks → personal commitments → recent work history. All figures come from
 * RepWorkspaceData; nothing is invented here.
 */
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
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
import { AcknowledgementBanner } from '@/components/coverage/acknowledgement-banner'
import { UpworkRepHomeSummary } from '@/components/upwork/rep-home-summary'
import { RepHomeTrend } from '@/components/rep/rep-home-trend'
import { RepTodaySurface } from '@/components/rep/rep-today-surface'
import { RepCompletionButton } from '@/components/rep/rep-completion-button'
import {
  deriveRepDailySurface,
  repCompletionForTarget,
  repCompletionForTask,
  repNextActionLabel,
  repTaskDeepLink,
  type RepDeepLink,
} from '@/lib/rep-day/surface'
import {
  V4Panel,
  V4PanelHeader,
  V4PriorityMark,
} from '@/components/v4/primitives'
import { PageHeader } from '@/components/ui/page-header'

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

function actionLabel(action: DailyAction, inboxCtaById?: Map<string, string>): string {
  // A first DM after acceptance is not a reply. Use the task's own canonical
  // CTA (UnifiedTask.action.label) instead of the INBOX_REPLY default.
  if (action.type === 'INBOX_REPLY') {
    return inboxCtaById?.get(action.id) ?? 'Reply'
  }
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

/** Primary inline label — the row link stays, the button is the loud action. */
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
  // A target shortfall is operated on a profile, not on the dashboard: send the
  // rep to the workspace they can actually work.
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

/** The one obvious next action, falling back to the existing label for non-task work. */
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

/** Smart empty state: name the next thing that is not urgent, not a void. */
function upNextActionText(data: RepWorkspaceData): string {
  if (data.isWorkingDay === false) {
    return 'Next: no target work due today. Answer anyone who replied.'
  }
  const profiles = data.profilesToday ?? []
  const next = profiles.find((p) => p.remaining > 0)
  if (next) {
    return `Next: continue ${next.name} · ${next.channels[0] ?? 'channel'} — ${next.remaining} actions remaining.`
  }
  if (data.repDay && data.repDay.state !== 'CLOSED') {
    return 'Next: close out today when you are done.'
  }
  return 'Next: no remaining target work today.'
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
  // The configured business day is canonical: a day off is not a shortfall.
  const isWorkingDay = data.isWorkingDay
  // The canonical inbox CTA per task, so a first DM is never labelled a reply.
  const inboxCtaById = useMemo(() => {
    const labels = new Map<string, string>()
    for (const task of unified) {
      if (task.kind === 'REPLY' || task.kind === 'SEND_MESSAGE') {
        labels.set(`task:${task.id}`, task.action.label)
      }
    }
    return labels
  }, [unified])
  // The single ordered action list: a pure projection over canonical facts.
  const nextActions = useMemo(() => {
    const actions = projectDailyActions({ data, coverage: coverage ?? data.coverage, now: now ?? 0, limit: 8 })
    // A day off carries no target commitment: never present target shortfall as work.
    return isWorkingDay ? actions : actions.filter((action) => action.type !== 'TARGET')
  }, [data, coverage, now, isWorkingDay])
  // The one-sentence answer to "what now": profile, client, assigned, training.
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
  // Profile id → primary identity, so a target row opens the profile it operates.
  const workspaceByProfileId = useMemo(() => {
    const map = new Map<string, string>()
    for (const profile of data.profilesToday ?? []) {
      if (profile.identityIds[0]) map.set(profile.profileId, profile.identityIds[0])
    }
    return map
  }, [data.profilesToday])
  // The eight-element daily surface: assigned profiles/channels, targets,
  // completed work, remaining work, replies, overdue and opportunities.
  const surface = useMemo(
    () =>
      deriveRepDailySurface({
        data,
        repDay: data.repDay,
        coverage: coverage ?? data.coverage,
        now,
      }),
    [data, coverage, now],
  )
  // Lanes a rep can legitimately log completion against, most-left first.
  const loggableTargets = useMemo(() => {
    const rows: Array<{ identityId: string; activityType: string; label: string; remaining: number }> = []
    for (const identity of data.targetSummary?.byIdentity ?? []) {
      for (const target of identity.targets ?? []) {
        const personal = target.personalTargetCount ?? target.targetCount
        if (personal <= 0 || target.remaining <= 0) continue
        rows.push({
          identityId: identity.revenueIdentityId,
          activityType: target.activityType,
          label: `${identity.identityName} · ${target.activityType}`,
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
  // One row expands at a time: the evidence, preparation and milestone are read
  // in place, so the BD does not leave Today to know what to do.
  const [expanded, setExpanded] = useState<string | null>(null)
  const toggleExpanded = (id: string) =>
    setExpanded((current) => (current === id ? null : id))

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="My Day"
        title={`Good ${greeting}, ${data.rep.name.split(' ')[0]}`}
        description={
          isWorkingDay
            ? 'Business progress, inbox pressure, and what to do next.'
            : 'Day off — numbers are not due. Still answer anyone who replied.'
        }
        meta={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <RepDayControl repDay={data.repDay} />
            {started && <span className="text-[12px] text-graphite">Started {started}</span>}
            <span className="hidden h-3 w-px bg-line sm:block" aria-hidden />
            <p
              suppressHydrationWarning
              className="text-[12px] text-graphite"
              aria-label={
                isWorkingDay
                  ? `${targetDone} completed of ${targetTotal} assigned, ${targetRemaining} remaining`
                  : 'No target commitment today'
              }
            >
              {isWorkingDay ? (
                <>
                  <span className="font-medium text-ink">{targetTotal}</span>
                  <span className="text-stone"> assigned</span>
                  <span className="text-stone"> · </span>
                  <span className="font-medium text-ink">{targetDone}</span>
                  <span className="text-stone"> completed</span>
                  <span className="text-stone"> · </span>
                  <span className="font-medium text-ink">{targetRemaining}</span>
                  <span className="text-stone"> remaining</span>
                  {isWorkingDay && targetTotal > 0 && targetDone > targetTotal ? (
                    <span className="text-status-success"> · over target</span>
                  ) : null}
                </>
              ) : (
                <span className="text-stone">No target shortfall today</span>
              )}
            </p>
            <span className="hidden h-3 w-px bg-line sm:block" aria-hidden />
            <Link
              href="/chats?view=waiting_me"
              className="text-[12px] font-medium text-status-warning transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              <span className="font-medium text-ink">{data.day.repliesWaiting}</span>
              <span className="text-stone"> replies waiting</span>
            </Link>
            <span className="hidden h-3 w-px bg-line sm:block" aria-hidden />
            <Link
              href="/chats?view=waiting_them"
              className="text-[12px] text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              <span className="font-medium text-ink">{data.day.waitingOnClient}</span>
              <span className="text-stone"> waiting on clients</span>
            </Link>
            <span className="hidden h-3 w-px bg-line sm:block" aria-hidden />
            <Link
              href="/chats?view=followups"
              className="text-[12px] text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              <span className="font-medium text-ink">{data.day.followUpsDue}</span>
              <span className="text-stone"> follow-ups due</span>
            </Link>
          </div>
        }
        action={
          <>
            <Link
              href={REP_V3_PRIMARY_CTA.href}
              className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3.5 py-2 text-[13px] font-medium text-on-solid transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              {REP_V3_PRIMARY_CTA.label}
            </Link>
            <Link
              href="/chats"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bone-raised px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-bone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              Open Inbox
            </Link>
          </>
        }
      />

      <RepTodaySurface surface={surface} isWorkingDay={isWorkingDay} />

      <section aria-label="Next actions">
        <V4Panel>
          <V4PanelHeader
            eyebrow="Next actions"
            title="Do this next"
            hint={queueAnswer.hint}
            action={
              <Link
                href="/tasks?view=today"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
              >
                All today <ChevronRight className="size-3.5" aria-hidden />
              </Link>
            }
          />
          {nextActions.length > 0 ? (
            <ol className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
              {nextActions.map((action: DailyAction, index) => {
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
                  <li key={action.id} className="transition-colors hover:bg-bone">
                    <div className="flex items-start gap-3 px-4 py-3.5">
                      <Link
                        href={link.href}
                        className="flex min-w-0 flex-1 items-start gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                      >
                        <span className="w-6 shrink-0 pt-0.5 text-[11px] font-medium tabular-nums text-stone">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-medium text-graphite">{action.profile}</p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                            <V4PriorityMark priority={toPriority(fromUrgency(action.urgency))} />
                            <p className="text-[14px] font-medium text-ink">{action.subject}</p>
                          </div>
                          <p className="mt-0.5 text-[12px] text-graphite">{action.reason}</p>
                          <p className="mt-1 text-[11px] text-stone">{action.age}</p>
                        </div>
                      </Link>
                      {link.prepare ? (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-controls={`today-prepare-${action.id}`}
                          onClick={() => toggleExpanded(action.id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-colors hover:bg-cobalt-ink active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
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
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-colors hover:bg-cobalt-ink active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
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
                          className="inline-flex items-center gap-1 rounded-full border border-line bg-bone-raised px-2.5 py-1 text-[11px] font-medium text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                        >
                          {isOpen ? 'Close preparation' : 'Prepare'}
                          <ChevronRight
                            className={`size-3 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${isOpen ? 'rotate-90' : ''}`}
                            aria-hidden
                          />
                        </button>
                      )}
                      {action.preparationMinutes != null && (
                        <span className="text-[11px] text-stone">
                          {action.preparationMinutes}m in preparation
                        </span>
                      )}
                      {action.leadId && (
                        <Link
                          href={`/leads/${action.leadId}`}
                          className="text-[11px] font-medium text-graphite underline-offset-2 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                        >
                          Record outcome
                        </Link>
                      )}
                    </div>
                    <div
                      id={`today-prepare-${action.id}`}
                      className={
                        isOpen
                          ? 'mx-4 mb-4 rounded-xl bg-bone/70 p-3 ring-1 ring-line/70'
                          : 'hidden'
                      }
                    >
                      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-x-4">
                        {facts.map(([label, value]) => (
                          <div key={label} className="min-w-0">
                            <dt className="text-[10px] font-medium uppercase tracking-[0.16em] text-stone">
                              {label}
                            </dt>
                            <dd className="mt-0.5 text-[12px] text-ink">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  </li>
                )
              })}
            </ol>
          ) : (
            <div className="mt-4 rounded-xl px-4 py-5 ring-1 ring-line">
              <p className="text-[13px] font-medium text-ink">You&apos;re caught up on urgent work.</p>
              <p className="mt-1 text-[12px] text-graphite">{upNextActionText(data)}</p>
            </div>
          )}
        </V4Panel>
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2 xl:items-start">
      <section aria-label="My assigned profiles" className="space-y-4">
        <AcknowledgementBanner acknowledgements={(coverage ?? data.coverage)?.acknowledgements ?? []} />
        <RepProfilesToday
          coverage={coverage ?? data.coverage}
          profilesToday={data.profilesToday}
          role={role}
        />
        <UpworkRepHomeSummary jobs={data.upworkJobs ?? []} now={now ?? Date.now()} />
      </section>

      <section aria-label="My tasks">
        <V4Panel>
          <V4PanelHeader
            eyebrow="My tasks"
            title="Manager-assigned work"
            hint={`${assignedOpen.length} open${assignedOverdue.length > 0 ? ` · ${assignedOverdue.length} overdue` : ''}${assignedUnread > 0 ? ` · ${assignedUnread} unread` : ''}`}
            action={
              <Link
                href="/tasks?source=ASSIGNED&view=all"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
              >
                View all <ChevronRight className="size-3.5" aria-hidden />
              </Link>
            }
          />
          {assignedOpen.length === 0 ? (
            <p className="mt-4 rounded-xl px-4 py-6 text-[13px] text-graphite ring-1 ring-line">
              No manager-assigned tasks open.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
              {assignedOpen.slice(0, 5).map((task) => {
                const completion = repCompletionForTask(task)
                return (
                  <li key={task.id} className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-bone">
                    <Link
                      href={deepLinkForTask(task).href}
                      className="min-w-0 flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <V4PriorityMark priority={toPriority(task.priority)} />
                          <p className="truncate text-[13px] font-medium text-ink">{task.title}</p>
                        </div>
                        <p className="mt-0.5 truncate text-[12px] text-graphite">
                          {task.createdByName
                            ? `Assigned by ${task.createdByName}`
                            : [task.companyName, task.profileName].filter(Boolean).join(' · ') || 'Assigned to you'}
                        </p>
                        <p className="mt-1 truncate text-[11px] text-stone">
                          {(task.unreadCount ?? 0) > 0 && task.latestComment ? (
                            <>
                              <span className="font-medium text-ink">New comment</span>
                              {' · '}
                              <span suppressHydrationWarning>{relativeWait(task.latestComment.createdAt, now)}</span>
                            </>
                          ) : task.status === 'WAITING' ? (
                            `Waiting${task.waitingOn ? ` · ${task.waitingOn}` : ''}`
                          ) : task.latestComment ? (
                            `${task.latestComment.authorName ?? 'Update'}: ${task.latestComment.body}`
                          ) : (
                            'No discussion yet'
                          )}
                        </p>
                        <p suppressHydrationWarning className="mt-0.5 text-[11px] text-stone">
                          {task.dueAt ? `Due ${relativeWait(task.dueAt, now)}` : `Assigned ${relativeWait(task.createdAt, now)}`}
                        </p>
                      </div>
                    </Link>
                    {completion ? (
                      <RepCompletionButton action={completion} className="shrink-0" />
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-solid px-2 py-1 text-[11px] font-medium text-on-solid">
                        {task.action.label}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </V4Panel>
      </section>

      <section aria-label="My commitments" id="targets">
        <V4Panel>
          <V4PanelHeader
            eyebrow="My commitments"
            title={isWorkingDay ? 'Personal target progress' : 'Day off'}
            hint={
              !isWorkingDay
                ? 'Numbers are not due today'
                : targetTotal > 0
                  ? `${targetRemaining} remaining`
                  : 'No daily target set'
            }
          />
          {!isWorkingDay ? (
            <p className="mt-4 text-[13px] text-graphite">
              Numbers are not due today. Still answer anyone who replied.
            </p>
          ) : targetTotal > 0 ? (
            <div className="mt-4 flex items-center gap-4">
              <p className="shrink-0 text-[13px] text-graphite">
                <span className="text-[22px] font-semibold leading-none tabular-nums text-ink">{targetDone}</span>
                <span className="text-stone"> / {targetTotal} complete</span>
              </p>
              <div
                className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-bone ring-1 ring-line/70"
                role="progressbar"
                aria-valuenow={targetProgressPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Today's target completion"
              >
                <div
                  className="h-full rounded-full bg-orange transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                  style={{ width: `${targetProgressPct}%` }}
                />
              </div>
              <span className="shrink-0 text-[13px] font-medium tabular-nums text-ink">{targetProgressPct}%</span>
            </div>
          ) : (
            <p className="mt-4 text-[13px] text-graphite">No daily target set for today.</p>
          )}
          {isWorkingDay && loggableTargets.length > 0 && (
            <div className="mt-4 rounded-xl bg-bone/70 p-3 ring-1 ring-line/70">
              <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-stone">
                Log a completion
              </p>
              <ul className="mt-2 space-y-1.5">
                {loggableTargets.map((row) => (
                  <li
                    key={`${row.identityId}:${row.activityType}`}
                    className="flex items-center justify-between gap-3"
                  >
                    <p className="min-w-0 truncate text-[12px] text-graphite">
                      {row.label}
                      <span className="text-stone"> · {row.remaining} left</span>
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
        </V4Panel>
      </section>

      <section aria-label="My recent work" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-stone">My recent work</p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/tasks?view=today"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              Today <ChevronRight className="size-3.5" aria-hidden />
            </Link>
            <Link
              href="/reports/activity"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              Activity report <ChevronRight className="size-3.5" aria-hidden />
            </Link>
            <Link
              href="/reports/sales"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              Sales report <ChevronRight className="size-3.5" aria-hidden />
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
    </div>
  )
}
