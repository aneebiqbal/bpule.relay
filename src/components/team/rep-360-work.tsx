/**
 * Employee 360 — Work.
 *
 * Current / upcoming / overdue / completed assigned work through the canonical
 * unified-task board, plus this person's leads. Work state is explicit (open,
 * in progress, waiting, done); nothing is inferred from an open tab.
 */
import Link from 'next/link'
import { MetricStrip, Section } from '@/components/operations/ops-primitives'
import { TaskBoard } from '@/components/operations/task-board'
import { LeadsTable } from '@/components/leads/leads-table'
import { type OpsPageContext } from '@/lib/operations/page-context'
import { getInboxCountsForRepIds } from '@/lib/operations/inbox-counts'
import { loadUnifiedTasks } from '@/lib/tasks/load-unified-tasks'
import { countOverdueUnifiedTasks, isOverdue } from '@/lib/tasks/rank-unified-tasks'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { currentInstant, orgDate } from '@/lib/org-clock'
import { loadLeadsPage, parseLeadsQuery } from '@/lib/leads/leads-page'

type SearchParams = Record<string, string | string[] | undefined>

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
    <div className="space-y-5">
      <Section
        title="Derived from sales state"
        description="Work Relay derives from conversations. It clears when the rep acts on the lead — it cannot be reassigned."
      >
        <MetricStrip
          metrics={[
            { label: 'Replies to send', value: repInbox?.needsReply ?? 0, href: `/chats?rep=${repId}&view=waiting_me` },
            { label: 'Waiting on clients', value: repInbox?.waitingOnClient ?? 0, href: `/chats?rep=${repId}&view=waiting_them` },
            { label: 'Follow-ups due', value: repInbox?.followups ?? 0, href: `/chats?rep=${repId}&view=followups` },
            { label: 'Assigned overdue', value: countOverdueUnifiedTasks(tasks, now), href: `${base}?tab=work&view=overdue` },
          ]}
        />
      </Section>

      <Section
        title="Assigned tasks"
        description="Requests from managers and admins. Open a task to start, complete, reassign or reschedule it."
        action={<Link href="/tasks?view=all" className="text-[12px] text-graphite hover:text-ink">All tasks →</Link>}
      >
        <TaskBoard tasks={visibleTasks} reps={reps} canManage={canAssign} currentRepId={ctx.auth.repId} now={now} showGroupBy={false} />
      </Section>

      <Section title="Leads" description="Conversations owned by this person.">
        <RepLeads repId={repId} sp={sp} leadScope={leadScope} />
      </Section>
    </div>
  )
}

async function RepLeads({ repId, sp, leadScope }: { repId: string; sp: SearchParams; leadScope: 'team' | 'org' | 'profile' }) {
  const query = { ...parseLeadsQuery(sp), owner: repId, scope: leadScope === 'org' ? ('org' as const) : ('team' as const) }
  let data: Awaited<ReturnType<typeof loadLeadsPage>>
  try {
    data = await loadLeadsPage(query)
  } catch (err) {
    return <p role="alert" className="rounded-xl border border-status-danger/30 bg-status-danger/10 px-3 py-2 text-[13px] text-status-danger">
      {err instanceof Error ? err.message : 'Leads could not be loaded.'}
    </p>
  }
  return (
    <LeadsTable
      leads={data.leads}
      total={data.total}
      page={data.page}
      pageSize={data.pageSize}
      pageCount={data.pageCount}
      orgView
      workspaceName={null}
      currentRepId={null}
      reps={data.reps}
      query={query}
      now={Date.now()}
      basePath={`/team/${repId}`}
      fixedParams={{ tab: 'work' }}
    />
  )
}
