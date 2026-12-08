import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { getDossier } from '@/lib/opportunities/service'

export const dynamic = 'force-dynamic'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const client = (await createScoutStore()).getSupabaseClient()
    const dossier = await getDossier(client, auth.orgId, id)
    if (!dossier) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ dossier })
  } catch (error) {
    console.error('opportunity detail failed:', error)
    return NextResponse.json({ error: 'Could not load the opportunity.' }, { status: 500 })
  }
}
