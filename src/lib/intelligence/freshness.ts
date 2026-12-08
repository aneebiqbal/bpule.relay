/**
 * Freshness classification for evidence and recommendations.
 *
 * Pure and deterministic: every input is an ISO timestamp or a numeric epoch,
 * compared in milliseconds. Timezone handling is delegated to `Date.parse`,
 * which only accepts absolute instants; a bare date without a timezone is read
 * as UTC by the platform, never as the server's local wall clock. An invalid or
 * missing timestamp is `UNKNOWN`, never guessed.
 */

export type Freshness = 'FRESH' | 'RECENT' | 'AGING' | 'STALE' | 'UNKNOWN'

export const DEFAULT_STALE_DAYS = 30
export const FRESH_DAYS = 1
export const RECENT_DAYS = 7

const DAY_MS = 86_400_000

export interface FreshnessOptions {
  /** Comparison instant: epoch ms, ISO string or Date. Defaults to now. */
  now?: number | string | Date
  /** Days after which evidence is stale. Defaults to 30. */
  staleDays?: number
}

/** Parse any accepted instant into epoch ms, or null when it is not a real instant. */
function toEpochMs(value: number | string | Date | null | undefined): number | null {
  if (value == null) return null
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isFinite(ms) ? ms : null
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    const ms = Date.parse(trimmed)
    return Number.isFinite(ms) ? ms : null
  }
  return null
}

/**
 * Classify one observation instant.
 * Buckets: <=1d FRESH, <=7d RECENT, <=staleDays AGING, beyond that STALE.
 * A future instant is FRESH (it is not old), an invalid one is UNKNOWN.
 */
export function classifyFreshness(
  observedAt: string | number | Date | null | undefined,
  options: FreshnessOptions = {},
): Freshness {
  const observed = toEpochMs(observedAt)
  const now = toEpochMs(options.now ?? Date.now())
  if (observed === null || now === null) return 'UNKNOWN'
  const staleDays = options.staleDays ?? DEFAULT_STALE_DAYS
  const ageDays = Math.max(0, (now - observed) / DAY_MS)
  if (ageDays <= FRESH_DAYS) return 'FRESH'
  if (ageDays <= RECENT_DAYS) return 'RECENT'
  if (ageDays <= staleDays) return 'AGING'
  return 'STALE'
}

const EVIDENCE_TIME_KEYS = [
  'observedAt',
  'publishedAt',
  'capturedAt',
  'fetchedAt',
  'observed_at',
  'published_at',
  'recordedAt',
  'recorded_at',
] as const

/**
 * An evidence row: either a raw instant or an object carrying one of the known
 * timestamp fields. Unknown shapes are skipped, not fatal.
 */
export type EvidenceFreshnessRow =
  | string
  | number
  | Date
  | Record<string, unknown>
  | null
  | undefined

function evidenceTime(row: EvidenceFreshnessRow): number | null {
  if (row == null) return null
  if (typeof row === 'string' || typeof row === 'number' || row instanceof Date) {
    return toEpochMs(row)
  }
  if (typeof row === 'object') {
    for (const key of EVIDENCE_TIME_KEYS) {
      const ms = toEpochMs((row as Record<string, unknown>)[key] as string | null)
      if (ms !== null) return ms
    }
  }
  return null
}

export interface EvidenceFreshness {
  /** The worst bucket among the valid rows; UNKNOWN when none could be read. */
  overall: Freshness
  oldestAt: string | null
  newestAt: string | null
  /** Count of valid rows older than the staleness threshold. */
  staleCount: number
}

/** Roll a set of evidence rows up into one freshness signal. */
export function freshnessForEvidence(
  rows: ReadonlyArray<EvidenceFreshnessRow>,
  options: FreshnessOptions = {},
): EvidenceFreshness {
  const now = toEpochMs(options.now ?? Date.now())
  const staleDays = options.staleDays ?? DEFAULT_STALE_DAYS
  const rank: Record<Freshness, number> = { FRESH: 0, RECENT: 1, AGING: 2, STALE: 3, UNKNOWN: -1 }

  let oldest: number | null = null
  let newest: number | null = null
  let staleCount = 0
  let worst: Freshness = 'FRESH'

  for (const row of rows) {
    const ms = evidenceTime(row)
    if (ms === null) continue
    oldest = oldest === null ? ms : Math.min(oldest, ms)
    newest = newest === null ? ms : Math.max(newest, ms)
    if (now === null) continue
    const bucket = classifyFreshness(new Date(ms).toISOString(), { now, staleDays })
    if (bucket === 'STALE') staleCount += 1
    if (rank[bucket] > rank[worst]) worst = bucket
  }

  if (oldest === null || newest === null) {
    return { overall: 'UNKNOWN', oldestAt: null, newestAt: null, staleCount: 0 }
  }
  return {
    overall: now === null ? 'UNKNOWN' : worst,
    oldestAt: new Date(oldest).toISOString(),
    newestAt: new Date(newest).toISOString(),
    staleCount,
  }
}

export interface StaleRecommendationInput {
  lastOutcomeAt?: string | null
  subjectChangedAt?: string | null
  now?: number | string | Date
  staleDays?: number
}

/**
 * Warn when a recommendation should not be trusted as-is: either the subject
 * changed after the last recorded outcome, or that outcome is older than the
 * staleness window. Returns null when there is nothing to warn about (including
 * no recorded outcome at all — there is then no basis for a warning).
 */
export function staleRecommendationWarning(input: StaleRecommendationInput): string | null {
  const now = toEpochMs(input.now ?? Date.now())
  const lastOutcome = toEpochMs(input.lastOutcomeAt)
  const subjectChanged = toEpochMs(input.subjectChangedAt)
  if (now === null || lastOutcome === null) return null

  if (subjectChanged !== null && subjectChanged > lastOutcome) {
    return 'The subject changed after the last recorded outcome. Re-check before relying on this recommendation.'
  }

  const staleDays = input.staleDays ?? DEFAULT_STALE_DAYS
  const ageMs = Math.max(0, now - lastOutcome)
  if (ageMs > staleDays * DAY_MS) {
    const days = Math.floor(ageMs / DAY_MS)
    return `The last recorded outcome is ${days} days old. Refresh before relying on this recommendation.`
  }
  return null
}

const FRESHNESS_LABELS: Record<Freshness, string> = {
  FRESH: 'Fresh',
  RECENT: 'Recent',
  AGING: 'Aging',
  STALE: 'Stale',
  UNKNOWN: 'Unknown',
}

export function formatFreshnessLabel(freshness: Freshness | null | undefined): string {
  return FRESHNESS_LABELS[freshness ?? 'UNKNOWN']
}
