import { requireAdminOpsContext } from '@/lib/operations/page-context'
import { loadAdminOverview } from '@/lib/admin/load-admin-overview'
import { AdminOverview } from '@/components/admin/admin-overview'

export const dynamic = 'force-dynamic'

/**
 * Admin → Command: the organization overview.
 *
 * Four sections — Organization, AI operations, Commercial intelligence, System
 * operations — over canonical reads. Issues & Data is a secondary diagnostic
 * view reached from the overview.
 */
export default async function AdminCommandPage() {
  const ctx = await requireAdminOpsContext()
  const data = await loadAdminOverview(ctx.auth.orgId, ctx.client)

  return <AdminOverview data={data} />
}
