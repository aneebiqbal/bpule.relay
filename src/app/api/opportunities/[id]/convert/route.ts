import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { convertDossierToLead } from '@/lib/opportunities/service'

export const dynamic = 'force-dynamic'

/**
 * Convert a dossier to an assigned lead. The lead is created through the
 * canonical store path; conversion is idempotent.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const assigneeRepId = typeof body?.assigneeRepId === 'string' && body.assigneeRepId.trim()
    ? body.assigneeRepId.trim()
    : null

  try {
    const store = await createScoutStore()
    const result = await convertDossierToLead(store.getSupabaseClient(), {
      orgId: auth.orgId,
      dossierId: id,
      actorRepId: auth.repId,
      assigneeRepId,
      store,
      auth,
    })
    return NextResponse.json(result, {
      status: result.blocked ? 409 : result.alreadyConverted ? 200 : 201,
    })
  } catch (error) {
    console.error('opportunity convert failed:', error)
    return NextResponse.json({ error: 'Could not convert the opportunity.' }, { status: 500 })
  }
}
