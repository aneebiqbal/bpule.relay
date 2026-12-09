/**
 * In-memory daily/monthly budget tracking for AI costs, with atomic
 * reserve → settle/release reconciliation.
 *
 * Lifecycle of one generation:
 *   1. `reserveBudget(estimate)` holds funds before the provider call.
 *   2. `recordCost(actual)` records real spend once usage is known.
 *   3. `releaseReservation()` returns the held funds (actual already recorded).
 * On failure/retry nothing was recorded, so releasing the hold is the whole
 * reconciliation; on success the difference between estimate and actual is
 * automatically returned because only the actual was ever spent.
 *
 * Holds and spends are tracked per organization bucket (`__global__` when no
 * org is known), so one org cannot spend another's headroom.
 *
 * For production deployments, replace the maps with Redis or DB-backed
 * counters — the reserve/settle API is the seam. State resets on process
 * restart (serverless-friendly); a hold never outlives its call because every
 * call site releases it in a finally/catch path.
 */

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
  bucket: string
  amountUsd: number
  feature: string
  createdAt: number
}

const GLOBAL_BUCKET = '__global__'
const buckets = new Map<string, BudgetState>()
const reservations: Reservation[] = []
let reservationSeq = 0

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

/**
 * Atomically hold `estimatedCostUsd` for an upcoming call.
 * Returns null (fail closed) when the estimate is not finite, pricing is
 * unknown to the caller (NaN), or the hold would cross the daily/monthly cap.
 * JS is single-threaded, so the check-and-increment below is atomic.
 */
export function reserveBudget(opts: {
  estimatedCostUsd: number
  organizationId?: string | null
  feature?: string
}): BudgetReservation | null {
  const amount = opts.estimatedCostUsd
  if (!Number.isFinite(amount) || amount < 0) return null
  const bucket = bucketKeyFor(opts.organizationId)
  const status = getBudgetStatus(opts.organizationId ?? null)
  if (status.dailyExceeded || status.monthlyExceeded) return null
  if (status.availableUsd < amount) return null
  const reservation: BudgetReservation = {
    id: `res-${++reservationSeq}`,
    organizationId: opts.organizationId ?? null,
    amountUsd: amount,
    feature: opts.feature ?? 'unknown',
    createdAt: Date.now(),
    bucket,
  }
  reservations.push(reservation)
  return reservation
}

export interface BudgetReservation {
  readonly id: string
  readonly organizationId: string | null
  readonly amountUsd: number
  readonly feature: string
  readonly createdAt: number
  readonly bucket: string
}

/** Return held funds without recording spend (call failed / was discarded). */
export function releaseReservation(reservation: BudgetReservation): void {
  const i = reservations.indexOf(reservation as Reservation)
  if (i >= 0) reservations.splice(i, 1)
}

/**
 * Settle a reservation against actual spend. Actual cost is recorded separately
 * via `recordCost`; this only returns the hold, which realizes the estimate vs
 * actual difference.
 */
export function settleReservation(reservation: BudgetReservation): void {
  releaseReservation(reservation)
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

/** Test seam: wipe every bucket and hold. */
export function resetBudgetState(): void {
  buckets.clear()
  reservations.length = 0
  reservationSeq = 0
}
