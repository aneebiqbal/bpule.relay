import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { getConversation, conversationContext } from '@/lib/upwork-os/service'
import { OsNav, OsPageHeader } from '@/components/upwork-os/os-nav'
import { EmptyState } from '@/components/upwork-os/display'

export const dynamic = 'force-dynamic'

const STATE_LABEL: Record<string, string> = {
  applied: 'Applied',
  needs_reply: 'Needs reply',
  interview: 'Interview',
  waiting_on_client: 'Waiting on client',
  offer: 'Offer review',
  negotiation: 'Negotiation',
  won: 'Won',
  lost: 'Lost',
  closed: 'Closed',
}

export default async function ConversationsPage() {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  const isAdmin = Boolean(auth.isAdmin || auth.isOwner)
  const [jobs, applications] = await Promise.all([
    store.listUpworkJobs({ includeArchived: false, repIds: isAdmin ? null : undefined }),
    store.listUpworkApplications({ repIds: isAdmin ? [] : [auth.repId], includeArchived: false }),
  ])
  const jobById = new Map(jobs.map((job) => [job.id, job]))
  const active = applications.filter((app) => app.firstReplyAt || app.interviewAt || app.wonAt || app.lostAt)
  const rows = await Promise.all(active.map(async (app) => {
    const context = conversationContext(await getConversation(store, app.jobId))
    const job = jobById.get(app.jobId)
    const inbound = (job?.messages ?? []).filter((m) => m.direction === 'inbound')
    return { app, job, context, lastInbound: inbound[0] ?? null }
  }))

  return (
    <div className="space-y-6">
      <OsPageHeader
        eyebrow="Sales / Upwork"
        title="Conversations"
        description="Active client communication. A reply outranks new job discovery; context survives reload."
      />
      <OsNav
        active="conversations"
        items={[
          { key: 'today', label: 'Today', href: '/upwork' },
          { key: 'opportunities', label: 'Opportunities', href: '/upwork/opportunities' },
          { key: 'applications', label: 'Applications', href: '/upwork/applications' },
          { key: 'conversations', label: 'Conversations', href: '/upwork/conversations', count: rows.length },
          { key: 'profiles', label: 'Profiles', href: '/upwork/profiles' },
          { key: 'insights', label: 'Insights', href: '/upwork/insights' },
          { key: 'library', label: 'Library', href: '/upwork/library' },
        ]}
      />

      {rows.length === 0 ? (
        <EmptyState title="No active conversations" body="When a client replies, the conversation appears here with its full context." />
      ) : (
        <ul className="space-y-2">
          {rows.map(({ app, job, context, lastInbound }) => (
            <li key={app.id}>
              <Link href={`/upwork/${app.jobId}`} className="block rounded-2xl bg-ops-surface p-4 ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-ops-ink">{job?.title ?? 'Unknown job'}</p>
                    <p className="mt-0.5 text-[11px] text-ops-stone">
                      {STATE_LABEL[context?.relationshipState ?? 'applied'] ?? 'Applied'}
                      {app.latestReplyAt ? ` · last client message ${new Date(app.latestReplyAt).toLocaleDateString()}` : ''}
                    </p>
                  </div>
                  <span className="rounded-full bg-ops-cobalt/10 px-2.5 py-1 text-[11px] font-medium text-ops-cobalt ring-1 ring-ops-cobalt/20">
                    {STATE_LABEL[context?.relationshipState ?? 'applied'] ?? 'Applied'}
                  </span>
                </div>
                {lastInbound?.body ? <p className="mt-2 line-clamp-2 text-[12px] text-ops-graphite">“{lastInbound.body}”</p> : null}
                {context && (context.agreedRequirements.length > 0 || context.unresolvedQuestions.length > 0) ? (
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-ops-line/60 pt-2.5">
                    {context.agreedRequirements.slice(0, 2).map((item) => (
                      <span key={item} className="rounded-full bg-ops-success/10 px-2 py-0.5 text-[10px] text-ops-success ring-1 ring-ops-success/20">Agreed: {item}</span>
                    ))}
                    {context.unresolvedQuestions.slice(0, 2).map((item) => (
                      <span key={item} className="rounded-full bg-ops-warning/10 px-2 py-0.5 text-[10px] text-ops-warning ring-1 ring-ops-warning/20">Open: {item}</span>
                    ))}
                  </div>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
