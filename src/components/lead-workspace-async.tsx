'use client'

import { use, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, LayoutList, MessagesSquare, ClipboardList, History } from 'lucide-react'
import { LeadWorkspace } from './lead-workspace-simple'
import { LeadConversation } from './conversation/lead-conversation'
import { Tabs } from './ui/tabs'
import { NotesPanel } from './operations/notes-panel'
import { LeadContextPanel } from '@/components/sales/lead-context-panel'
import { LeadStageStrip } from '@/components/sales/lead-stage-strip'
import { SenderIdentityStrip } from '@/components/sales/sender-identity-strip'
import { AssignTaskButton } from '@/components/operations/assign-task-button'
import { LeadDetailSkeleton } from '@/components/sales/lead-detail-skeleton'
import { ActivityRow } from '@/components/ui/activity-row'
import { V4Skeleton } from '@/components/v4/primitives'
import { formatRelativeTime } from '@/lib/ui/time'
import { deriveNextLeadAction } from '@/lib/relay/lead-state-machine'
import type { LeadDetail } from '@/lib/store/types'
import type { UnifiedTask } from '@/lib/tasks/types'
import type { Profile } from '@/lib/domain/types'

interface LeadData {
  lead: LeadDetail
  profiles: Profile[]
  dailyLimit: number
  todaySends: number
  ownerName: string | null
  timezone: string
  assignments?: Array<{ revenueIdentityId: string; repId: string }>
  coverage?: Array<{ profileId: string; repId: string }>
  suppressed?: boolean
}

/** The chat view can be switched off per deployment without touching Overview. */
const CONVERSATION_UI = process.env.NEXT_PUBLIC_CONVERSATION_UI !== 'false'

type Tab = 'overview' | 'conversation' | 'tasks' | 'activity'

const TAB_ITEMS = [
  { value: 'overview', label: 'Overview', icon: LayoutList },
  { value: 'conversation', label: 'Conversation', icon: MessagesSquare },
  { value: 'tasks', label: 'Tasks', icon: ClipboardList },
  { value: 'activity', label: 'Activity', icon: History },
]

export function LeadWorkspaceAsync({
  dataPromise,
  initialTab,
  now,
  reps = [],
  backHref,
  backLabel,
}: {
  dataPromise: Promise<LeadData>
  initialTab: Tab
  now: number
  /** Empty for a plain rep — the composer then stays out of the lead surface. */
  reps?: Array<{ id: string; name: string }>
  /** Where "back" returns to — the originating list, filters preserved. */
  backHref?: string | null
  backLabel?: string | null
}) {
  const { lead, profiles, dailyLimit, todaySends, ownerName, timezone, assignments, coverage, suppressed } = use(dataPromise)
  const router = useRouter()
  const [tab, setTab] = useState<Tab>(initialTab)
  const [tasks, setTasks] = useState<UnifiedTask[] | null>(null)
  const [tasksError, setTasksError] = useState(false)

  // Resolve the stored sender profile id to its current display name, so the
  // attribution is a name and not a raw uuid (BUG-29).
  const senderProfileName = useMemo(() => {
    if (!lead.senderProfileId) return null
    const profile = profiles.find((p) => p.id === lead.senderProfileId)
    return profile?.displayName ?? profile?.fullName ?? null
  }, [lead.senderProfileId, profiles])

  // One source of truth for the next action: it leads the record, so it is
  // rendered prominently above the view tabs (not only in the context rail).
  const nextAction = useMemo(() => deriveNextLeadAction(lead), [lead])

  const changeTab = useCallback(
    (next: string) => {
      const value: Tab =
        next === 'conversation' || next === 'tasks' || next === 'activity' ? next : 'overview'
      setTab(value)
      const params = new URLSearchParams(window.location.search)
      if (value === 'overview') params.delete('tab')
      else params.set('tab', value)
      const qs = params.toString()
      router.replace(qs ? `?${qs}` : '?', { scroll: false })
    },
    [router],
  )

  useEffect(() => {
    if (tab !== 'tasks' || tasks || tasksError) return
    let cancelled = false
    fetch(`/api/tasks?leadId=${lead.id}&includeCompleted=1`)
      .then(async (res) => {
        if (!res.ok) throw new Error('failed')
        return (await res.json()) as { tasks?: UnifiedTask[] }
      })
      .then((data) => {
        if (cancelled) return
        setTasks(data.tasks ?? [])
      })
      .catch(() => {
        if (!cancelled) setTasksError(true)
      })
    return () => {
      cancelled = true
    }
  }, [tab, tasks, tasksError, lead.id])

  const activity = useMemo(
    () =>
      (lead.messages ?? [])
        .filter((m) => m.sentAt)
        .slice()
        .sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? ''))
        .slice(0, 20)
        .map((m) => ({
          id: m.id,
          label: `${m.direction === 'inbound' ? 'Reply received' : 'Message sent'} · ${m.type}`,
          time: formatRelativeTime(m.sentAt ?? '', now),
        })),
    [lead.messages, now],
  )

  // The record page suspends on a server promise and renders a large tree.
  // Server and client must agree on that first render, so the content is gated
  // on mount: the skeleton is what SSR emits, and hydration matches it exactly.
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    setMounted(true)
  }, [])

  if (!mounted) {
    return <LeadDetailSkeleton />
  }

  return (
    <div className="space-y-4">
      <LeadStageStrip lead={lead} />
      <SenderIdentityStrip
        lead={lead}
        profiles={profiles}
        reps={reps}
        timezone={timezone}
        assignments={assignments}
        coverage={coverage?.map((c) => ({ ...c, active: true }))}
      />

      {/* One back link, owned by the shell, on every tab. It used to live inside
          the Overview-only composer and disappear as soon as the work was done. */}
      {backHref ? (
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          {backLabel ?? 'Back to leads'}
        </Link>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <section aria-label="Next action" className="mb-4 rounded-xl border border-line bg-bone-raised p-4">
            <h2 className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Next action</h2>
            <p className="mt-1.5 text-[15px] font-medium text-ink">{nextAction.primaryLabel}</p>
            <p className="mt-1 max-w-[70ch] text-[13px] text-graphite">{nextAction.reason}</p>
            <Link
              href={`/leads/${lead.id}?tab=conversation`}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-solid px-3.5 py-2 text-[13px] font-medium text-on-solid transition-transform active:scale-[0.98]"
            >
              Start
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </section>
          <Tabs items={TAB_ITEMS} value={tab} onChange={changeTab} />
          {tab === 'overview' ? (
            <div className="mt-4">
              <LeadWorkspace lead={lead} dailyLimit={dailyLimit} todaySends={todaySends} senderProfileName={senderProfileName} now={now} suppressed={suppressed} />
            </div>
          ) : null}
          {tab === 'conversation' ? (
            <div className="mt-4">
              <LeadConversation leadId={lead.id} sendingProfile={senderProfileName} onChanged={() => router.refresh()} />
            </div>
          ) : null}
          {tab === 'tasks' ? (
            <div className="mt-4">
              {reps.length > 0 && (
                <div className="mb-3 flex justify-end">
                  <AssignTaskButton reps={reps} defaultLeadId={lead.id} defaultTitle={`Update ${lead.company ?? 'lead'}`} />
                </div>
              )}
              {tasksError ? (
                <p role="alert" className="rounded-lg border border-status-warning/30 bg-status-warning/5 px-4 py-3 text-[13px] text-graphite">
                  Couldn&apos;t load tasks. Refresh to try again.
                </p>
              ) : tasks === null ? (
                <div className="space-y-2">
                  <V4Skeleton variant="row" />
                  <V4Skeleton variant="row" />
                </div>
              ) : tasks.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-[13px] text-graphite">
                  No tasks for this lead.
                </p>
              ) : (
                <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
                  {tasks.map((task) => (
                    <li key={task.id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] text-ink">{task.title}</p>
                        <p className="text-[11px] text-stone">{task.kind} · {task.priority}</p>
                      </div>
                      <span className="shrink-0 rounded-full bg-bone px-2 py-0.5 text-[10px] font-medium text-graphite">
                        {task.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
          {tab === 'activity' ? (
            <div className="mt-4">
              {activity.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-[13px] text-graphite">
                  No activity yet.
                </p>
              ) : (
                <ul className="rounded-lg border border-line">
                  {activity.map((item) => (
                    <ActivityRow key={item.id} time={item.time} label={item.label} />
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          {/* Internal notes sit outside the thread on purpose: never mixed with client messages. */}
          <div id="notes" className="mt-4 scroll-mt-20">
            <NotesPanel subjectType="LEAD" subjectId={lead.id} />
          </div>
        </div>

        <LeadContextPanel lead={lead} senderProfileName={senderProfileName} ownerName={ownerName} now={now} timezone={timezone} hideNextAction />
      </div>
    </div>
  )
}
