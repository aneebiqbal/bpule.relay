import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { listTeamTraining } from '@/lib/training/service'

export const dynamic = 'force-dynamic'

/** GET /api/team/training — manager readiness across the team. */
export async function GET() {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
  }
  const client = await createServerSupabase()
  const team = await listTeamTraining(client, auth.orgId)
  return NextResponse.json({ team })
}
