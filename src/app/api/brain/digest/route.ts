import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { dailyDigest } from '@/lib/brain/service'

export const dynamic = 'force-dynamic'

/**
 * GET /api/brain/digest?repId=… — the org's cached learning-loop digest.
 * Manager/admin/owner only, or a rep reading their own digest.
 */
export async function GET(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const repId = request.nextUrl.searchParams.get('repId') ?? undefined
  const privileged = auth.isManager || auth.isAdmin || auth.isOwner
  if (!privileged && repId !== auth.repId) {
    return NextResponse.json({ error: 'Not authorized for this digest.' }, { status: 403 })
  }

  const client = await createServerSupabase()
  try {
    const digest = await dailyDigest(client, auth.orgId)
    return NextResponse.json({ ok: true, digest })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
