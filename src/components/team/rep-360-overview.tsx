/**
 * Employee 360 — Overview.
 *
 * Identity, role, availability, responsibilities, today's executed activity and
 * the canonical attention list. Everything is derived from the shared loaders;
 * this section never computes a number of its own.
 */
import Link from 'next/link'
import { MetricStrip, Section } from '@/components/operations/ops-primitives'
import { NotesPanel } from '@/components/operations/notes-panel'
import { RepAvailabilityControl } from '@/components/team/rep-availability-control'
import { getPeopleDirectory, type OpsPageContext } from '@/lib/operations/page-context'
import { buildRepAttention, type RepBasics } from '@/lib/operations/rep-360'
import { loadConversationRows } from '@/lib/operations/conversations'
import { loadUnifiedTasks } from '@/lib/tasks/load-unified-tasks'
import { getPerformance } from '@/lib/operations/page-context'
import { rangeWindow } from '@/lib/operations/filters'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { availabilityLabel } from '@/lib/coverage/load'
import type { AvailabilityState } from '@/lib/coverage/engine'

export async function RepOverview({
  ctx,
  basics,
  canAssign,
}: {
  ctx: OpsPageContext
  basics: RepBasics
  canAssign: boolean
}) {
  const now = Date.now()
  const policy = await loadOperatingPolicy(ctx.auth.orgId)
  const today = rangeWindow('today', new Date(now), policy)
  const week = rangeWindow('7d', new Date(now), policy)
  const [directory, conversations, tasks, todayPerf, weekPerf] = await Promise.all([
    getPeopleDirectory().catch(() => null),
    loadConversationRows(ctx.client, { orgId: ctx.auth.orgId, repIds: [basics.id] }, now).catch(() => []),
    loadUnifiedTasks({ auth: ctx.auth, derivedActions: [], forRepId: basics.id, includeCompleted: false }).catch(() => []),
    getPerformance(basics.id, today.start, today.end, null, null).catch(() => null),
    getPerformance(basics.id, week.start, week.end, null, null).catch(() => null),
  ])
  const row = directory?.rows.find((r) => r.repId === basics.id) ?? null
  const base = `/team/${basics.id}`
  const attention = buildRepAttention({ repId: basics.id, row, conversations, tasks, now })
  const t = todayPerf?.totals
  const w = weekPerf?.totals

  return (
    <div className="space-y-5">
      <Section title="Current workload">
        <MetricStrip
          metrics={[
            { label: 'Replies waiting', value: row?.repliesWaiting ?? 0, href: `/chats?rep=${basics.id}` },
            { label: 'Follow-ups', value: row?.followUpsOverdue ?? 0, href: `/chats?rep=${basics.id}` },
            { label: 'Assigned tasks', value: tasks.length, href: `${base}?tab=work` },
            { label: 'High-priority leads', value: row?.highPriority ?? 0, href: `${base}?tab=work&priority=high` },
          ]}
        />
      </Section>

      <Section title="Identity & availability" description="Role, teams and whether this person is operating today.">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-line px-3 py-2.5">
            <dt className="text-[11px] text-stone">Role</dt>
            <dd className="mt-0.5 text-[13px] text-ink">{row?.roleLabel ?? basics.repRole ?? 'Rep'}</dd>
          </div>
          <div className="rounded-xl border border-line px-3 py-2.5">
            <dt className="text-[11px] text-stone">Teams</dt>
            <dd className="mt-0.5 text-[13px] text-ink">
              {basics.teams.length > 0 ? basics.teams.map((team) => team.name).join(', ') : 'No team'}
            </dd>
          </div>
          <div className="rounded-xl border border-line px-3 py-2.5">
            <dt className="text-[11px] text-stone">Profiles</dt>
            <dd className="mt-0.5 text-[13px] tabular-nums text-ink">{basics.identities.length}</dd>
          </div>
        </dl>
        <div className="mt-3">
          {canAssign ? (
            <RepAvailabilityControl repId={basics.id} initial={(row?.availability as AvailabilityState | null) ?? null} />
          ) : (
            <p className="text-[13px] text-graphite">
              {row?.availability ? availabilityLabel(row.availability as AvailabilityState) : 'No availability recorded'}
            </p>
          )}
        </div>
      </Section>

      <Section
        title="Responsibilities"
        description="Channels this person operates."
        action={
          <Link href={`${base}?tab=profiles`} className="text-[12px] text-graphite hover:text-ink">
            Manage →
          </Link>
        }
      >
        {basics.identities.length === 0 ? (
          <p className="text-[13px] text-graphite">No profiles assigned — assign one before work can be credited.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {basics.identities.map((identity) => (
              <li key={identity.id} className="rounded-md border border-line px-2 py-1 text-[12px] text-ink">
                {identity.name}
                {identity.channel ? (
                  <span className="ml-1.5 text-stone">
                    <ChannelBadge channel={identity.channel} />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Attention" description="What is oldest or at risk right now.">
        <ul className="divide-y divide-line/70 rounded-lg border border-line">
          {attention.map((a) => {
            const body = (
              <>
                <span className="text-[12px] text-stone">{a.label}</span>
                <span className={a.tone === 'critical' ? 'text-status-danger' : a.tone === 'attention' ? 'text-orange-ink' : 'text-ink'}>
                  {a.detail}
                </span>
              </>
            )
            return (
              <li key={a.label}>
                {a.href ? (
                  <Link href={a.href} className="flex flex-col gap-0.5 px-3 py-2 text-[13px] transition-colors hover:bg-bone-raised sm:flex-row sm:items-center sm:justify-between">
                    {body}
                  </Link>
                ) : (
                  <div className="flex flex-col gap-0.5 px-3 py-2 text-[13px] sm:flex-row sm:items-center sm:justify-between">{body}</div>
                )}
              </li>
            )
          })}
        </ul>
      </Section>

      <Section title="Today" description="Executed work since the operating day reset. Drafts are not counted.">
        <MetricStrip
          metrics={[
            { label: 'Connections', value: t?.connections ?? 0, href: `${base}?tab=performance&range=today&event=CONNECTION_SENT` },
            { label: 'Messages', value: t?.messages ?? 0, href: `${base}?tab=performance&range=today&event=DM_SENT` },
            { label: 'Replies handled', value: t?.repliesSent ?? 0, href: `${base}?tab=performance&range=today&event=REPLY_SENT` },
            { label: 'Applications', value: t?.applications ?? 0, href: `${base}?tab=performance&range=today&event=UPWORK_APPLIED` },
            { label: 'Meetings', value: t?.meetings ?? 0, href: `${base}?tab=performance&range=today&event=MEETING_BOOKED` },
            { label: 'Tasks completed', value: t?.tasksCompleted ?? 0, href: `${base}?tab=performance&range=today&event=TASKS` },
          ]}
        />
      </Section>

      <Section
        title="Weekly progress"
        description="Last 7 days."
        action={<Link href={`${base}?tab=performance`} className="text-[12px] text-graphite hover:text-ink">Performance →</Link>}
      >
        <dl className="grid grid-cols-3 gap-x-4 gap-y-2 rounded-lg border border-line px-3 py-2.5 text-[13px] sm:grid-cols-6">
          {[
            ['Connections', w?.connections],
            ['Messages', w?.messages],
            ['Replies', w?.replies],
            ['Meetings', w?.meetings],
            ['Proposals', w?.proposals],
            ['Wins', w?.wins],
          ].map(([label, value]) => (
            <div key={label as string}>
              <dt className="text-[11px] text-stone">{label}</dt>
              <dd className="tabular-nums text-ink">{value ?? 0}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <div id="notes" className="scroll-mt-20">
        <NotesPanel subjectType="REP" subjectId={basics.id} title={`Notes about ${basics.name}`} />
      </div>
    </div>
  )
}
