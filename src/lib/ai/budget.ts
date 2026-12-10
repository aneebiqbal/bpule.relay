/**
 * Daily/monthly AI budget enforcement, with atomic reserve → settle/release
 * reconciliation.
 *
 * Lifecycle of one generation:
 *   1. `reserveBudget(estimate)` holds funds before the provider call.
 *   2. `recordCost(actual)` mirrors real spend locally for the usage summary.
 *   3. `settleReservation(reservation, { costUsd })` records the real cost
 *      against the hold; `releaseReservation` returns it with no charge.
 *
 * When a SQL-capable `DbClient` is supplied for a UUID organization, the
 * authoritative holds and spend live in PostgreSQL (`relay_ai_budget_*`,
 * migration 20261218010000) and are enforced by `relay_ai_budget_reserve` /
 * `relay_ai_budget_settle`. That path is restart-safe and shared by every
 * instance: two processes cannot both spend the same headroom, settlements are
 * idempotent, and stale holds expire. If the ledger cannot be reached the
 * reservation fails closed (null), so an untracked spend never happens.
 *
 * Without a client (scripts, unit tests, non-UUID scopes) the same API falls
 * back to the per-process Maps below. That path is per-process by construction
 * and is only for contexts that have no database; production calls always
 * resolve a client.
 */

import type { DbClient } from '@/lib/db/types'

interface BudgetState {
  date: string
  month: string
  totalUsd: number
  monthTotalUsd: number
  gptUsd: number
  calls: number
  cacheHits: number
  cacheMisses: number
  escalations: number
  byFeature: Record<string, { calls: number; tokens: number; costUsd: number }>
}

interface Reservation {
  id: string
  organizationId: string | null
  bucket: string
  amountUsd: number
  feature: string
  createdAt: number
  /** Present when the hold lives in PostgreSQL rather than the local Maps. */
  durable?: boolean
  client?: DbClient
}

const GLOBAL_BUCKET = '__global__'
const buckets = new Map<string, BudgetState>()
const reservations: Reservation[] = []
let reservationSeq = 0

const MICRO_PER_USD = 1_000_000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function toMicroUsd(usd: number): number {
  return Math.round(usd * MICRO_PER_USD)
}

function isUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

/**
 * The Supabase (PostgREST) adapter resolves an RPC to the function's return
 * value; the SQL adapters resolve `select * from fn(...)` to rows whose single
 * column is named after the function. Accept either.
 */
function rpcRow<T>(data: unknown, functionName: string): T | null {
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined
  if (!row || typeof row !== 'object') return null
  if (functionName in row) return row[functionName] as T
  return row as T
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

function thisMonth(): string {
  return new Date().toISOString().slice(0, 7)
}

export function bucketKeyFor(organizationId?: string | null): string {
  return organizationId || GLOBAL_BUCKET
}

function getBudgetState(bucket: string = GLOBAL_BUCKET): BudgetState {
  let state = buckets.get(bucket)
  const day = today()
  const month = thisMonth()
  if (!state) {
    state = emptyState(day, month)
    buckets.set(bucket, state)
  }
  if (state.month !== month) {
    // New calendar month: monthly spend resets, daily stays broken out.
    state.month = month
    state.monthTotalUsd = 0
  }
  if (state.date !== day) {
    state.date = day
    state.totalUsd = 0
    state.gptUsd = 0
    state.calls = 0
    state.cacheHits = 0
    state.cacheMisses = 0
    state.escalations = 0
    state.byFeature = {}
  }
  return state
}

function emptyState(day: string, month: string): BudgetState {
  return {
    date: day,
    month,
    totalUsd: 0,
    monthTotalUsd: 0,
    gptUsd: 0,
    calls: 0,
    cacheHits: 0,
    cacheMisses: 0,
    escalations: 0,
    byFeature: {},
  }
}

export function aiDailyBudgetUsd(): number {
  return Number(process.env.AI_DAILY_BUDGET ?? '50')
}

export function aiMonthlyBudgetUsd(): number {
  return Number(process.env.AI_MONTHLY_BUDGET ?? '500')
}

export function aiGptDailyBudgetUsd(): number {
  return Number(process.env.AI_GPT_DAILY_BUDGET ?? '10')
}

export interface CostRecord {
  feature: string
  operation: string
  provider: string
  model: string
  inputTokens: number
  outputTokens: number
  latencyMs: number
  cacheHit: boolean
  retryCount: number
  fallback: boolean
  escalationReason?: string
  estimatedCostUsd: number
  costTier: string
  /** Org scope. Omitted = global bucket, preserving legacy callers/tests. */
  organizationId?: string
}

/** Funds currently held for in-flight calls in a bucket. */
function heldUsd(bucket: string): number {
  let sum = 0
  for (const r of reservations) if (r.bucket === bucket) sum += r.amountUsd
  return sum
}

export interface BudgetStatus {
  spentUsd: number
  heldUsd: number
  dailyLimitUsd: number
  monthlyLimitUsd: number
  availableUsd: number
  dailyExceeded: boolean
  monthlyExceeded: boolean
}

export function getBudgetStatus(organizationId?: string | null): BudgetStatus {
  const bucket = bucketKeyFor(organizationId)
  const s = getBudgetState(bucket)
  const held = heldUsd(bucket)
  const dailyLimit = aiDailyBudgetUsd()
  const monthlyLimit = aiMonthlyBudgetUsd()
  const dailyExceeded = s.totalUsd >= dailyLimit
  const monthlyExceeded = s.monthTotalUsd >= monthlyLimit
  return {
    spentUsd: s.totalUsd,
    heldUsd: held,
    dailyLimitUsd: dailyLimit,
    monthlyLimitUsd: monthlyLimit,
    availableUsd: Math.max(
      0,
      Math.min(dailyLimit - s.totalUsd, monthlyLimit - s.monthTotalUsd) - held,
    ),
    dailyExceeded,
    monthlyExceeded,
  }
}

export interface BudgetReservation {
  readonly id: string
  readonly organizationId: string | null
  readonly amountUsd: number
  readonly feature: string
  readonly createdAt: number
  readonly bucket: string
  /** True when the hold is enforced by PostgreSQL, not the local Maps. */
  readonly durable?: boolean
  /** The client that created the hold; settle/release reuse it. */
  readonly client?: DbClient
}

export interface BudgetSettlement {
  /** Real cost. Defaults to the reserved estimate. */
  costUsd?: number
  status?: 'settled' | 'partial' | 'failed'
  error?: string
}

export interface ReserveBudgetOptions {
  estimatedCostUsd: number
  organizationId?: string | null
  feature?: string
  /** SQL-capable client. When present for a UUID org, the DB ledger is authoritative. */
  client?: DbClient | null
  /** OpenAI/tier4 calls count against the GPT daily cap. */
  isGpt?: boolean
  /** Client retry key; a repeat reserve returns the original hold. */
  idempotencyKey?: string
  /** Hold TTL in seconds. Defaults to 900. */
  ttlSeconds?: number
}

interface LedgerReservationResult {
  ok: boolean
  reason?: string
  reservation_id?: string
  duplicate?: boolean
  status?: string
  spent_micro_usd?: number
  held_micro_usd?: number
}

/**
 * Atomically hold `estimatedCostUsd` for an upcoming call.
 * Returns null (fail closed) when the estimate is not finite, pricing is
 * unknown to the caller (NaN), the hold would cross the daily/monthly cap, or
 * the durable ledger cannot be reached.
 */
export async function reserveBudget(opts: ReserveBudgetOptions): Promise<BudgetReservation | null> {
  const amount = opts.estimatedCostUsd
  if (!Number.isFinite(amount) || amount < 0) return null
  const bucket = bucketKeyFor(opts.organizationId)
  const feature = opts.feature ?? 'unknown'

  // Durable path: a real organization plus a SQL-capable client. The RPC
  // serializes on a transaction-scoped advisory lock, so concurrent instances
  // cannot both pass the headroom check.
  if (opts.client && isUuid(opts.organizationId)) {
    const { data, error } = await opts.client.rpc<unknown>('relay_ai_budget_reserve', {
      p_org: opts.organizationId,
      p_estimated_micro_usd: toMicroUsd(amount),
      p_daily_micro_usd: toMicroUsd(aiDailyBudgetUsd()),
      p_monthly_micro_usd: toMicroUsd(aiMonthlyBudgetUsd()),
      p_gpt_daily_micro_usd: toMicroUsd(aiGptDailyBudgetUsd()),
      p_is_gpt: Boolean(opts.isGpt),
      p_feature: feature,
      p_idempotency_key: opts.idempotencyKey ?? null,
      p_ttl_seconds: opts.ttlSeconds ?? 900,
    })
    // Unknown ledger state is a refusal, never permission to spend untracked.
    const payload = rpcRow<LedgerReservationResult>(data, 'relay_ai_budget_reserve')
    if (error || !payload || payload.ok !== true || !payload.reservation_id) return null
    const reservation: Reservation = {
      id: String(payload.reservation_id),
      organizationId: opts.organizationId ?? null,
      bucket,
      amountUsd: amount,
      feature,
      createdAt: Date.now(),
      durable: true,
      client: opts.client,
    }
    reservations.push(reservation)
    return reservation
  }

  // Production has a durable ledger. A call with no resolvable org/client fails
  // closed rather than silently spending from a per-process bucket that a
  // restart or second instance resets. Tests and local dev opt back in.
  const allowMemoryBudget =
    process.env.RELAY_AI_ALLOW_MEMORY_BUDGET === '1' || process.env.NODE_ENV !== 'production'
  if (!allowMemoryBudget) return null

  // Per-process fallback (no database in scope). JS is single-threaded, so the
  // check-and-increment below is atomic within this process.
  const status = getBudgetStatus(opts.organizationId ?? null)
  if (status.dailyExceeded || status.monthlyExceeded) return null
  if (status.availableUsd < amount) return null
  const reservation: Reservation = {
    id: `res-${++reservationSeq}`,
    organizationId: opts.organizationId ?? null,
    bucket,
    amountUsd: amount,
    feature,
    createdAt: Date.now(),
  }
  reservations.push(reservation)
  return reservation
}

/** Return held funds without recording spend (call failed / was discarded). */
export async function releaseReservation(reservation: BudgetReservation): Promise<void> {
  if (reservation.durable && reservation.client) {
    const { error } = await reservation.client.rpc('relay_ai_budget_release', {
      p_reservation_id: reservation.id,
    })
    // The hold expires with its TTL; warn rather than turning a completed call
    // into a failure. The conservative direction is less headroom, not more.
    if (error) console.warn('[budget] durable release failed; hold expires with TTL:', error.message)
  }
  removeReservation(reservation)
}

/**
 * Settle a reservation against actual spend. The first settle wins; a retried
 * settle is a no-op, so a client retry can never charge twice. Actual cost is
 * recorded locally via `recordCost` by the caller for the per-process summary.
 */
export async function settleReservation(
  reservation: BudgetReservation,
  settlement: BudgetSettlement = {},
): Promise<void> {
  if (reservation.durable && reservation.client) {
    const { error } = await reservation.client.rpc('relay_ai_budget_settle', {
      p_reservation_id: reservation.id,
      p_actual_micro_usd: toMicroUsd(settlement.costUsd ?? reservation.amountUsd),
      p_status: settlement.status ?? 'settled',
      p_error: settlement.error ?? null,
    })
    if (error) console.warn('[budget] durable settle failed; hold expires with TTL:', error.message)
  }
  removeReservation(reservation)
}

function removeReservation(reservation: BudgetReservation): void {
  const i = reservations.indexOf(reservation as Reservation)
  if (i >= 0) reservations.splice(i, 1)
}

export function recordCost(record: CostRecord): void {
  const bucket = bucketKeyFor(record.organizationId)
  const s = getBudgetState(bucket)
  s.calls += 1
  s.totalUsd += record.estimatedCostUsd
  s.monthTotalUsd += record.estimatedCostUsd

  if (record.costTier === 'tier4' || record.provider === 'openai') {
    s.gptUsd += record.estimatedCostUsd
  }

  if (record.cacheHit) {
    s.cacheHits += 1
  } else {
    s.cacheMisses += 1
  }

  if (record.escalationReason) {
    s.escalations += 1
  }

  if (!s.byFeature[record.feature]) {
    s.byFeature[record.feature] = { calls: 0, tokens: 0, costUsd: 0 }
  }
  const feat = s.byFeature[record.feature]
  feat.calls += 1
  feat.tokens += record.inputTokens + record.outputTokens
  feat.costUsd += record.estimatedCostUsd
}

export function isBudgetExceeded(organizationId?: string | null): boolean {
  const status = getBudgetStatus(organizationId)
  return status.dailyExceeded
}

export function isGptBudgetExceeded(organizationId?: string | null): boolean {
  const bucket = bucketKeyFor(organizationId)
  const s = getBudgetState(bucket)
  return s.gptUsd >= aiGptDailyBudgetUsd()
}

export function getUsageSummary(organizationId?: string | null): {
  date: string
  totalUsd: number
  gptUsd: number
  calls: number
  cacheHitRate: number
  escalationRate: number
  byFeature: BudgetState['byFeature']
  budgetUsedPercent: number
  gptBudgetUsedPercent: number
} {
  const s = getBudgetState(bucketKeyFor(organizationId))
  const totalCache = s.cacheHits + s.cacheMisses
  return {
    date: s.date,
    totalUsd: Math.round(s.totalUsd * 10000) / 10000,
    gptUsd: Math.round(s.gptUsd * 10000) / 10000,
    calls: s.calls,
    cacheHitRate: totalCache > 0 ? Math.round((s.cacheHits / totalCache) * 100) : 0,
    escalationRate: s.calls > 0 ? Math.round((s.escalations / s.calls) * 100) : 0,
    byFeature: s.byFeature,
    budgetUsedPercent: Math.round((s.totalUsd / aiDailyBudgetUsd()) * 100),
    gptBudgetUsedPercent: Math.round((s.gptUsd / aiGptDailyBudgetUsd()) * 100),
  }
}

export interface LedgerBudgetStatus {
  ok?: boolean
  date: string
  spentMicroUsd: number
  heldMicroUsd: number
  calls: number
  monthSpentMicroUsd: number
  monthHeldMicroUsd: number
  gptSpentMicroUsd: number
  gptHeldMicroUsd: number
  availableMicroUsd: number
  dailyLimitMicroUsd: number
  monthlyLimitMicroUsd: number
  dailyExceeded: boolean
  monthlyExceeded: boolean
}

/** Read the durable ledger directly. Null when the ledger cannot be read. */
export async function getLedgerBudgetStatus(
  client: DbClient,
  organizationId: string,
): Promise<LedgerBudgetStatus | null> {
  const { data, error } = await client.rpc<unknown>('relay_ai_budget_status', {
    p_org: organizationId,
    p_daily_micro_usd: toMicroUsd(aiDailyBudgetUsd()),
    p_monthly_micro_usd: toMicroUsd(aiMonthlyBudgetUsd()),
    p_gpt_daily_micro_usd: toMicroUsd(aiGptDailyBudgetUsd()),
  })
  const payload = rpcRow<Record<string, unknown>>(data, 'relay_ai_budget_status')
  if (error || !payload || payload.ok === false) return null
  return {
    ok: true,
    date: String(payload.date ?? ''),
    spentMicroUsd: Number(payload.spent_micro_usd) || 0,
    heldMicroUsd: Number(payload.held_micro_usd) || 0,
    calls: Number(payload.calls) || 0,
    monthSpentMicroUsd: Number(payload.month_spent_micro_usd) || 0,
    monthHeldMicroUsd: Number(payload.month_held_micro_usd) || 0,
    gptSpentMicroUsd: Number(payload.gpt_spent_micro_usd) || 0,
    gptHeldMicroUsd: Number(payload.gpt_held_micro_usd) || 0,
    availableMicroUsd: Number(payload.available_micro_usd) || 0,
    dailyLimitMicroUsd: Number(payload.daily_limit_micro_usd) || 0,
    monthlyLimitMicroUsd: Number(payload.monthly_limit_micro_usd) || 0,
    dailyExceeded: Boolean(payload.daily_exceeded),
    monthlyExceeded: Boolean(payload.monthly_exceeded),
  }
}

/** Test seam: wipe every bucket and hold. */
export function resetBudgetState(): void {
  buckets.clear()
  reservations.length = 0
  reservationSeq = 0
}
