import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Plus } from 'lucide-react'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { loadSenderProfiles } from '@/lib/relay/routing-context'
import { loadOrgPolicy, listReferrals, matchJobOrgWide } from '@/lib/upwork-os/service'
import { freshnessOf, isRapidEligible } from '@/lib/upwork-os/freshness'
import { activeOverride } from '@/lib/upwork-os/service'
import { OsNav, OsPageHeader } from '@/components/upwork-os/os-nav'
import { OpportunityCard, EmptyState, StatTile } from '@/components/upwork-os/display'
import { V4Panel, V4PanelHeader } from '@/components/v4/primitives'

export const dynamic = 'force-dynamic'

export default async function OpportunitiesPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>
}) {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  const { filter } = await searchParams
  const isAdmin = Boolean(auth.isAdmin || auth.isOwner)
  const policy = await loadOrgPolicy(store, auth.orgId)
  const senders = (await loadSenderProfiles(store.getSupabaseClient(), auth.orgId, auth.repId, null)).filter((s) => !s.platform || s.platform === 'upwork')
  const [jobs, referrals] = await Promise.all([
    store.listUpworkJobs({ includeArchived: false, repIds: isAdmin ? null : undefined }),
    listReferrals(store, auth.orgId),
  ])

  const rows = await Promise.all(jobs.map(async (job) => {
    const freshness = freshnessOf(job.postedAt, job.createdAt, new Date(), policy)
    const override = await activeOverride(store, job.id)
    const matches = await matchJobOrgWide(store, job, senders)
    return { job, freshness, rapid: isRapidEligible(freshness, Boolean(override)), matches, referred: referrals.some((r) => r.job_id === job.id) }
  }))

  const rapid = rows.filter((r) => r.rapid && !r.referred)
  const stale = rows.filter((r) => !r.rapid)
  const shown = filter === 'rapid' ? rapid : filter === 'stale' ? stale : rows

  return (
    <div className="space-y-6">
      <OsPageHeader
        eyebrow="Sales / Upwork"
        title="Opportunities"
        description="Every open job, evaluated against every eligible profile. Attractiveness, suitability and confidence stay separate."
        actions={
          <Link href="/upwork/new" className="inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-4 py-2 text-[13px] font-medium text-ops-surface transition-transform active:scale-[0.98]">
            <Plus className="size-4" aria-hidden /> Capture a job
          </Link>
        }
      />

      <OsNav
        active="opportunities"
        items={[
          { key: 'today', label: 'Today', href: '/upwork' },
          { key: 'opportunities', label: 'Opportunities', href: '/upwork/opportunities', count: rows.length },
          { key: 'applications', label: 'Applications', href: '/upwork/applications' },
          { key: 'conversations', label: 'Conversations', href: '/upwork/conversations' },
          { key: 'profiles', label: 'Profiles', href: '/upwork/profiles' },
          { key: 'insights', label: 'Insights', href: '/upwork/insights' },
          { key: 'library', label: 'Library', href: '/upwork/library' },
        ]}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Rapid eligible" value={rapid.length} hint={`${policy.freshMinutes}–${policy.priorityMinutes} min window`} />
        <StatTile label="Needs review" value={stale.length} hint="past the rapid window" />
        <StatTile label="Referred" value={rows.filter((r) => r.referred).length} hint="routed internally" />
        <StatTile label="Strong fits" value={rows.filter((r) => r.matches.candidates.some((c) => c.recommendation === 'apply')).length} hint="evidenced candidates" />
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Opportunity filter">
        {[
          { key: 'all', label: `All (${rows.length})` },
          { key: 'rapid', label: `Rapid eligible (${rapid.length})` },
          { key: 'stale', label: `Needs review (${stale.length})` },
        ].map((tab) => (
          <Link
            key={tab.key}
            href={tab.key === 'all' ? '/upwork/opportunities' : `/upwork/opportunities?filter=${tab.key}`}
            role="tab"
            aria-selected={filter === tab.key || (!filter && tab.key === 'all')}
            className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors ${filter === tab.key || (!filter && tab.key === 'all') ? 'bg-ops-ink text-ops-surface' : 'bg-ops-surface text-ops-graphite ring-1 ring-ops-line hover:text-ops-ink'}`}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      {shown.length === 0 ? (
        <EmptyState title="No opportunities in this view" body="Capture a job post, or switch filters." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map(({ job, freshness, matches, referred }) => (
            <div key={job.id} className="relative">
              <OpportunityCard job={job} freshness={freshness} best={matches.candidates.find((c) => c.recommendation === 'apply') ?? matches.candidates[0] ?? null} />
              {referred && <span className="absolute right-3 top-3 rounded-full bg-ops-cobalt/10 px-2 py-0.5 text-[10px] font-medium text-ops-cobalt ring-1 ring-ops-cobalt/20">referred</span>}
            </div>
          ))}
        </div>
      )}

      <V4Panel>
        <V4PanelHeader eyebrow="Policy" title="Rapid-application window" hint="configurable company policy" />
        <p className="mt-3 text-[13px] text-ops-graphite">
          Jobs posted within {policy.freshMinutes} minutes are fresh; {policy.freshMinutes}–{policy.priorityMinutes} minutes is priority review; past {policy.priorityMinutes} minutes leaves the rapid queue but is never deleted. A client reply or an invitation keeps a job actionable regardless of age.
        </p>
      </V4Panel>
    </div>
  )
}
