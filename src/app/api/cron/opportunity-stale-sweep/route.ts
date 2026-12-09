import { NextResponse } from 'next/server'
import { createServiceSupabase, requireCronSecret } from '@/lib/supabase/service'
import { markStaleDossiers } from '@/lib/opportunities/service'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const ORG_SCAN_LIMIT = 5000

/**
 * Daily stale-opportunity sweep.
 *
 * Archives dossiers whose evidence is older than the review window. A
 * purchasing-intent dossier is never auto-archived — it is reported for human
 * review (`skippedPurchasing`), because demand does not expire on a timer.
 * Idempotent: an already-archived row is skipped.
 *
 * No repo-managed systemd timer ships for this route yet (same coverage gap as
 * `/api/cron/archive-stale-leads`); the production schedule is owner-gated.
 */
export async function GET(request: Request) {
  const auth = requireCronSecret(request)
  if (!auth.ok) return NextResponse.json({ error: 'Unauthorized.' }, { status: auth.status })

  const url = new URL(request.url)
  const orgParam = url.searchParams.get('org')?.trim()
  const allowPurchasing = url.searchParams.get('allowPurchasing') === '1'
  const staleAfterDays = Number(url.searchParams.get('staleAfterDays') ?? 30)
  const window = Number.isFinite(staleAfterDays) && staleAfterDays > 0 ? Math.round(staleAfterDays) : 30

  try {
    const supabase = createServiceSupabase()
    let orgIds: string[] = []
    if (orgParam) {
      orgIds = [orgParam]
    } else {
      const { data, error } = await supabase
        .from('opportunity_dossiers')
        .select('organization_id')
        .neq('status', 'ARCHIVED')
        .limit(ORG_SCAN_LIMIT)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      orgIds = [...new Set((data ?? []).map((row) => row.organization_id as string).filter(Boolean))]
    }

    const summaries = []
    let archived = 0
    let skippedPurchasing = 0
    for (const orgId of orgIds) {
      const report = await markStaleDossiers(supabase, orgId, {
        now: new Date(),
        staleAfterDays: window,
        allowPurchasing,
        limit: 1000,
      })
      archived += report.archived
      skippedPurchasing += report.skippedPurchasing
      summaries.push({ orgId, ...report })
    }

    return NextResponse.json({
      ok: true,
      stale_after_days: window,
      organizations: orgIds.length,
      archived,
      skipped_purchasing: skippedPurchasing,
      summaries,
    })
  } catch (error) {
    console.error('opportunity stale sweep failed:', error)
    return NextResponse.json({ error: 'Stale sweep failed.' }, { status: 500 })
  }
}
