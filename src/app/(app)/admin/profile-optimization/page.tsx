import { requireProductAdmin } from '@/lib/auth/admin-page'
import { ProfileOptimizationAdmin } from '@/components/admin/profile-optimization-admin'

export const dynamic = 'force-dynamic'

/** Admin → Profile 360 → Optimization. Assign profile improvements to reps. */
export default async function AdminProfileOptimizationPage() {
  await requireProductAdmin()
  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-8">
      <ProfileOptimizationAdmin />
    </div>
  )
}
