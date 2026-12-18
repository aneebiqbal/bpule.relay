import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { runJobDiscovery } from '@/lib/job-discovery/ingest'
import { summarizeSyncRun } from '@/lib/job-discovery/sync-requests'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * Admin manual refresh. Bounded by the worker's own source cap and lock.
 *
 * `force: true` is what makes this a real resync: without it the worker's
 * polling interval filters every enabled source out and the button reports a
 * clean refresh of nothing. The response carries the per-run counts so the UI
 * can never describe a failed or empty run as successful.
 */
export async function POST(request: Request) {
  const store = await createScoutStore().catch(() => null)
  if (!store) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const auth = await getAuthContext().catch(() => null)
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isAdmin || auth.isOwner)) return NextResponse.json({ error: 'Admin only.' }, { status: 403 })
  const body = (await request.json().catch(() => ({}))) as { sourceIds?: string[] }
  const result = await runJobDiscovery({
    sourceIds: Array.isArray(body.sourceIds) ? body.sourceIds : undefined,
    maxSources: 4,
    timeoutMs: 20_000,
    force: true,
  })
  const summary = summarizeSyncRun(result)
  // Nothing checked, or every checked source failed: that is not a sync.
  const completed = summary.sourcesSucceeded > 0 && summary.failedSources < summary.sources
  return NextResponse.json(summary, { status: completed ? 200 : 423 })
}
