import { redirect } from 'next/navigation'
import { requireAdminOpsContext } from '@/lib/operations/page-context'

export const dynamic = 'force-dynamic'

/**
 * Legacy execution history heatmap — V7 lives on the dashboard daily matrix (`focus=matrix`).
 */
export default async function AdminActivityPage() {
  await requireAdminOpsContext()
  redirect('/dashboard?focus=matrix')
}