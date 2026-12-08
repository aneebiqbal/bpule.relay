import { redirect } from 'next/navigation'
import { getAuthContext } from '@/lib/auth/organization'
import { ExecutiveBriefView } from '@/components/admin/executive-brief'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/** Executive workspace. Manager/admin/owner only. */
export default async function AdminIntelligencePage() {
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  if (!(auth.isOwner || auth.isAdmin || auth.isManager)) redirect('/dashboard')

  return <ExecutiveBriefView />
}
