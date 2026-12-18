import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Plus } from 'lucide-react'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { loadSenderProfiles } from '@/lib/relay/routing-context'
import { filterSendersByChannel } from '@/lib/relay/sender-routing-engine'
import { loadOrgPolicy, buildRepQueue, listDossiers, loadConnectsLedger, summarizeApplications, matchJobOrgWide } from '@/lib/upwork-os/service'
import { freshnessOf } from '@/lib/upwork-os/freshness'
import { OsNav, OsPageHeader } from '@/components/upwork-os/os-nav'
import { ActionQueueList, OpportunityCard, StatTile, EmptyState } from '@/components/upwork-os/display'
import { V4Panel, V4PanelHeader } from '@/components/v4/primitives'

export const dynamic = 'force-dynamic'

export default async function UpworkPage() {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')

  const isAdmin = Boolean(auth.isAdmin || auth.isOwner)
  const policy = await loadOrgPolicy(store, auth.orgId)
  const senders = await loadSenderProfiles(store.getSupabaseClient(), auth.orgId, auth.repId, null)
  const upworkSenders = filterSendersByChannel(senders, 'upwork')

  const [jobs, applications, dossiers, ledger] = await Promise.all([
    store.listUpworkJobs({ includeArchived: true, repIds: isAdmin ? null : undefined }),
    store.listUpworkApplications({ repIds: isAdmin ? [] : [auth.repId], includeArchived: false }),
    listDossiers(store, auth.orgId),
    loadConnectsLedger(store, auth.orgId),
  ])

  const queue = await buildRepQueue(store, auth, upworkSenders)
  const connects = summarizeApplications(applications, ledger)

  const matchesByJob: Record<string, Awaited<ReturnType<typeof matchJobOrgWide>>> = {}
  for (const job of jobs.slice(0, 30)) {
    try {
      matchesByJob[job.id] = await matchJobOrgWide(store, job, upworkSenders)
    } catch {
      matchesByJob[job.id] = { jobId: job.id, candidates: [], bestProfileId: null, bestReason: null, comparisonReady: false, generatedAt: new Date().toISOString() }
    }
  }

  const openJobs = jobs.filter((j) => j.status !== 'ARCHIVED' && j.status !== 'WON' && j.status !== 'LOST')
  const opportunities = openJobs
    .map((job) => ({ job, freshness: freshnessOf(job.postedAt, job.createdAt, new Date(), policy), match: matchesByJob[job.id] ?? null }))
    .sort((a, b) => (b.job.canonicalScore ?? b.job.score ?? 0) - (a.job.canonicalScore ?? a.job.score ?? 0))
  const topOpportunities = opportunities.slice(0, 6)

  const navItems = [
    { key: 'today', label: 'Today', href: '/upwork', count: queue.length },
    { key: 'opportunities', label: 'Opportunities', href: '/upwork/opportunities', count: openJobs.length },
    { key: 'applications', label: 'Applications', href: '/upwork/applications', count: applications.length },
    { key: 'conversations', label: 'Conversations', href: '/upwork/conversations', count: applications.filter((a) => a.firstReplyAt || a.interviewAt).length },
    { key: 'profiles', label: 'Profiles', href: '/upwork/profiles', count: upworkSenders.length },
    { key: 'insights', label: 'Insights', href: '/upwork/insights' },
    { key: 'library', label: 'Library', href: '/upwork/library', count: jobs.length },
    ...(isAdmin ? [{ key: 'admin', label: 'Admin', href: '/upwork/admin' }] : []),
  ]

  return (
    <div className="space-y-6">
      <OsPageHeader
        eyebrow="Sales / Upwork"
        title="Upwork Revenue OS"
        description={`${isAdmin ? 'Organization acquisition command center' : 'Your acquisition command center'} · ${policy.enabled ? `rapid window ${policy.freshMinutes}–${policy.priorityMinutes} min` : 'freshness policy off'}`}
        actions={
          <Link
            href="/upwork/new"
            className="inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-4 py-2 text-[13px] font-medium text-ops-surface transition-transform active:scale-[0.98]"
          >
            <Plus className="size-4" aria-hidden />
            Capture a job
          </Link>
        }
      />

      <OsNav items={navItems} active="today" />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Captured" value={jobs.length} hint="all time" />
        <StatTile label="Open" value={openJobs.length} hint="not archived" />
        <StatTile label="Submissions" value={applications.length} hint="confirmed" />
        <StatTile label="Replies" value={applications.filter((a) => a.firstReplyAt).length} hint="client wrote" />
        <StatTile label="Interviews" value={applications.filter((a) => a.interviewAt).length} hint="live" />
        <StatTile label="Connects" value={connects.confirmedConnects + connects.confirmedBoost} hint="confirmed spend" />
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <section className="space-y-3 lg:col-span-7">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[15px] font-medium text-ops-ink">Action queue</h2>
            <span className="text-[11px] text-ops-stone">ordered by business importance</span>
          </div>
          <ActionQueueList actions={queue} />
        </section>

        <section className="space-y-3 lg:col-span-5">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[15px] font-medium text-ops-ink">Best current opportunities</h2>
            <Link href="/upwork/opportunities" className="text-[12px] text-ops-cobalt hover:underline">View all</Link>
          </div>
          {topOpportunities.length === 0 ? (
            <EmptyState
              title="No open opportunities"
              body="Capture a job post to see it evaluated against every eligible profile."
              action={
                <Link href="/upwork/new" className="inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-3.5 py-1.5 text-[12px] font-medium text-ops-surface">
                  <Plus className="size-3.5" aria-hidden /> Capture a job
                </Link>
              }
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {topOpportunities.map(({ job, freshness, match }) => (
                <OpportunityCard key={job.id} job={job} freshness={freshness} best={match?.candidates.find((c) => c.recommendation === 'apply') ?? match?.candidates[0] ?? null} />
              ))}
            </div>
          )}
        </section>
      </div>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Commercial"
          title="Acquisition economics"
          hint="confirmed submissions only — generated drafts are never counted"
        />
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Cost per reply" value={connects.costPerReply != null ? `$${connects.costPerReply}` : '—'} hint={connects.replies ? `${connects.replies} replies` : 'no replies yet'} />
          <StatTile label="Cost per interview" value={connects.costPerInterview != null ? `$${connects.costPerInterview}` : '—'} hint={connects.interviews ? `${connects.interviews} interviews` : 'no interviews yet'} />
          <StatTile label="Cost per acquisition" value={connects.costPerAcquisition != null ? `$${connects.costPerAcquisition}` : '—'} hint={connects.contracts ? `${connects.contracts} contracts` : 'no contracts yet'} />
          <StatTile label="Profiles needing evidence" value={dossiers.filter((d) => d.missing.length > 0).length} hint={`of ${dossiers.length} dossiers`} />
        </div>
        {connects.warnings.length > 0 && (
          <ul className="mt-4 space-y-1.5 border-t border-ops-line pt-3">
            {connects.warnings.map((warning) => (
              <li key={warning} className="text-[12px] text-ops-warning">· {warning}</li>
            ))}
          </ul>
        )}
      </V4Panel>
    </div>
  )
}
