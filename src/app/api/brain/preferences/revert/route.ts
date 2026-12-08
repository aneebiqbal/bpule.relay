import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { revertPreferenceUpdate } from '@/lib/brain/service'

export const dynamic = 'force-dynamic'

/**
 * POST /api/brain/preferences/revert — append a restoring row and stamp the
 * original reverted_at. Admin/owner only; history is never deleted.
 */
export async function POST(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Admin only.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as {
    orgId?: string
    updateId?: string
    reason?: string | null
  } | null

  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  if (body.orgId && body.orgId !== auth.orgId) {
    return NextResponse.json({ error: 'Cross-tenant request.' }, { status: 403 })
  }
  if (!body.updateId) {
    return NextResponse.json({ error: 'updateId is required.' }, { status: 400 })
  }

  const client = await createServerSupabase()
  try {
    const result = await revertPreferenceUpdate(client, {
      orgId: auth.orgId,
      updateId: body.updateId,
      actorRepId: auth.repId,
      reason: typeof body.reason === 'string' ? body.reason.slice(0, 2000) : null,
    })
    return NextResponse.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    const status = message === 'UNKNOWN_PREFERENCE_UPDATE' ? 404 : 400
    return NextResponse.json({ error: message }, { status })
  }
}
