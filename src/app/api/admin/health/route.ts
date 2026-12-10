import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { can } from '@/lib/auth/organization'
import { createServiceSupabase } from '@/lib/supabase/service'
import { computeHealth } from '@/lib/admin/health'
import { reconcileResearchBudget, researchBudgetToday } from '@/lib/ai/research-budget'
import { schedulerDiagnostics } from '@/lib/scheduler/diagnostics'

export const maxDuration = 30

/**
 * GET /api/admin/health
 * Production health overview.
 * No AI calls — pure DB aggregation.
 */
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!can(ctx, 'VIEW_TEAM_ANALYTICS')) {
    return NextResponse.json({ error: 'Admin access required.' }, { status: 403 })
  }

  const client = createServiceSupabase()
  // Diagnostics are fail-soft: a missing scheduler/budget table degrades to
  // zeros/null instead of taking the whole health surface down.
  const [report, scheduler, researchBudget, budgetReconciliation] = await Promise.all([
    computeHealth(client, ctx.orgId),
    schedulerDiagnostics(client, ctx.orgId),
    researchBudgetToday(client, ctx.orgId),
    reconcileResearchBudget(client, ctx.orgId),
  ])
  return NextResponse.json({
    ...report,
    scheduler,
    researchBudget,
    researchBudgetReconciliation: budgetReconciliation,
  })
}
