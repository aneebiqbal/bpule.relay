import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { listDossiers } from '@/lib/opportunities/service'
import { OpportunityList } from '@/components/opportunities/dossier-card'
import { RunDiscoveryButton } from '@/components/opportunities/run-discovery-button'
import { ShortlistPanel } from '@/components/opportunities/shortlist-panel'
import { PageHeader } from '@/components/ui/page-header'
import { V4Error } from '@/components/v4/primitives'

export const dynamic = 'force-dynamic'

export default async function OpportunitiesPage() {
  const auth = await getAuthContext()
  if (!auth) {
    return (
      <div className="mx-auto w-full max-w-[1400px] px-4 py-10 sm:px-6 sm:py-14">
        <PageHeader eyebrow="Prospecting" title="Opportunities" description="Sign in to view opportunity dossiers." />
      </div>
    )
  }

  let dossiers: Awaited<ReturnType<typeof listDossiers>> = []
  let error: string | null = null
  try {
    const client = (await createScoutStore()).getSupabaseClient()
    dossiers = await listDossiers(client, auth.orgId, { limit: 200 })
  } catch (err) {
    error = err instanceof Error ? err.message : 'Could not load opportunities.'
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-10 sm:px-6 sm:py-14">
      <PageHeader
        eyebrow="Prospecting"
        title="Opportunities"
        description="Actionable dossiers consolidated from discovery, research and scoring. Convert one into an assigned lead when it is ready."
      />
      <div className="mt-6">
        {auth.isManager || auth.isAdmin || auth.isOwner ? (
          <div className="mb-4 flex justify-end">
            <RunDiscoveryButton />
          </div>
        ) : null}
        {auth.isManager || auth.isAdmin || auth.isOwner ? <ShortlistPanel /> : null}
        {error ? (
          <V4Error message={error} />
        ) : (
          <OpportunityList initialDossiers={dossiers} />
        )}
      </div>
    </div>
  )
}
