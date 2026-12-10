/**
 * Research AI budget — conservative caps plus an atomic reservation.
 *
 * `relay_ai_usage` is a per-organization/day ledger written by
 * `public.relay_ai_reserve` in Postgres, so two concurrent research requests
 * cannot both read "under cap" and then spend. This module only reads caps
 * from the environment and translates the function result; it never decides
 * to exceed a cap silently. If the ledger or function is unavailable the
 * reservation fails closed: no model call happens.
 */

import type { DbClient } from '@/lib/db/types'

export interface AiBudgetCaps {
  dailyCalls: number
  monthlyCalls: number
  dailyCents: number
  monthlyCents: number
}

export interface AiUsageTotals {
  calls: number
  cents: number
}

export interface AiReservation {
  ok: boolean
  reason?: string
  /** Day totals after the reservation, when the ledger answered. */
  calls?: number
  cents?: number
}

const DEFAULT_CAPS: AiBudgetCaps = {
  dailyCalls: 25,
  monthlyCalls: 500,
  dailyCents: 250,
  monthlyCents: 5_000,
}

function intFrom(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = Number(env[key])
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : fallback
}

/**
 * The Supabase (PostgREST) adapter resolves an RPC to the function's return
 * value; the SQL adapters resolve `select * from fn(...)` to rows whose single
 * column is named after the function. Accept either.
 */
function rpcPayload<T>(data: unknown, functionName: string): Partial<T> {
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined
  if (row && typeof row === 'object' && functionName in row) return row[functionName] as Partial<T>
  return (row ?? {}) as Partial<T>
}

/** Caps are deployment policy, not schema. Conservative defaults; override by env. */
export function aiBudgetCaps(env: NodeJS.ProcessEnv = process.env): AiBudgetCaps {
  return {
    dailyCalls: intFrom(env, 'RELAY_AI_DAILY_CALLS', DEFAULT_CAPS.dailyCalls),
    monthlyCalls: intFrom(env, 'RELAY_AI_MONTHLY_CALLS', DEFAULT_CAPS.monthlyCalls),
    dailyCents: intFrom(env, 'RELAY_AI_DAILY_CENTS', DEFAULT_CAPS.dailyCents),
    monthlyCents: intFrom(env, 'RELAY_AI_MONTHLY_CENTS', DEFAULT_CAPS.monthlyCents),
  }
}

/** Flat per-call charge reserved before a model call. */
export function researchCallCents(env: NodeJS.ProcessEnv = process.env): number {
  return intFrom(env, 'RELAY_RESEARCH_CALL_CENTS', 5)
}

/** Pure day-cap check for tests/callers; the DB reservation also enforces monthly caps. */
export function aiBudgetExceeded(
  totals: AiUsageTotals,
  caps: Pick<AiBudgetCaps, 'dailyCalls' | 'dailyCents'>,
): { exceeded: boolean; reason: string | null } {
  if (totals.calls >= caps.dailyCalls) return { exceeded: true, reason: 'daily call cap exceeded' }
  if (totals.cents >= caps.dailyCents) return { exceeded: true, reason: 'daily cost cap exceeded' }
  return { exceeded: false, reason: null }
}

export interface ResearchBudgetToday {
  /** UTC calendar day the ledger row is reported for. */
  date: string
  calls: number
  cents: number
  monthToDateCalls: number
  monthToDateCents: number
  dailyCalls: number
  dailyCents: number
  monthlyCalls: number
  monthlyCents: number
}

/**
 * Today's consumption plus month-to-date totals, for the admin health surface.
 * Read-only; returns null when the ledger cannot be read so the caller can
 * render "unavailable" rather than a false zero.
 */
export async function researchBudgetToday(
  client: DbClient,
  organizationId: string,
): Promise<ResearchBudgetToday | null> {
  const caps = aiBudgetCaps()
  const now = new Date()
  const date = now.toISOString().slice(0, 10)
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    .toISOString()
    .slice(0, 10)
  const { data, error } = await client
    .from('relay_ai_usage')
    .select('usage_date, calls, cents')
    .eq('organization_id', organizationId)
    .gte('usage_date', monthStart)
    .limit(31)
  if (error) return null

  let calls = 0
  let cents = 0
  let monthToDateCalls = 0
  let monthToDateCents = 0
  for (const row of (data ?? []) as Array<{ usage_date: string; calls: number; cents: number }>) {
    const dayCalls = Number(row.calls) || 0
    const dayCents = Number(row.cents) || 0
    monthToDateCalls += dayCalls
    monthToDateCents += dayCents
    if (String(row.usage_date).slice(0, 10) === date) {
      calls = dayCalls
      cents = dayCents
    }
  }

  return {
    date,
    calls,
    cents,
    monthToDateCalls,
    monthToDateCents,
    dailyCalls: caps.dailyCalls,
    dailyCents: caps.dailyCents,
    monthlyCalls: caps.monthlyCalls,
    monthlyCents: caps.monthlyCents,
  }
}

export interface ResearchBudgetReconciliation {
  /** UTC day the report was computed for. */
  date: string
  monthToDateCalls: number
  monthToDateCents: number
  /** Model calls recorded by research runs, and their expected cost. */
  expectedCalls: number
  expectedCents: number
  /** Ledger minus expected. Non-zero means reserved calls never happened. */
  driftCalls: number
  driftCents: number
  runsWithModelCalls: number
  ok: boolean
}

/**
 * Reconcile the AI ledger against actual research-run model calls.
 *
 * `relay_ai_reserve` increments before the model call and is the authority for
 * cap enforcement; a reservation whose call never happened (infer threw) is
 * released by the orchestrator. This read-only comparison surfaces any residual
 * drift so a capped organisation is never silently over-charged, and returns
 * null when either source cannot be read rather than reporting a false zero.
 */
export async function reconcileResearchBudget(
  client: DbClient,
  organizationId: string,
  now = new Date(),
): Promise<ResearchBudgetReconciliation | null> {
  const date = now.toISOString().slice(0, 10)
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    .toISOString()
    .slice(0, 10)

  const [usage, runs] = await Promise.all([
    client
      .from('relay_ai_usage')
      .select('usage_date, calls, cents')
      .eq('organization_id', organizationId)
      .gte('usage_date', monthStart)
      .limit(31),
    client
      .from('content_research_runs')
      .select('id, ai_calls, updated_at')
      .eq('organization_id', organizationId)
      .gte('updated_at', monthStart)
      .gt('ai_calls', 0)
      // shortcut: bounded read, newest-first drift detection rather than a
      // full audit; upgrade if an exact historical reconciliation is needed.
      .order('updated_at', { ascending: false })
      .limit(500),
  ])
  if (usage.error || runs.error) return null

  let monthToDateCalls = 0
  let monthToDateCents = 0
  for (const row of (usage.data ?? []) as Array<{ calls: number; cents: number }>) {
    monthToDateCalls += Number(row.calls) || 0
    monthToDateCents += Number(row.cents) || 0
  }

  let expectedCalls = 0
  const runRows = (runs.data ?? []) as Array<{ ai_calls: number }>
  for (const row of runRows) expectedCalls += Number(row.ai_calls) || 0
  const expectedCents = expectedCalls * researchCallCents()

  const driftCalls = monthToDateCalls - expectedCalls
  const driftCents = monthToDateCents - expectedCents

  return {
    date,
    monthToDateCalls,
    monthToDateCents,
    expectedCalls,
    expectedCents,
    driftCalls,
    driftCents,
    runsWithModelCalls: runRows.length,
    ok: driftCalls === 0 && driftCents === 0,
  }
}

/**
 * Return one reserved call after the model call did not happen. Fail closed:
 * an unavailable ledger is reported, never treated as a successful release.
 */
export async function releaseRelayAiBudget(
  client: DbClient,
  organizationId: string,
  cents: number,
): Promise<AiReservation> {
  try {
    const { data, error } = await client.rpc('relay_ai_release', {
      p_org: organizationId,
      p_cents: cents,
    })
    if (error) return { ok: false, reason: 'AI usage tracking unavailable' }
    const payload = rpcPayload<AiReservation>(data, 'relay_ai_release')
    return {
      ok: Boolean(payload.ok),
      reason: payload.reason ?? undefined,
      calls: typeof payload.calls === 'number' ? payload.calls : undefined,
      cents: typeof payload.cents === 'number' ? payload.cents : undefined,
    }
  } catch {
    return { ok: false, reason: 'AI usage tracking unavailable' }
  }
}

/**
 * Reserve one model call against the org's caps. Fail closed: an unknown
 * ledger state is a refusal, never permission to spend untracked.
 */
export async function reserveRelayAiBudget(
  client: DbClient,
  organizationId: string,
  cents: number,
): Promise<AiReservation> {
  const caps = aiBudgetCaps()
  try {
    const { data, error } = await client.rpc('relay_ai_reserve', {
      p_org: organizationId,
      p_cents: cents,
      p_daily_calls: caps.dailyCalls,
      p_monthly_calls: caps.monthlyCalls,
      p_daily_cents: caps.dailyCents,
      p_monthly_cents: caps.monthlyCents,
    })
    if (error) return { ok: false, reason: 'AI usage tracking unavailable' }
    const payload = rpcPayload<AiReservation>(data, 'relay_ai_reserve')
    return {
      ok: Boolean(payload.ok),
      reason: payload.reason ?? undefined,
      calls: typeof payload.calls === 'number' ? payload.calls : undefined,
      cents: typeof payload.cents === 'number' ? payload.cents : undefined,
    }
  } catch {
    return { ok: false, reason: 'AI usage tracking unavailable' }
  }
}
