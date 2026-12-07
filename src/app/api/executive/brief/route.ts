import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { loadExecutiveBrief } from '@/lib/executive/loader'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const MAX_DAYS = 365

/** `?days=` is clamped so a bad param cannot request an unbounded read. */
function parseDays(raw: string | null): number {
  const n = Number.parseInt(raw ?? '', 10)
  if (!Number.isFinite(n) || n <= 0) return 30
  return Math.min(MAX_DAYS, n)
}

/**
 * Executive brief. Deterministic aggregation only — no model calls.
 * Manager/admin/owner only, matching the /admin/intelligence page guard.
 */
export async function GET(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isOwner || auth.isAdmin || auth.isManager)) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  const days = parseDays(new URL(request.url).searchParams.get('days'))
  try {
    const client = await createServerSupabase()
    const brief = await loadExecutiveBrief(client, auth.orgId, days)
    return NextResponse.json(brief)
  } catch (err) {
    console.error('[executive-brief] build failed', err)
    return NextResponse.json({ error: 'Executive brief could not load.' }, { status: 500 })
  }
}
