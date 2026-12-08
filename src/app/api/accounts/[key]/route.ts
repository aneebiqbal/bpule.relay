import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { loadCompany } from '@/lib/operations/accounts'

export const dynamic = 'force-dynamic'

/** One canonical account in the caller's org. A missing key is a 404, never a cross-tenant row. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  const { key } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const client = (await createScoutStore()).getSupabaseClient()
    const account = await loadCompany(client, auth.orgId, decodeURIComponent(key))
    if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ account })
  } catch (error) {
    console.error('account detail failed:', error)
    return NextResponse.json({ error: 'Could not load the account.' }, { status: 500 })
  }
}
