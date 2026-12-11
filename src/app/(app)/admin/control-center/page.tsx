import { requireAdminOpsContext } from '@/lib/operations/page-context'
import { loadTeamProfileDirectory } from '@/lib/team/profiles'
import { scanAssignmentDrift } from '@/lib/profiles/reconcile'
import { ControlCenter } from '@/components/admin/control-center'

export const dynamic = 'force-dynamic'

/**
 * Admin → Control Center: assignment reconciliation and data tools.
 *
 * Routine people, profile, channel, target and task management lives in the
 * unified Team workspace (`/team`). This page keeps only the admin-only queue.
 */
export default async function AdminControlCenterPage({
  searchParams,
}: {
  searchParams: Promise<{ archived?: string }>
}) {
  const { archived } = await searchParams
  const ctx = await requireAdminOpsContext()

  const [profiles, reconciliation] = await Promise.all([
    loadTeamProfileDirectory(ctx.auth.orgId, { includeArchived: archived === '1' }),
    scanAssignmentDrift(ctx.client, ctx.auth.orgId),
  ])

  return (
    <ControlCenter
      profiles={profiles.rows}
      businessDate={profiles.businessDate}
      report={reconciliation}
      isAdmin={ctx.auth.isAdmin || ctx.auth.isOwner}
    />
  )
}
