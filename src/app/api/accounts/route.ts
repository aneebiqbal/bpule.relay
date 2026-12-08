import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { loadCompanies } from '@/lib/operations/accounts'

export const dynamic = 'force-dynamic'

/**
 * Canonical accounts for Cmd-K and the account surfaces. Org scoping is
 * explicit: the org predicate is applied by the loader, never left to RLS.
 */
export async function GET(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const q = new URL(request.url).searchParams.get('q')
  try {
    const client = (await createScoutStore()).getSupabaseClient()
    const accounts = await loadCompanies(client, { orgId: auth.orgId, q })
    return NextResponse.json({ accounts })
  } catch (error) {
    console.error('accounts list failed:', error)
    return NextResponse.json({ error: 'Could not load accounts.' }, { status: 500 })
  }
}
