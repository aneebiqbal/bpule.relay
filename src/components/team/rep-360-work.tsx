/**
 * Employee 360 — Work.
 *
 * Current / upcoming / overdue / completed assigned work through the canonical
 * unified-task board, plus this person's opportunities. The full Sales Leads
 * application is deliberately not embedded: the workspace shows a concise,
 * employee-scoped list and links to the filtered workspace.
 */
import Link from 'next/link'
import { OpsChip, OpsEmpty, OpsPanel, OpsPanelHeader, OpsStatStrip } from '@/components/ops/kit'
import { TaskBoard } from '@/components/operations/task-board'
import { type OpsPageContext } from '@/lib/operations/page-context'
import { getInboxCountsForRepIds } from '@/lib/operations/inbox-counts'
import { loadUnifiedTasks } from '@/lib/tasks/load-unified-tasks'
import { countOverdueUnifiedTasks, isOverdue } from '@/lib/tasks/rank-unified-tasks'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { currentInstant, orgDate } from '@/lib/org-clock'
import { loadLeadsPage, parseLeadsQuery } from '@/lib/leads/leads-page'
import { formatRelativeTime } from '@/lib/ui/time'
import type { LeadRow } from '@/components/leads/pipeline-utils'

type SearchParams = Record<string, string | string[] | undefined>

const STATUS_TONE: Record<string, 'neutral' | 'cobalt' | 'warning' | 'success' | 'danger'> = {
  new: 'neutral',
  contacted: 'cobalt',
  followed_up: 'warning',
  replied: 'success',
}

export async function RepWork({
  ctx,
  repId,
  reps,
  canAssign,
  view,
  sp,
  leadScope,
}: {
  ctx: OpsPageContext
  repId: string
  reps: Array<{ id: string; name: string }>
  canAssign: boolean
  /** ?view=overdue filters the board to overdue assigned work. */
  view: string | null
  sp: SearchParams
  leadScope: 'team' | 'org' | 'profile'
}) {
  const now = Date.now()
  const [tasks, inbox] = await Promise.all([
    loadUnifiedTasks({ auth: ctx.auth, derivedActions: [], forRepId: repId, includeCompleted: true }),
    getInboxCountsForRepIds(ctx.client, {
      orgId: ctx.auth.orgId,
      repIds: [repId],
      businessDate: await loadOperatingPolicy(ctx.auth.orgId).then(
        (p) => orgDate(currentInstant(), p.timezone, p.dailyResetTime),
      ).catch(() => orgDate(currentInstant(), 'UTC')),
    }).catch(() => new Map<string, { needsReply: number; waitingOnClient: number; followups: number }>()),
  ])
  const visibleTasks = view === 'overdue' ? tasks.filter((task) => isOverdue(task, now)) : tasks
  const repInbox = inbox.get(repId)
  const base = `/team/${repId}`

  return (
    <div className="space-y-4">
      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Conversation-derived"
          title="Messages that need a human"
          hint="Work Relay derives from conversations. It clears when the person acts on the lead."
        />
        <div className="mt-3">
          <OpsStatStrip
            items={[
              { key: 'reply', label: 'Replies to send', value: repInbox?.needsReply ?? 0, tone: (repInbox?.needsReply ?? 0) > 0 ? 'warning' : 'neutral', href: `/chats?rep=${repId}&view=waiting_me` },
              { key: 'waiting', label: 'Waiting on clients', value: repInbox?.waitingOnClient ?? 0, href: `/chats?rep=${repId}&view=waiting_them` },
              { key: 'followups', label: 'Follow-ups due', value: repInbox?.followups ?? 0, href: `/chats?rep=${repId}&view=followups` },
              { key: 'overdue', label: 'Assigned overdue', value: countOverdueUnifiedTasks(tasks, now), tone: countOverdueUnifiedTasks(tasks, now) > 0 ? 'danger' : 'neutral', href: `${base}?tab=work&view=overdue` },
            ]}
          />
        </div>
      </OpsPanel>

      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Assigned"
          title="Tasks"
          hint="Requests from managers and admins · open a task to start, complete, reassign or reschedule"
          action={
            <Link
              href="/tasks?view=all"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink"
            >
              All tasks →
            </Link>
          }
        />
        <div className="mt-3">
          {visibleTasks.length === 0 ? (
            <OpsEmpty title="No assigned tasks" body="Nothing is assigned to this person right now." />
          ) : (
            <TaskBoard tasks={visibleTasks} reps={reps} canManage={canAssign} currentRepId={ctx.auth.repId} now={now} showGroupBy={false} />
          )}
        </div>
      </OpsPanel>

      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Opportunities"
          title="Owned conversations"
          hint="Employee-scoped · open the full filtered workspace for the complete pipeline"
          action={
            <Link
              href={`/leads?owner=${repId}`}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink"
            >
              Full workspace →
            </Link>
          }
        />
        <div className="mt-3">
          <RepOpportunities repId={repId} sp={sp} leadScope={leadScope} now={now} />
        </div>
      </OpsPanel>
    </div>
  )
}

async function RepOpportunities({
  repId,
  sp,
  leadScope,
  now,
}: {
  repId: string
  sp: SearchParams
  leadScope: 'team' | 'org' | 'profile'
  now: number
}) {
  const query = { ...parseLeadsQuery(sp), owner: repId, scope: leadScope === 'org' ? ('org' as const) : ('team' as const) }
  let data: Awaited<ReturnType<typeof loadLeadsPage>>
  try {
    data = await loadLeadsPage(query)
  } catch (err) {
    return (
      <p role="alert" className="rounded-xl bg-ops-danger/10 px-3 py-2 text-[13px] text-ops-danger ring-1 ring-ops-danger/25">
        {err instanceof Error ? err.message : 'Opportunities could not be loaded.'}
      </p>
    )
  }
  const rows = data.leads.slice(0, 12)
  if (rows.length === 0) {
    return <OpsEmpty title="No opportunities" body="This person has no open conversations yet." />
  }
  return (
    <div>
      <ul className="divide-y divide-ops-line/70">
        {rows.map((lead) => (
          <OpportunityRow key={lead.id} lead={lead} now={now} />
        ))}
      </ul>
      {data.total > rows.length ? (
        <p className="mt-2 text-[11px] text-ops-stone">
          Showing {rows.length} of {data.total}.{' '}
          <Link href={`/leads?owner=${repId}`} className="text-ops-accent-ink hover:underline">
            Open the full workspace
          </Link>
          .
        </p>
      ) : null}
    </div>
  )
}

function OpportunityRow({ lead, now }: { lead: LeadRow; now: number }) {
  const score = lead.canonicalScore ?? lead.score ?? null
  const stage = lead.conversationStage ?? lead.status
  return (
    <li>
      <Link
        href={`/leads/${lead.id}`}
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-ops-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
      >
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium text-ops-ink">{lead.company || 'Untitled company'}</span>
          <span className="block truncate text-[11px] text-ops-stone">
            {[lead.contactName, lead.senderProfileName].filter(Boolean).join(' · ') || 'No contact recorded'}
            {lead.lastOutboundAt ? ` · last sent ${formatRelativeTime(lead.lastOutboundAt, now)}` : ''}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {score != null ? (
            <span className="text-[11px] tabular-nums text-ops-stone">Fit {Math.round(score)}</span>
          ) : null}
          <OpsChip tone={STATUS_TONE[stage] ?? 'neutral'}>{stage.replaceAll('_', ' ')}</OpsChip>
        </span>
      </Link>
    </li>
  )
}