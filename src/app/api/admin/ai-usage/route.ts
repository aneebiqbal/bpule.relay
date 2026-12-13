/**
 * Admin AI Usage API
 *
 * Returns provider health + persisted usage telemetry.
 * Admin-only endpoint.
 */

import { NextResponse } from 'next/server'
import { getAllHealth, getCooldownRemaining } from '@/lib/ai/runtime'
import { getAiUsageStats, getRecentTraces } from '@/lib/ai/runtime/telemetry'
import { getBudgetStatus, getLedgerBudgetStatus } from '@/lib/ai/budget'
import { getExtractionTelemetry } from '@/lib/admin/observability'

export async function GET(request: Request) {
  const { getAuthContext, can } = await import('@/lib/auth/organization')
  const authCtx = await getAuthContext()
  if (!authCtx || !can(authCtx, 'VIEW_TEAM_ANALYTICS')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const orgId = authCtx.orgId

  // Real-time health (in-memory)
  const health = getAllHealth()
  const providers = health.map((h) => ({
    ...h,
    cooldownRemainingMs: getCooldownRemaining(h.provider, h.model, h.credentialId),
  }))

  // Persisted telemetry (from DB) — last 7 days
  let persistedStats = null
  if (orgId) {
    try {
      persistedStats = await getAiUsageStats(orgId, 7)
    } catch {
      // DB table may not exist yet (migration pending)
    }
  }

  // Extraction-run coverage against the durable trace authority.
  let extraction = null
  if (orgId) {
    try {
      extraction = await getExtractionTelemetry(orgId, 7)
    } catch {
      // Observability is diagnostic; never fail the usage response.
    }
  }

  // Recent durable operations, newest first. Empty when the table is absent.
  let recent: Awaited<ReturnType<typeof getRecentTraces>> = []
  if (orgId) {
    try {
      recent = await getRecentTraces(orgId, 20)
    } catch {
      recent = []
    }
  }

  // Budget: the durable ledger is authoritative; the per-process status is the
  // fallback when the ledger cannot be reached. Never a second authority.
  let budget: ReturnType<typeof getBudgetStatus> = getBudgetStatus(orgId)
  try {
    const { createServiceSupabase } = await import('@/lib/supabase/service')
    const ledger = await getLedgerBudgetStatus(createServiceSupabase(), orgId)
    if (ledger) {
      budget = {
        spentUsd: ledger.spentMicroUsd / 1_000_000,
        heldUsd: ledger.heldMicroUsd / 1_000_000,
        dailyLimitUsd: ledger.dailyLimitMicroUsd / 1_000_000,
        monthlyLimitUsd: ledger.monthlyLimitMicroUsd / 1_000_000,
        availableUsd: ledger.availableMicroUsd / 1_000_000,
        dailyExceeded: ledger.dailyExceeded,
        monthlyExceeded: ledger.monthlyExceeded,
      }
    }
  } catch {
    // Keep the per-process status.
  }

  // Real-time summary
  const totalRequests = providers.reduce((s, p) => s + p.requests, 0)
  const totalSuccesses = providers.reduce((s, p) => s + p.successes, 0)

  return NextResponse.json({
    realtime: {
      totalRequests,
      totalSuccesses,
      totalErrors: providers.reduce((s, p) => s + p.errors, 0),
      successRate: totalRequests > 0 ? Math.round((totalSuccesses / totalRequests) * 100) : 100,
    },
    persisted: persistedStats,
    extraction,
    budget,
    recent,
    providers,
    generatedAt: new Date().toISOString(),
  })
}
