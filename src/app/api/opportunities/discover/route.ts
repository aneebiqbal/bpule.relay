import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServiceSupabase } from '@/lib/supabase/service'
import { runOpportunityDiscovery } from '@/lib/opportunities/discovery-run'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

interface DiscoverBody {
  sources?: string[]
  maxSources?: number
  timeoutMs?: number
  force?: boolean
  includeUpwork?: boolean
  upworkLimit?: number
}

/**
 * Trigger one opportunity-discovery run (manager/admin only).
 *
 * The scheduled job feed already writes canonical `jobs`; this endpoint turns
 * enabled keyless sources into dossiers for the caller's org and reports real
 * counts plus source health. Nothing is fabricated: an unreachable source is a
 * failed summary, not a stub record.
 */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!auth.isAdmin && !auth.isManager) {
    return NextResponse.json({ error: 'Manager or admin role required.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as DiscoverBody | null
  const sourceIds = Array.isArray(body?.sources)
    ? body.sources.filter((value): value is string => typeof value === 'string' && Boolean(value.trim())).map((value) => value.trim())
    : undefined
  const maxSources = Math.min(Math.max(Number(body?.maxSources ?? 4) || 4, 1), 8)
  const timeoutMs = Math.min(Math.max(Number(body?.timeoutMs ?? 8000) || 8000, 1000), 20_000)

  try {
    const result = await runOpportunityDiscovery(createServiceSupabase(), auth.orgId, {
      sourceIds,
      maxSources,
      timeoutMs,
      // A manual trigger should really re-read the enabled sources.
      force: body?.force ?? true,
      includeUpwork: Boolean(body?.includeUpwork),
      upworkLimit: Number(body?.upworkLimit ?? 25),
    })
    return NextResponse.json(result, { status: result.locked ? 423 : 200 })
  } catch (error) {
    console.error('opportunity discovery failed:', error)
    return NextResponse.json({ error: 'Discovery run failed.' }, { status: 500 })
  }
}
