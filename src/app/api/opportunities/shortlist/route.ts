import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { getDefaultIcpProfile } from '@/lib/opportunities/icp'
import { listDossiers } from '@/lib/opportunities/service'
import { rankDossiers } from '@/lib/opportunities/shortlist'
import { loadSourceHealth, qualifiedYieldFromHealth } from '@/lib/opportunities/sources'

export const dynamic = 'force-dynamic'

/**
 * GET /api/opportunities/shortlist?limit=10 — manager/admin daily shortlist.
 *
 * Returns the top genuinely relevant opportunities (stored, deterministic rank)
 * with per-row reasons plus the real per-source yield/failure payload. Nothing
 * here is inferred from a model or invented to fill the page.
 */
export async function GET(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!auth.isAdmin && !auth.isManager) {
    return NextResponse.json({ error: 'Manager or admin role required.' }, { status: 403 })
  }

  const limitParam = Number(new URL(request.url).searchParams.get('limit'))
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 50) : 10

  try {
    const client = (await createScoutStore()).getSupabaseClient()
    const [dossiers, icp, sourceHealth] = await Promise.all([
      listDossiers(client, auth.orgId, { limit: 1000 }),
      getDefaultIcpProfile(client, auth.orgId),
      loadSourceHealth(client, auth.orgId),
    ])
    const items = rankDossiers(dossiers, icp, new Date(), { sourceHealth, limit })

    return NextResponse.json({
      generated_at: new Date().toISOString(),
      icp: { id: icp.id, name: icp.name, min_score: icp.min_score },
      counts: { considered: dossiers.length, returned: items.length },
      qualified_yield: qualifiedYieldFromHealth(sourceHealth),
      items,
      source_health: sourceHealth,
    })
  } catch (error) {
    console.error('opportunity shortlist failed:', error)
    return NextResponse.json({ error: 'Could not build the opportunity shortlist.' }, { status: 500 })
  }
}
