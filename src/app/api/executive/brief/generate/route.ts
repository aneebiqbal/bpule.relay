import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { generateExecutiveBrief } from '@/lib/executive/loader'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const MAX_DAYS = 365

function parseDays(raw: string | null): number {
  const n = Number.parseInt(raw ?? '', 10)
  if (!Number.isFinite(n) || n <= 0) return 30
  return Math.min(MAX_DAYS, n)
}

/**
 * Generate and persist today's executive brief. Owner/admin only.
 * Idempotent per day: the stored brief for (org, date) is replaced, not appended.
 */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isOwner || auth.isAdmin)) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  const days = parseDays(new URL(request.url).searchParams.get('days'))
  try {
    const client = await createServerSupabase()
    const brief = await generateExecutiveBrief(client, auth.orgId, days)
    return NextResponse.json({ ok: true, briefDate: brief.generatedAt.slice(0, 10), brief })
  } catch (err) {
    console.error('[executive-brief] generate failed', err)
    return NextResponse.json({ error: 'Executive brief could not be generated.' }, { status: 500 })
  }
}
