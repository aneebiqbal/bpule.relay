import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { listReviewQueue } from '@/lib/training/review-queue'

export const dynamic = 'force-dynamic'

/** GET /api/team/training/review-queue — submitted work awaiting a manager, oldest first. */
export async function GET() {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
  }
  const client = await createServerSupabase()
  const items = await listReviewQueue(client, auth.orgId)
  return NextResponse.json({ items })
}
