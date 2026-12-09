import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { listManagerFeedback } from '@/lib/relay/feedback'

export const dynamic = 'force-dynamic'

/** GET /api/manager/feedback — weak-message queue across the manager's scope. */
export async function GET() {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
  }
  const client = await createServerSupabase()
  const items = await listManagerFeedback(client, auth)
  return NextResponse.json({ items })
}
