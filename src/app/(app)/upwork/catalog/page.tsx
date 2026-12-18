import { redirect } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { loadSenderProfiles } from '@/lib/relay/routing-context'
import { filterSendersByChannel } from '@/lib/relay/sender-routing-engine'
import { loadDemand, listCatalogProjects } from '@/lib/upwork-os/service'
import { recommendCatalogProjects, type CatalogProfileInput } from '@/lib/upwork-os/catalog'
import { OsNav, OsPageHeader } from '@/components/upwork-os/os-nav'
import { CatalogWorkspace } from '@/components/upwork-os/catalog-workspace'

export const dynamic = 'force-dynamic'

export default async function CatalogPage() {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')

  const senders = filterSendersByChannel(
    await loadSenderProfiles(store.getSupabaseClient(), auth.orgId, auth.repId, null),
    'upwork',
  )
  const [demand, saved] = await Promise.all([
    loadDemand(store, auth.orgId, 30),
    listCatalogProjects(store, auth.orgId),
  ])

  const profiles = await Promise.all(senders.map(async (sender) => {
    const evidence = await store.getProfileEvidence(sender.id).catch(() => ({ proofCards: [], proofItems: [] }))
    const input: CatalogProfileInput = {
      title: sender.role ?? sender.name ?? 'Profile',
      overview: '',
      skills: sender.skills ?? [],
      industries: sender.industries ?? [],
      rate: null,
      proof: (evidence.proofCards ?? []).map((card) => ({
        capability: card.capability,
        safeClaim: card.safeClaim,
        tags: card.tags ?? [],
        verified: card.verified,
      })),
    }
    return {
      profileId: sender.id,
      name: sender.name ?? sender.id,
      recommendations: recommendCatalogProjects(input, {
        skill: demand.top.skill ?? [],
        role: demand.top.role ?? [],
        industry: demand.top.industry ?? [],
      }),
      saved: saved.filter((row) => row.profile_id === sender.id),
    }
  }))

  return (
    <div className="space-y-6">
      <OsPageHeader
        eyebrow="Sales / Upwork"
        title="Project Catalog"
        description="Evidence-gated catalog drafts built from verified proof and captured demand. Relay never publishes to Upwork."
      />
      <OsNav
        active="catalog"
        items={[
          { key: 'today', label: 'Today', href: '/upwork' },
          { key: 'opportunities', label: 'Opportunities', href: '/upwork/opportunities' },
          { key: 'applications', label: 'Applications', href: '/upwork/applications' },
          { key: 'conversations', label: 'Conversations', href: '/upwork/conversations' },
          { key: 'profiles', label: 'Profiles', href: '/upwork/profiles' },
          { key: 'insights', label: 'Insights', href: '/upwork/insights' },
          { key: 'library', label: 'Library', href: '/upwork/library' },
          { key: 'catalog', label: 'Catalog', href: '/upwork/catalog' },
        ]}
      />
      <CatalogWorkspace profiles={profiles} />
    </div>
  )
}
