import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { DossierRejectionError, rejectDossier } from '@/lib/opportunities/service'

export const dynamic = 'force-dynamic'

/**
 * POST /api/opportunities/[id]/reject — manager/admin.
 * Body: { reason: 'not_a_fit' | 'full_time_employment' | ... }
 *
 * Records an allowlisted rejection reason. Idempotent per reason; a converted
 * dossier is owned by its lead and refuses the write.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!auth.isAdmin && !auth.isManager) {
    return NextResponse.json({ error: 'Manager or admin role required.' }, { status: 403 })
  }

  const body = await request.json().catch(() => ({}))
  const reason = typeof body?.reason === 'string' ? body.reason : ''

  try {
    const client = (await createScoutStore()).getSupabaseClient()
    const dossier = await rejectDossier(client, auth.orgId, id, reason)
    return NextResponse.json({ dossier })
  } catch (error) {
    if (error instanceof DossierRejectionError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error('opportunity reject failed:', error)
    return NextResponse.json({ error: 'Could not reject the opportunity.' }, { status: 500 })
  }
}
