import { redirect } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { loadOrgUpworkSenders } from '@/lib/upwork-os/api-context'
import { listCompetitorResearch } from '@/lib/upwork-os/competitor-service'
import { OsNav, OsPageHeader } from '@/components/upwork-os/os-nav'
import { CompetitorWorkspace } from '@/components/upwork-os/competitor-workspace'

export const dynamic = 'force-dynamic'

export default async function CompetitorsPage() {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')

  const senders = await loadOrgUpworkSenders(store, auth)
  const research = await listCompetitorResearch(store, auth.orgId).catch(() => [])

  const profiles = senders.map((sender) => {
    const positioning = sender.positioning
    const statement = positioning && typeof positioning === 'object'
      ? String((positioning as Record<string, unknown>).statement ?? (positioning as Record<string, unknown>).positioning ?? '')
      : ''
    return {
      profileId: sender.id,
      name: sender.name ?? sender.id,
      title: sender.role ?? null,
      positioning: statement || null,
      skills: sender.skills ?? [],
      expertise: sender.industries ?? [],
    }
  })

  return (
    <div className="space-y-6">
      <OsPageHeader
        eyebrow="Sales / Upwork"
        title="Competitor research"
        description="Authorized, manual capture of public competitor facts, compared against your assigned profile. No scraping, no copied descriptions, no invented equivalence."
      />
      <OsNav
        active="competitors"
        items={[
          { key: 'today', label: 'Today', href: '/upwork' },
          { key: 'opportunities', label: 'Opportunities', href: '/upwork/opportunities' },
          { key: 'applications', label: 'Applications', href: '/upwork/applications' },
          { key: 'conversations', label: 'Conversations', href: '/upwork/conversations' },
          { key: 'profiles', label: 'Profiles', href: '/upwork/profiles' },
          { key: 'catalog', label: 'Catalog', href: '/upwork/catalog' },
          { key: 'competitors', label: 'Competitors', href: '/upwork/competitors', count: research.length },
          { key: 'insights', label: 'Insights', href: '/upwork/insights' },
          { key: 'library', label: 'Library', href: '/upwork/library' },
        ]}
      />
      <CompetitorWorkspace profiles={profiles} research={research} />
    </div>
  )
}
