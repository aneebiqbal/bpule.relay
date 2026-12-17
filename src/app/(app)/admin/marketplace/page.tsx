import { requireProductAdmin } from '@/lib/auth/admin-page'
import { MarketplaceWorkspace } from '@/components/admin/marketplace-workspace'

export const dynamic = 'force-dynamic'

/** Admin → Marketplaces. Manual Fiverr gig and Contra opportunity preparation. */
export default async function AdminMarketplacePage() {
  await requireProductAdmin()
  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-8">
      <MarketplaceWorkspace />
    </div>
  )
}
