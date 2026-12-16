import { redirect } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { aggregateDemand } from '@/lib/upwork-os/market'
import { readUpworkJobFacts } from '@/lib/upwork/facts'
import { storeDemand, loadDemand, loadConnectsLedger, summarizeApplications, listOutcomes, listDossiers, listReferrals } from '@/lib/upwork-os/service'
import { OsNav, OsPageHeader } from '@/components/upwork-os/os-nav'
import { LearningPanel } from '@/components/upwork-os/learning-panel'
import { StatTile } from '@/components/upwork-os/display'
import { V4Panel, V4PanelHeader } from '@/components/v4/primitives'

export const dynamic = 'force-dynamic'

export default async function InsightsPage() {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  const isAdmin = Boolean(auth.isAdmin || auth.isOwner)
  const [jobs, applications, ledger, outcomes, dossiers, referrals] = await Promise.all([
    store.listUpworkJobs({ includeArchived: true, repIds: isAdmin ? null : undefined }),
    store.listUpworkApplications({ repIds: isAdmin ? [] : [auth.repId], includeArchived: false }),
    loadConnectsLedger(store, auth.orgId),
    listOutcomes(store, auth.orgId),
    listDossiers(store, auth.orgId),
    listReferrals(store, auth.orgId),
  ])

  const factsByJob: Record<string, ReturnType<typeof readUpworkJobFacts>> = {}
  for (const job of jobs) factsByJob[job.id] = readUpworkJobFacts(job.rawInput ?? [job.title, job.description].filter(Boolean).join('\n'))
  const computed = aggregateDemand(jobs, factsByJob, new Date(), 30)
  await storeDemand(store, auth.orgId, computed)
  const demand = await loadDemand(store, auth.orgId, 30)
  const connects = summarizeApplications(applications, ledger)

  const revenue = {
    agreed: outcomes.reduce((sum, o) => sum + (o.revenue_agreed ?? 0), 0),
    invoiced: outcomes.reduce((sum, o) => sum + (o.revenue_invoiced ?? 0), 0),
    collected: outcomes.reduce((sum, o) => sum + (o.revenue_collected ?? 0), 0),
  }

  const profileStats = applications.reduce<Record<string, { submissions: number; replies: number; interviews: number; contracts: number; connects: number; fit: number[] }>>((acc, app) => {
    const key = app.personProfileId ?? 'unassigned'
    const row = acc[key] ?? { submissions: 0, replies: 0, interviews: 0, contracts: 0, connects: 0, fit: [] as number[] }
    row.submissions += 1
    if (app.firstReplyAt) row.replies += 1
    if (app.interviewAt) row.interviews += 1
    if (app.wonAt) row.contracts += 1
    row.connects += app.connectsSpent ?? 0
    if (app.fitScore != null) row.fit.push(app.fitScore)
    acc[key] = row
    return acc
  }, {})

  const topDemand = demand.top.skill.slice(0, 8)
  const maxDemand = Math.max(1, ...topDemand.map((row) => row.count))

  return (
    <div className="space-y-6">
      <OsPageHeader
        eyebrow="Sales / Upwork"
        title="Insights"
        description="Observed demand, proposal performance and commercial outcomes. Captured frequency is not claimed search volume."
      />
      <OsNav
        active="insights"
        items={[
          { key: 'today', label: 'Today', href: '/upwork' },
          { key: 'opportunities', label: 'Opportunities', href: '/upwork/opportunities' },
          { key: 'applications', label: 'Applications', href: '/upwork/applications' },
          { key: 'conversations', label: 'Conversations', href: '/upwork/conversations' },
          { key: 'profiles', label: 'Profiles', href: '/upwork/profiles' },
          { key: 'insights', label: 'Insights', href: '/upwork/insights' },
          { key: 'library', label: 'Library', href: '/upwork/library' },
        ]}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <StatTile label="Captured demand" value={demand.jobsConsidered} hint={`${demand.windowDays} days`} />
        <StatTile label="Submissions" value={applications.length} hint="confirmed" />
        <StatTile label="Reply rate" value={applications.length ? `${Math.round((applications.filter((a) => a.firstReplyAt).length / applications.length) * 100)}%` : '—'} hint={`${applications.filter((a) => a.firstReplyAt).length} replies`} />
        <StatTile label="Interview rate" value={applications.length ? `${Math.round((applications.filter((a) => a.interviewAt).length / applications.length) * 100)}%` : '—'} hint={`${applications.filter((a) => a.interviewAt).length} interviews`} />
        <StatTile label="Revenue collected" value={`$${revenue.collected.toLocaleString()}`} hint={`$${revenue.invoiced.toLocaleString()} invoiced`} />
        <StatTile label="Cost per reply" value={connects.costPerReply != null ? `$${connects.costPerReply}` : '—'} hint="confirmed Connects" />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <V4Panel>
          <V4PanelHeader eyebrow="Market" title="Observed demand" hint="captured job requirements, not search volume" />
          <div className="mt-4 space-y-2.5">
            {topDemand.map((row) => (
              <div key={row.key} className="space-y-1">
                <div className="flex items-baseline justify-between text-[12px]">
                  <span className="text-ops-graphite">{row.key}</span>
                  <span className="tabular-nums text-ops-ink">{row.count}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-ops-surface-2 ring-1 ring-ops-line">
                  <div className="h-full rounded-full bg-ops-accent" style={{ width: `${Math.max((row.count / maxDemand) * 100, 4)}%` }} />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-ops-stone">Hypothesis: demand you can evidence may justify a positioning variant. It never guarantees visibility.</p>
        </V4Panel>

        <V4Panel>
          <V4PanelHeader eyebrow="Roles" title="Demand by role type" hint="detected from captured titles" />
          <div className="mt-4 flex flex-wrap gap-2">
            {demand.top.role.map((row) => (
              <span key={row.key} className="rounded-full bg-ops-surface-2 px-3 py-1.5 text-[12px] text-ops-ink ring-1 ring-ops-line">
                {row.key.replace(/_/g, ' ')} <span className="tabular-nums text-ops-stone">{row.count}</span>
              </span>
            ))}
          </div>
          <div className="mt-4 border-t border-ops-line pt-3">
            <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Industries</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {demand.top.industry.map((row) => (
                <span key={row.key} className="rounded-full bg-ops-surface px-2.5 py-1 text-[11px] text-ops-graphite ring-1 ring-ops-line">{row.key} · {row.count}</span>
              ))}
            </div>
          </div>
        </V4Panel>
      </div>

      <V4Panel>
        <V4PanelHeader eyebrow="Performance" title="Profile performance" hint="preparation volume is separate from external commercial activity" />
        {Object.keys(profileStats).length === 0 ? (
          <p className="mt-3 text-[13px] text-ops-graphite">No submissions yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-ops-line text-[10px] uppercase tracking-[0.14em] text-ops-stone">
                  <th className="py-2 pr-3 font-medium">Profile</th>
                  <th className="py-2 pr-3 font-medium">Submitted</th>
                  <th className="py-2 pr-3 font-medium">Replies</th>
                  <th className="py-2 pr-3 font-medium">Interviews</th>
                  <th className="py-2 pr-3 font-medium">Contracts</th>
                  <th className="py-2 pr-3 font-medium">Connects</th>
                  <th className="py-2 font-medium">Avg fit</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(profileStats).map(([profileId, row]) => (
                  <tr key={profileId} className="border-b border-ops-line/60 last:border-0">
                    <td className="py-2 pr-3 text-ops-ink">{profileId.slice(0, 8)}</td>
                    <td className="py-2 pr-3 tabular-nums text-ops-graphite">{row.submissions}</td>
                    <td className="py-2 pr-3 tabular-nums text-ops-graphite">{row.replies}</td>
                    <td className="py-2 pr-3 tabular-nums text-ops-graphite">{row.interviews}</td>
                    <td className="py-2 pr-3 tabular-nums text-ops-graphite">{row.contracts}</td>
                    <td className="py-2 pr-3 tabular-nums text-ops-graphite">{row.connects}</td>
                    <td className="py-2 tabular-nums text-ops-graphite">{row.fit.length ? Math.round(row.fit.reduce((a, b) => a + b, 0) / row.fit.length) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </V4Panel>

      <V4Panel>
        <V4PanelHeader eyebrow="Revenue" title="Commercial outcomes" hint="agreed, invoiced and collected are separate facts" />
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <StatTile label="Agreed" value={`$${revenue.agreed.toLocaleString()}`} hint={`${outcomes.length} outcome records`} />
          <StatTile label="Invoiced" value={`$${revenue.invoiced.toLocaleString()}`} hint="issued" />
          <StatTile label="Collected" value={`$${revenue.collected.toLocaleString()}`} hint="cash received" />
        </div>
        <p className="mt-3 text-[11px] text-ops-stone">Referrals this workspace: {referrals.length}. Dossiers with missing evidence: {dossiers.filter((d) => d.missing.length > 0).length}.</p>
      </V4Panel>

      <LearningPanel />
    </div>
  )
}
