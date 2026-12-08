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
    const payload = (data ?? {}) as Partial<AiReservation>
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
