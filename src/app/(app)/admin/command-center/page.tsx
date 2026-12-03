import { redirect } from 'next/navigation'
import { requireAdminOpsContext } from '@/lib/operations/page-context'

export const dynamic = 'force-dynamic'

/**
 * Legacy admin home for the team command table — V7 canonical surface is `/dashboard`.
 */
export default async function AdminCommandCenterPage() {
  await requireAdminOpsContext()
  redirect('/dashboard')
}