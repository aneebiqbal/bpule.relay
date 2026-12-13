import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { resolveOperationalScope } from '@/lib/operations/scope'
import { loadQualityWorkspace, parseQualityFilters } from '@/lib/quality/directory'

export const dynamic = 'force-dynamic'

/** GET /api/team/quality — message directory + intelligence for the manager's scope. */
export async function GET(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Manager review only.' }, { status: 403 })
  }
  const client = await createServerSupabase()
  const scope = await resolveOperationalScope(client, auth)
  const filters = parseQualityFilters(Object.fromEntries(request.nextUrl.searchParams))
  const data = await loadQualityWorkspace(client, auth, scope, filters)
  return NextResponse.json(data)
}
