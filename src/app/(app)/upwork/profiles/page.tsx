import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { loadSenderProfiles } from '@/lib/relay/routing-context'
import { filterSendersByChannel } from '@/lib/relay/sender-routing-engine'
import { listDossiers } from '@/lib/upwork-os/service'
import { OsNav, OsPageHeader } from '@/components/upwork-os/os-nav'
import { EmptyState, ScoreBar } from '@/components/upwork-os/display'
import { cn } from 'cn'

export const dynamic = 'force-dynamic'

export default async function ProfilesPage() {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  const senders = filterSendersByChannel(
    await loadSenderProfiles(store.getSupabaseClient(), auth.orgId, auth.repId, null),
    'upwork',
  )
  const dossiers = await listDossiers(store, auth.orgId)
  const dossierByProfile = new Map(dossiers.map((d) => [d.profile_id, d]))

  return (
    <div className="space-y-6">
      <OsPageHeader
        eyebrow="Sales / Upwork"
        title="Profile Intelligence"
        description="One canonical dossier per real professional. Company capabilities stay labelled as company capabilities."
      />
      <OsNav
        active="profiles"
        items={[
          { key: 'today', label: 'Today', href: '/upwork' },
          { key: 'opportunities', label: 'Opportunities', href: '/upwork/opportunities' },
          { key: 'applications', label: 'Applications', href: '/upwork/applications' },
          { key: 'conversations', label: 'Conversations', href: '/upwork/conversations' },
          { key: 'profiles', label: 'Profiles', href: '/upwork/profiles', count: senders.length },
          { key: 'insights', label: 'Insights', href: '/upwork/insights' },
          { key: 'library', label: 'Library', href: '/upwork/library' },
        ]}
      />

      {senders.length === 0 ? (
        <EmptyState title="No Upwork profiles" body="Assign an Upwork identity to a profile in Team, then install its dossier here." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {senders.map((sender) => {
            const dossier = dossierByProfile.get(sender.id)
            const overall = dossier ? overallFromDossier(dossier) : null
            return (
              <Link key={sender.id} href={`/upwork/profiles/${sender.id}`} className="group rounded-2xl bg-ops-surface p-4 ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-ops-ink">{sender.name ?? sender.id}</p>
                    <p className="mt-0.5 truncate text-[11px] text-ops-stone">{dossier?.title ?? sender.role ?? 'No dossier yet'}</p>
                  </div>
                  {overall != null ? <span className="font-mono text-[15px] tabular-nums text-ops-ink">{overall}</span> : <span className="rounded-full bg-ops-surface-2 px-2 py-0.5 text-[10px] text-ops-stone ring-1 ring-ops-line">not installed</span>}
                </div>
                <div className="mt-3">
                  {overall != null ? (
                    <ScoreBar label="Readiness" value={overall} tone={overall >= 80 ? 'success' : overall >= 55 ? 'warning' : 'neutral'} hint="/100" />
                  ) : (
                    <p className="text-[12px] text-ops-graphite">Install this profile to build a versioned dossier.</p>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {sender.skills.slice(0, 4).map((skill) => (
                    <span key={skill} className="rounded-full bg-ops-surface-2 px-2 py-0.5 text-[10px] text-ops-graphite ring-1 ring-ops-line">{skill}</span>
                  ))}
                  {sender.proof.filter((p) => p.verified).length > 0 && (
                    <span className="rounded-full bg-ops-success/10 px-2 py-0.5 text-[10px] text-ops-success ring-1 ring-ops-success/20">
                      {sender.proof.filter((p) => p.verified).length} verified proof
                    </span>
                  )}
                </div>
                {dossier && dossier.missing.length > 0 && (
                  <p className={cn('mt-2 text-[11px] text-ops-warning')}>{dossier.missing.length} section(s) need evidence</p>
                )}
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}

function overallFromDossier(dossier: { title?: string | null; overview?: string | null; missing: unknown[]; skills: unknown[]; employment: unknown[]; portfolio: unknown[] }): number {
  const checks = [
    Boolean(dossier.title || dossier.overview),
    (dossier.skills?.length ?? 0) >= 4,
    (dossier.employment?.length ?? 0) >= 1,
    (dossier.portfolio?.length ?? 0) >= 1,
    (dossier.missing?.length ?? 0) === 0,
  ]
  return Math.round((checks.filter(Boolean).length / checks.length) * 100)
}
