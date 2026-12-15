import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { OsNav, OsPageHeader } from '@/components/upwork-os/os-nav'
import { EmptyState, StatTile, ScoreBar } from '@/components/upwork-os/display'
import { cn } from 'cn'
import type { UpworkApplication } from '@/lib/domain/types'

export const dynamic = 'force-dynamic'

const STAGES = ['Submitted', 'Client replied', 'Interview', 'Won']

export default async function ApplicationsPage() {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  const isAdmin = Boolean(auth.isAdmin || auth.isOwner)
  const [jobs, applications] = await Promise.all([
    store.listUpworkJobs({ includeArchived: true, repIds: isAdmin ? null : undefined }),
    store.listUpworkApplications({ repIds: isAdmin ? [] : [auth.repId], includeArchived: false }),
  ])
  const jobById = new Map(jobs.map((job) => [job.id, job]))
  const sorted = [...applications].sort((a, b) => (b.submittedAt ?? '').localeCompare(a.submittedAt ?? ''))

  return (
    <div className="space-y-6">
      <OsPageHeader
        eyebrow="Sales / Upwork"
        title="Applications"
        description="Actual submission history and client progress. A generated or copied proposal is never a submission."
      />
      <OsNav
        active="applications"
        items={[
          { key: 'today', label: 'Today', href: '/upwork' },
          { key: 'opportunities', label: 'Opportunities', href: '/upwork/opportunities' },
          { key: 'applications', label: 'Applications', href: '/upwork/applications', count: applications.length },
          { key: 'conversations', label: 'Conversations', href: '/upwork/conversations' },
          { key: 'profiles', label: 'Profiles', href: '/upwork/profiles' },
          { key: 'insights', label: 'Insights', href: '/upwork/insights' },
          { key: 'library', label: 'Library', href: '/upwork/library' },
        ]}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Submitted" value={applications.length} hint="confirmed" />
        <StatTile label="Replies" value={applications.filter((a) => a.firstReplyAt).length} hint="client wrote" />
        <StatTile label="Interviews" value={applications.filter((a) => a.interviewAt).length} hint="live" />
        <StatTile label="Won" value={applications.filter((a) => a.wonAt).length} hint="confirmed contracts" />
      </div>

      {sorted.length === 0 ? (
        <EmptyState title="No submissions yet" body="Prepare a proposal from an opportunity, submit it on Upwork, then record the confirmed submission." />
      ) : (
        <ul className="space-y-2">
          {sorted.map((app) => (
            <ApplicationRow key={app.id} app={app} title={jobById.get(app.jobId)?.title ?? 'Unknown job'} />
          ))}
        </ul>
      )}
    </div>
  )
}

function ApplicationRow({ app, title }: { app: UpworkApplication; title: string }) {
  const stageIndex = app.wonAt ? 3 : app.interviewAt ? 2 : app.firstReplyAt ? 1 : 0
  return (
    <li>
      <Link href={`/upwork/${app.jobId}`} className="block rounded-2xl bg-ops-surface p-4 ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-ops-ink">{title}</p>
            <p className="mt-0.5 text-[11px] text-ops-stone">
              {app.submittedAt ? new Date(app.submittedAt).toLocaleDateString() : '—'}
              {app.connectsSpent != null ? ` · ${app.connectsSpent} Connects` : ' · Connects unknown'}
              {app.personProfileId ? ` · profile ${app.personProfileId.slice(0, 8)}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {STAGES.map((stage, index) => (
              <span
                key={stage}
                className={cn(
                  'rounded-full px-2 py-0.5 text-[10px] font-medium ring-1',
                  index <= stageIndex ? 'bg-ops-success/10 text-ops-success ring-ops-success/20' : 'bg-ops-surface text-ops-stone ring-ops-line',
                )}
              >
                {stage}
              </span>
            ))}
          </div>
        </div>
        {app.fitScore != null && (
          <div className="mt-3 max-w-sm">
            <ScoreBar label="Fit at submission" value={app.fitScore} hint="/100" tone={app.fitScore >= 70 ? 'success' : app.fitScore >= 45 ? 'warning' : 'neutral'} />
          </div>
        )}
        {app.risks.length > 0 && (
          <ul className="mt-2 space-y-0.5">
            {app.risks.slice(0, 2).map((risk) => (
              <li key={risk} className="text-[11px] text-ops-warning">· {risk}</li>
            ))}
          </ul>
        )}
      </Link>
    </li>
  )
}
