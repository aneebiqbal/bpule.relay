import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { listExecutiveBriefHistory } from '@/lib/executive/loader'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const MAX_DAYS = 365

function parseDays(raw: string | null): number {
  const n = Number.parseInt(raw ?? '', 10)
  if (!Number.isFinite(n) || n <= 0) return 30
  return Math.min(MAX_DAYS, n)
}

/** Stored briefs, newest first. Manager/admin/owner only. */
export async function GET(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isOwner || auth.isAdmin || auth.isManager)) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  const days = parseDays(new URL(request.url).searchParams.get('days'))
  try {
    const client = await createServerSupabase()
    const briefs = await listExecutiveBriefHistory(client, auth.orgId, days)
    return NextResponse.json({ ok: true, briefs })
  } catch (err) {
    console.error('[executive-brief] history failed', err)
    return NextResponse.json({ error: 'Executive brief history could not load.' }, { status: 500 })
  }
}
