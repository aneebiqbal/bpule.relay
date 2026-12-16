import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { loadAdminMetrics, connectsBudgetWarnings } from '@/lib/upwork-os/service'
import { OsNav, OsPageHeader } from '@/components/upwork-os/os-nav'
import { ConnectsControls } from '@/components/upwork-os/connects-controls'
import { StatTile } from '@/components/upwork-os/display'
import { V4Panel, V4PanelHeader } from '@/components/v4/primitives'

export const dynamic = 'force-dynamic'

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; repId?: string; profileId?: string; skill?: string }>
}) {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  if (!(auth.isAdmin || auth.isOwner)) redirect('/upwork')

  const query = await searchParams
  const filter = {
    from: query.from ?? null,
    to: query.to ?? null,
    repId: query.repId ?? null,
    profileId: query.profileId ?? null,
    skill: query.skill ?? null,
  }
  const [metrics, repRows, profileRows] = await Promise.all([
    loadAdminMetrics(store, auth.orgId, filter),
    store.getSupabaseClient().from('reps').select('id, name').eq('organization_id', auth.orgId).limit(200),
    store.getSupabaseClient().from('profiles').select('id, label').eq('organization_id', auth.orgId).limit(500),
  ])
  const reps = (repRows.data ?? []).map((row) => ({ id: row.id as string, name: row.name as string }))
  const profiles = (profileRows.data ?? []).map((row) => ({ id: row.id as string, name: row.label as string }))

  return (
    <div className="space-y-6">
      <OsPageHeader
        eyebrow="Sales / Upwork / Admin"
        title="Organization acquisition"
        description="Complete operational visibility: pipeline, Connects, rep and profile performance, and missed opportunity cost."
      />
      <OsNav
        active="admin"
        items={[
          { key: 'today', label: 'Today', href: '/upwork' },
          { key: 'opportunities', label: 'Opportunities', href: '/upwork/opportunities' },
          { key: 'applications', label: 'Applications', href: '/upwork/applications' },
          { key: 'conversations', label: 'Conversations', href: '/upwork/conversations' },
          { key: 'profiles', label: 'Profiles', href: '/upwork/profiles' },
          { key: 'insights', label: 'Insights', href: '/upwork/insights' },
          { key: 'library', label: 'Library', href: '/upwork/library' },
          { key: 'admin', label: 'Admin', href: '/upwork/admin' },
        ]}
      />

      <form method="get" action="/upwork/admin" className="flex flex-wrap items-end gap-2 rounded-2xl bg-ops-surface p-3 ring-1 ring-ops-line">
        <label className="block">
          <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">From</span>
          <input type="date" name="from" defaultValue={filter.from ?? ''} className="mt-1 rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt" />
        </label>
        <label className="block">
          <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">To</span>
          <input type="date" name="to" defaultValue={filter.to ?? ''} className="mt-1 rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt" />
        </label>
        <label className="block">
          <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Rep</span>
          <select name="repId" defaultValue={filter.repId ?? ''} className="mt-1 rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt">
            <option value="">All reps</option>
            {reps.map((rep) => <option key={rep.id} value={rep.id}>{rep.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Profile</span>
          <select name="profileId" defaultValue={filter.profileId ?? ''} className="mt-1 rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt">
            <option value="">All profiles</option>
            {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name ?? profile.id.slice(0, 8)}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Skill</span>
          <input name="skill" defaultValue={filter.skill ?? ''} placeholder="e.g. react" className="mt-1 rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt" />
        </label>
        <button type="submit" className="rounded-full bg-ops-ink px-3.5 py-2 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98]">Apply filters</button>
        <Link href="/upwork/admin" className="rounded-full bg-ops-surface-2 px-3.5 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line">Reset</Link>
      </form>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <StatTile label="Captured" value={metrics.counts.captured} hint="all time" />
        <StatTile label="Relevant" value={metrics.counts.relevant} hint="score 55+" />
        <StatTile label="Submissions" value={metrics.counts.submissions} hint="confirmed" />
        <StatTile label="Replies" value={metrics.counts.replies} hint="client wrote" />
        <StatTile label="Interviews" value={metrics.counts.interviews} hint="live" />
        <StatTile label="Contracts" value={metrics.counts.contracts} hint="won" />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <V4Panel>
          <V4PanelHeader eyebrow="Pipeline" title="Jobs by stage" hint="canonical lifecycle" />
          <div className="mt-4 space-y-2">
            {Object.entries(metrics.pipeline).map(([stage, count]) => (
              <div key={stage} className="flex items-center justify-between text-[12px]">
                <span className="text-ops-graphite">{stage.replace(/_/g, ' ').toLowerCase()}</span>
                <span className="tabular-nums text-ops-ink">{count}</span>
              </div>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-ops-line pt-3">
            <StatTile label="Connects" value={metrics.connects.confirmedConnects + metrics.connects.confirmedBoost} hint="confirmed" />
            <StatTile label="Cost per acquisition" value={metrics.connects.costPerAcquisition != null ? `$${metrics.connects.costPerAcquisition}` : '—'} hint="confirmed" />
          </div>
          {connectsBudgetWarnings(metrics.connects.confirmedConnects + metrics.connects.confirmedBoost, metrics.policy).length > 0 && (
            <ul className="mt-3 space-y-1 border-t border-ops-line pt-3">
              {connectsBudgetWarnings(metrics.connects.confirmedConnects + metrics.connects.confirmedBoost, metrics.policy).map((warning) => (
                <li key={warning} className="text-[12px] text-ops-warning">· {warning}</li>
              ))}
            </ul>
          )}
        </V4Panel>

        <V4Panel>
          <V4PanelHeader eyebrow="Attention" title="Missed and due" hint="real records, not capped display pages" />
          <div className="mt-4 grid grid-cols-2 gap-3">
            <StatTile label="Missed responses" value={metrics.counts.missedResponses} hint="7+ days, no reply" />
            <StatTile label="Missed timing" value={metrics.counts.missedTiming} hint="strong jobs that went stale" />
            <StatTile label="Follow-ups due" value={metrics.followUpsDue} hint="canonical policy" />
            <StatTile label="Archive candidates" value={metrics.archiveCandidates} hint="quiet, never auto-archived" />
          </div>
          {metrics.missedTiming.length > 0 && (
            <ul className="mt-4 space-y-1.5 border-t border-ops-line pt-3">
              {metrics.missedTiming.slice(0, 4).map((item) => (
                <li key={item.jobId}>
                  <Link href={`/upwork/${item.jobId}`} className="block text-[12px] text-ops-graphite hover:text-ops-ink">
                    · {item.title} <span className="text-ops-stone">score {item.canonicalScore ?? '—'}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </V4Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <V4Panel>
          <V4PanelHeader eyebrow="Reps" title="Rep performance" hint="submissions are external, not generated" />
          {metrics.repPerformance.length === 0 ? <p className="mt-3 text-[13px] text-ops-graphite">No submissions yet.</p> : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-[12px]">
                <thead><tr className="border-b border-ops-line text-[10px] uppercase tracking-[0.14em] text-ops-stone"><th className="py-2 pr-3 font-medium">Rep</th><th className="py-2 pr-3 font-medium">Sub</th><th className="py-2 pr-3 font-medium">Replies</th><th className="py-2 pr-3 font-medium">Interviews</th><th className="py-2 font-medium">Connects</th></tr></thead>
                <tbody>
                  {metrics.repPerformance.map((row) => (
                    <tr key={row.repId ?? 'unassigned'} className="border-b border-ops-line/60 last:border-0">
                      <td className="py-2 pr-3 text-ops-ink">{(row.repId ?? 'unassigned').slice(0, 8)}</td>
                      <td className="py-2 pr-3 tabular-nums text-ops-graphite">{row.submissions}</td>
                      <td className="py-2 pr-3 tabular-nums text-ops-graphite">{row.replies}</td>
                      <td className="py-2 pr-3 tabular-nums text-ops-graphite">{row.interviews}</td>
                      <td className="py-2 tabular-nums text-ops-graphite">{row.connects}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </V4Panel>

        <V4Panel>
          <V4PanelHeader eyebrow="Profiles" title="Profile performance" hint="which profiles generate replies" />
          {metrics.profilePerformance.length === 0 ? <p className="mt-3 text-[13px] text-ops-graphite">No submissions yet.</p> : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-[12px]">
                <thead><tr className="border-b border-ops-line text-[10px] uppercase tracking-[0.14em] text-ops-stone"><th className="py-2 pr-3 font-medium">Profile</th><th className="py-2 pr-3 font-medium">Sub</th><th className="py-2 pr-3 font-medium">Replies</th><th className="py-2 pr-3 font-medium">Interviews</th><th className="py-2 font-medium">Avg fit</th></tr></thead>
                <tbody>
                  {metrics.profilePerformance.map((row) => (
                    <tr key={row.profileId ?? 'unassigned'} className="border-b border-ops-line/60 last:border-0">
                      <td className="py-2 pr-3 text-ops-ink">{(row.profileId ?? 'unassigned').slice(0, 8)}</td>
                      <td className="py-2 pr-3 tabular-nums text-ops-graphite">{row.submissions}</td>
                      <td className="py-2 pr-3 tabular-nums text-ops-graphite">{row.replies}</td>
                      <td className="py-2 pr-3 tabular-nums text-ops-graphite">{row.interviews}</td>
                      <td className="py-2 tabular-nums text-ops-graphite">{row.fitCount ? Math.round(row.fitTotal / row.fitCount) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </V4Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <V4Panel>
          <V4PanelHeader eyebrow="Revenue" title="Commercial outcomes" hint="agreed / invoiced / collected" />
          <div className="mt-4 grid grid-cols-3 gap-3">
            <StatTile label="Agreed" value={`$${metrics.revenue.agreed.toLocaleString()}`} />
            <StatTile label="Invoiced" value={`$${metrics.revenue.invoiced.toLocaleString()}`} />
            <StatTile label="Collected" value={`$${metrics.revenue.collected.toLocaleString()}`} />
          </div>
        </V4Panel>

        <V4Panel>
          <V4PanelHeader eyebrow="Quality" title="Proposal quality issues" hint="risks captured at submission" />
          {metrics.qualityIssues.length === 0 ? <p className="mt-3 text-[13px] text-ops-graphite">No recorded quality issues.</p> : (
            <ul className="mt-4 space-y-1.5">
              {metrics.qualityIssues.slice(0, 8).map((item, index) => (
                <li key={`${item.jobId}-${index}`} className="text-[12px] text-ops-graphite">· {item.risk}</li>
              ))}
            </ul>
          )}
        </V4Panel>
      </div>

      <V4Panel>
        <V4PanelHeader eyebrow="Optimization" title="Profile optimization tasks" hint={`${metrics.counts.optimizationTasks} missing section(s)`} />
        {metrics.profileOptimization.length === 0 ? <p className="mt-3 text-[13px] text-ops-graphite">No dossiers installed yet.</p> : (
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {metrics.profileOptimization.map((row) => (
              <li key={row.profileId}>
                <Link href={`/upwork/profiles/${row.profileId}`} className="block rounded-xl bg-ops-surface-2 px-3.5 py-3 ring-1 ring-ops-line hover:bg-ops-surface">
                  <p className="text-[12px] font-medium text-ops-ink">{row.profileId.slice(0, 8)} · v{row.version}</p>
                  <p className="mt-0.5 text-[11px] text-ops-graphite">{row.missing.slice(0, 2).join(', ') || 'complete'}</p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </V4Panel>

      <V4Panel>
        <V4PanelHeader eyebrow="Connects" title="Budget controls and exceptions" hint="internal accounting — Relay never buys Connects" />
        <ConnectsControls profiles={profiles} />
      </V4Panel>
    </div>
  )
}
