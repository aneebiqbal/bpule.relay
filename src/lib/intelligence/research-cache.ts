/**
 * Research-run cache key and reuse advisory.
 *
 * Pure hashing plus one DB read over `content_research_runs`. The schema is the
 * one `src/lib/content/research/db-store.ts` already writes; no AI call is made
 * here and no production write happens. Tenant isolation comes from the
 * `organization_id` filter on every read.
 */
import { createHash } from 'node:crypto'
import type { DbClient } from '@/lib/db/types'

/** A successful run younger than this is reusable; mirrors the research freshness window. */
export const DEFAULT_RESEARCH_CACHE_TTL_HOURS = 24
export const RESEARCH_RUN_LIMIT = 100

const HOUR_MS = 3_600_000

/**
 * Stable stringify: object keys sorted, array order preserved, primitives JSON.
 * Key order must not change a hash, but array order must.
 */
function stableStringify(value: unknown): string {
  if (value === null) return 'null'
  const type = typeof value
  if (type === 'undefined' || type === 'function' || type === 'symbol') return 'null'
  if (type === 'bigint') return JSON.stringify((value as bigint).toString())
  if (type === 'number') return Number.isFinite(value as number) ? JSON.stringify(value) : 'null'
  if (type === 'string' || type === 'boolean') return JSON.stringify(value)
  if (value instanceof Date) return JSON.stringify(value.toISOString())
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (type === 'object') {
    const record = value as Record<string, unknown>
    const keys = Object.keys(record).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`
  }
  return 'null'
}

/** Deterministic sha256 of any JSON-shaped input. */
export function contentHash(input: unknown): string {
  return createHash('sha256').update(stableStringify(input)).digest('hex')
}

export interface ResearchCacheKeyInput {
  personaId: string
  profession: string
  query: string
}

/**
 * The key a caller hashes to ask for a cached run. `startResearchRun` stores a
 * lowercased, whitespace-collapsed query and profession, so the same
 * normalization is applied here; otherwise a cosmetic difference would miss a
 * run that the executor would itself have reused.
 */
export function researchCacheKey(input: ResearchCacheKeyInput): string {
  return contentHash({
    personaId: input.personaId,
    profession: input.profession.trim().toLowerCase(),
    query: input.query.toLowerCase().replace(/\s+/g, ' ').trim(),
  })
}

export interface UsableResearchRun {
  id: string
  personaId: string
  profession: string
  query: string
  createdAt: string
  completedAt: string | null
  findingsCount: number
  sourcesCount: number
}

function toUsableRun(row: Record<string, unknown>): UsableResearchRun {
  return {
    id: row.id as string,
    personaId: row.persona_id as string,
    profession: row.profession as string,
    query: row.query as string,
    createdAt: row.created_at as string,
    completedAt: (row.completed_at as string | null) ?? null,
    findingsCount: Array.isArray(row.findings) ? row.findings.length : 0,
    sourcesCount: Array.isArray(row.sources) ? row.sources.length : 0,
  }
}

/**
 * Newest successful run for this organization within the TTL whose stored input
 * hashes to `hash`. Returns null when nothing usable exists; the caller then
 * runs a fresh search. Errors propagate — a failed lookup must not silently
 * fabricate a cache hit.
 */
export async function findUsableResearchRun(
  client: DbClient,
  orgId: string,
  hash: string,
  options: { ttlHours?: number; now?: number; limit?: number } = {},
): Promise<UsableResearchRun | null> {
  const ttlHours = options.ttlHours ?? DEFAULT_RESEARCH_CACHE_TTL_HOURS
  const now = options.now ?? Date.now()
  const cutoff = new Date(now - ttlHours * HOUR_MS).toISOString()

  const { data, error } = await client
    .from('content_research_runs')
    .select('id, persona_id, profession, query, created_at, completed_at, findings, sources')
    .eq('organization_id', orgId)
    .eq('status', 'succeeded')
    .gte('created_at', cutoff)
    .order('created_at', { ascending: false })
    .limit(options.limit ?? RESEARCH_RUN_LIMIT)
  if (error) throw error

  const rows = (data ?? []) as Array<Record<string, unknown>>
  // The query asks for newest first, but the selection is made here so the
  // result does not depend on the provider preserving that order.
  const newestFirst = [...rows].sort((a, b) => {
    const aMs = Date.parse(a.created_at as string)
    const bMs = Date.parse(b.created_at as string)
    return (Number.isFinite(bMs) ? bMs : 0) - (Number.isFinite(aMs) ? aMs : 0)
  })
  const match = newestFirst.find((row) => {
    const key = researchCacheKey({
      personaId: row.persona_id as string,
      profession: row.profession as string,
      query: row.query as string,
    })
    return key === hash
  })
  return match ? toUsableRun(match) : null
}

function normalizeResearchKey(key: string): string {
  return key.trim().toLowerCase()
}

/** Duplicate prevention: true when `key` already exists, ignoring case/whitespace. */
export function isDuplicateResearchKey(
  existingKeys: ReadonlyArray<string | null | undefined>,
  key: string,
): boolean {
  const target = normalizeResearchKey(key)
  if (!target) return false
  return existingKeys.some((existing) => existing != null && normalizeResearchKey(existing) === target)
}

export interface CacheAdvisory {
  reused: boolean
  reason: string
}

/** Explain the reuse decision for a UI or log line. Deterministic, no I/O. */
export function cacheAdvisory(
  run: UsableResearchRun | null,
  options: { ttlHours?: number; now?: number } = {},
): CacheAdvisory {
  const ttlHours = options.ttlHours ?? DEFAULT_RESEARCH_CACHE_TTL_HOURS
  const now = options.now ?? Date.now()

  if (!run) {
    return {
      reused: false,
      reason: `No successful research run within the last ${ttlHours}h; run a fresh search.`,
    }
  }

  const createdAt = Date.parse(run.createdAt)
  const ageHours = Number.isFinite(createdAt) ? Math.max(0, (now - createdAt) / HOUR_MS) : Number.POSITIVE_INFINITY
  if (!Number.isFinite(ageHours) || ageHours > ttlHours) {
    return {
      reused: false,
      reason: `Cached research is outside the ${ttlHours}h freshness window; run a fresh search.`,
    }
  }
  return {
    reused: true,
    reason: `Reusing research from ${run.createdAt} (${Math.floor(ageHours)}h old, within the ${ttlHours}h window).`,
  }
}
