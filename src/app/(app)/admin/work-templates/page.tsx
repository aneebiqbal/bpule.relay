import { requireProductAdmin } from '@/lib/auth/admin-page'
import { WorkTemplatesAdmin } from '@/components/admin/work-templates-admin'

export const dynamic = 'force-dynamic'

/** Admin → Work Setup → Work Templates. Reusable requirement shapes. */
export default async function AdminWorkTemplatesPage() {
  await requireProductAdmin()
  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-8">
      <WorkTemplatesAdmin />
    </div>
  )
}
