import { requireProductAdmin } from '@/lib/auth/admin-page'
import { QaCenter } from '@/components/admin/qa-center'

export const dynamic = 'force-dynamic'

/**
 * Admin → System / Quality → QA & Trust. The page is a client workspace, but
 * the route is admin-gated on the server; the underlying API independently
 * enforces VIEW_TEAM_ANALYTICS.
 */
export default async function AdminQaPage() {
  await requireProductAdmin()
  return <QaCenter />
}
