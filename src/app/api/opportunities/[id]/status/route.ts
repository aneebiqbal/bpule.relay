import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { DossierStatusError, setDossierStatus } from './service'

export const dynamic = 'force-dynamic'

/**
 * POST /api/opportunities/[id]/status
 * Body: { status: 'QUALIFIED' | 'ARCHIVED' }
 *
 * Deterministic, idempotent dossier status control. Conversion owns CONVERTED;
 * this route never returns a dossier to OPEN.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const status = typeof body?.status === 'string' ? body.status : ''

  try {
    const client = (await createScoutStore()).getSupabaseClient()
    const result = await setDossierStatus(client, auth.orgId, id, status)
    return NextResponse.json(result)
  } catch (error) {
    if (error instanceof DossierStatusError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error('opportunity status failed:', error)
    return NextResponse.json({ error: 'Could not update the opportunity status.' }, { status: 500 })
  }
}
