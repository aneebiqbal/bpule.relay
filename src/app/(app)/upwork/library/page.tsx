import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { loadOrgPolicy, listCaptures } from '@/lib/upwork-os/service'
import { freshnessOf, isRapidEligible } from '@/lib/upwork-os/freshness'
import { activeOverride } from '@/lib/upwork-os/service'
import { OsNav, OsPageHeader } from '@/components/upwork-os/os-nav'
import { FreshnessBadge, StatTile } from '@/components/upwork-os/display'
import { cn } from 'cn'
import type { UpworkJob } from '@/lib/domain/types'

export const dynamic = 'force-dynamic'

export default async function LibraryPage() {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  const isAdmin = Boolean(auth.isAdmin || auth.isOwner)
  const policy = await loadOrgPolicy(store, auth.orgId)
  const jobs = await store.listUpworkJobs({ includeArchived: true, repIds: isAdmin ? null : undefined })

  const rows = await Promise.all(jobs.map(async (job) => {
    const freshness = freshnessOf(job.postedAt, job.createdAt, new Date(), policy)
    const override = await activeOverride(store, job.id)
    const captures = await listCaptures(store, job.id)
    const score = job.canonicalScore ?? (job.score != null ? Math.round(job.score * 10) : 0)
    let bucket: string
    if (job.status === 'ARCHIVED') bucket = 'archived'
    else if (job.status === 'WON' || job.status === 'LOST') bucket = 'closed'
    else if (isRapidEligible(freshness, Boolean(override))) bucket = score >= 55 ? 'high-priority' : 'needs-review'
    else bucket = score >= 55 ? 'referred-historical' : 'low-fit'
    return { job, freshness, captures, bucket, score }
  }))

  const groups: Array<{ key: string; label: string; hint: string; rows: typeof rows }> = [
    { key: 'high-priority', label: 'High-priority opportunities', hint: 'rapid window, strong score', rows: rows.filter((r) => r.bucket === 'high-priority') },
    { key: 'needs-review', label: 'Needs review', hint: 'rapid window, weaker score', rows: rows.filter((r) => r.bucket === 'needs-review') },
    { key: 'referred-historical', label: 'Historical', hint: 'past the rapid window, worth keeping', rows: rows.filter((r) => r.bucket === 'referred-historical') },
    { key: 'low-fit', label: 'Low fit', hint: 'preserved for market intelligence', rows: rows.filter((r) => r.bucket === 'low-fit') },
    { key: 'closed', label: 'Closed', hint: 'won or lost', rows: rows.filter((r) => r.bucket === 'closed') },
    { key: 'archived', label: 'Archived', hint: 'out of the active queue, never deleted', rows: rows.filter((r) => r.bucket === 'archived') },
  ]

  return (
    <div className="space-y-6">
      <OsPageHeader
        eyebrow="Sales / Upwork"
        title="Library"
        description="Every captured job is preserved. Old, low-fit and referred jobs feed market intelligence; they never flood Today."
      />
      <OsNav
        active="library"
        items={[
          { key: 'today', label: 'Today', href: '/upwork' },
          { key: 'opportunities', label: 'Opportunities', href: '/upwork/opportunities' },
          { key: 'applications', label: 'Applications', href: '/upwork/applications' },
          { key: 'conversations', label: 'Conversations', href: '/upwork/conversations' },
          { key: 'profiles', label: 'Profiles', href: '/upwork/profiles' },
          { key: 'insights', label: 'Insights', href: '/upwork/insights' },
          { key: 'library', label: 'Library', href: '/upwork/library', count: jobs.length },
        ]}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Captured jobs" value={jobs.length} hint="all time" />
        <StatTile label="Capture versions" value={rows.reduce((sum, r) => sum + r.captures.length, 0)} hint="evidence preserved" />
        <StatTile label="High priority" value={groups[0].rows.length} hint="rapid window" />
        <StatTile label="Historical" value={groups[2].rows.length + groups[3].rows.length} hint="preserved" />
      </div>

      {groups.map((group) => (
        <section key={group.key} className="space-y-2">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[15px] font-medium text-ops-ink">{group.label}</h2>
            <span className="text-[11px] text-ops-stone">{group.hint} · {group.rows.length}</span>
          </div>
          {group.rows.length === 0 ? (
            <p className="text-[12px] text-ops-stone">None.</p>
          ) : (
            <ul className="divide-y divide-ops-line/70 overflow-hidden rounded-2xl bg-ops-surface ring-1 ring-ops-line">
              {group.rows.map(({ job, freshness, captures }) => (
                <LibraryRow key={job.id} job={job} freshness={freshness} captureCount={captures.length} />
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  )
}

function LibraryRow({ job, freshness, captureCount }: { job: UpworkJob; freshness: ReturnType<typeof freshnessOf>; captureCount: number }) {
  const score = job.canonicalScore ?? (job.score != null ? Math.round(job.score * 10) : null)
  return (
    <li>
      <Link href={`/upwork/${job.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-ops-surface-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-[13px] font-medium text-ops-ink">{job.title}</p>
            <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium ring-1', statusClass(job.status))}>{job.status.replace(/_/g, ' ').toLowerCase()}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-ops-stone">
            {captureCount} capture version{captureCount === 1 ? '' : 's'} · captured {new Date(job.createdAt).toLocaleDateString()}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {score != null && <span className="font-mono text-[13px] tabular-nums text-ops-ink">{score}</span>}
          <FreshnessBadge freshness={freshness} />
        </div>
      </Link>
    </li>
  )
}

function statusClass(status: string): string {
  if (status === 'WON') return 'bg-ops-success/10 text-ops-success ring-ops-success/20'
  if (status === 'LOST') return 'bg-ops-danger/10 text-ops-danger ring-ops-danger/20'
  if (status === 'ARCHIVED') return 'bg-ops-surface text-ops-stone ring-ops-line'
  if (status === 'CLIENT_REPLIED' || status === 'INTERVIEW') return 'bg-ops-warning/10 text-ops-warning ring-ops-warning/20'
  return 'bg-ops-cobalt/10 text-ops-cobalt ring-ops-cobalt/20'
}
