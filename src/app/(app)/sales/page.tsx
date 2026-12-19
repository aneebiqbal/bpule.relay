import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth/current'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { channelLabel } from '@/lib/profiles/channel'
import { catalogChannelLabels, loadActivityCatalog } from '@/lib/execution/activity-catalog'
import { normalizeChannel } from '@/lib/profiles/channel'
import { SalesWorkspace, type SalesAccount } from '@/components/sales/sales-workspace'
import { SalesOverviewView } from '@/components/sales/sales-overview'
import { loadSalesOverview } from '@/lib/sales/overview'

export const dynamic = 'force-dynamic'

/**
 * Sales → Overview: every channel exactly once, with the professional profiles
 * on it selectable inside. Accounts keep their own workspace deep links,
 * authorization and history; this surface never re-implements them.
 */
export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<{ channel?: string }>
}) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const authCtx = await getAuthContext()
  if (!authCtx) redirect('/login')

  const store = await createScoutStore()
  const orgId = user.organization.id
  const [identities, catalog] = await Promise.all([
    authCtx.isOwner || authCtx.isAdmin
      ? store.listRevenueIdentitiesAdmin().catch(() => [])
      : store.listMyWorkableIdentities().catch(() => []),
    loadActivityCatalog(store.getSupabaseClient()).catch(() => ({
      channels: [],
      definitions: [],
      aliases: [],
    })),
  ])
  const labels = catalogChannelLabels(catalog)
  const active = identities.filter((identity) => identity.status === 'active')

  const accounts: SalesAccount[] = active.map((identity) => ({
    id: identity.id,
    name: identity.identityName,
    title: identity.title,
    profileId: identity.profileId,
    channel: normalizeChannel(identity.channel),
    channelName: labels[identity.channelId ?? identity.channel] ?? channelLabel(identity.channel),
    access: (identity as { access?: string }).access === 'coverage' ? 'coverage' : 'assigned',
    status: identity.status,
    href: `/workspace/${identity.id}`,
  }))

  const channels = Array.from(
    new Map(accounts.map((account) => [account.channel, account.channelName])).entries(),
  ).map(([key, label]) => ({ key, label }))

  const { channel } = await searchParams
  const selected = channel && channels.some((entry) => entry.key === channel) ? channel : null

  // A channel deep link opens its profile workspace; the default Sales view is
  // the acquisition overview, so the first answer is "what should happen next".
  if (selected) {
    return (
      <SalesWorkspace
        accounts={accounts}
        channels={channels}
        selectedChannel={selected}
        organizationName={user.organization.name}
        scopeNote={authCtx.isOwner || authCtx.isAdmin ? 'authorized organization workspaces' : 'your assigned workspaces'}
      />
    )
  }

  const overview = await loadSalesOverview(authCtx)

  return (
    <SalesOverviewView
      overview={overview}
      channels={channels}
      organizationName={user.organization.name}
      scopeNote={authCtx.isOwner || authCtx.isAdmin ? 'authorized organization workspaces' : 'your assigned workspaces'}
    />
  )
}
