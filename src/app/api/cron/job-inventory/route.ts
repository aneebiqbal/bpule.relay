import { NextResponse } from 'next/server'
import { requireCronSecret, createServiceSupabase } from '@/lib/supabase/service'
import { reindexJobInventory } from '@/lib/job-discovery/inventory'
import { refreshJobMatches } from '@/lib/job-discovery/service'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/** Recompute the non-destructive feed index. Never deletes job rows. */
export async function GET(request: Request) {
  const auth = requireCronSecret(request)
  if (!auth.ok) return NextResponse.json({ error: 'Unauthorized.' }, { status: auth.status })
  const url = new URL(request.url)
  const sourceParam = url.searchParams.get('sources')
  const db = createServiceSupabase()
  const result = await reindexJobInventory(db, {
    sourceIds: sourceParam ? sourceParam.split(',').map((value) => value.trim()).filter(Boolean) : undefined,
    dryRun: url.searchParams.get('dryRun') === '1',
  })
  // Keep the per-profile match cache continuously populated: new jobs and new
  // dossier revisions are picked up on the same 15-minute tick, before a rep
  // opens For You / Ready Today.
  const orgs = await db.raw!<Array<{ organization_id: string }>>(
    `select distinct organization_id from profiles where organization_id is not null and archived_at is null limit 50`,
    [],
  )
  if (orgs.error) return NextResponse.json({ ok: false, error: orgs.error.message }, { status: 500 })
  let matchesRefreshed = 0
  for (const row of orgs.data ?? []) {
    matchesRefreshed += await refreshJobMatches(db, row.organization_id)
  }
  return NextResponse.json({ ok: true, ...result, matchesRefreshed })
}
