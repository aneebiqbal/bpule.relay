/**
 * Durable in-flight limits for the long AI requests.
 *
 * A single-core VPS must reject excess concurrency fast instead of queueing on
 * one core. The counters live in PostgreSQL (`content_work_claims`,
 * migration 20261129110000) so every process shares them; each claim carries a
 * TTL so a crashed request expires instead of blocking its organisation forever.
 *
 * The per-persona research unique index remains the hard guard for duplicate
 * research. These limits add the missing org/global ceilings recommended by
 * docs/perf/STUDIO_V3_BENCH.md.
 */
import type { DbClient } from '@/lib/db/types'

export interface WorkLimit {
  scope: string
  key: string
  limit: number
  ttlSeconds: number
}

export interface WorkClaim {
  owner: string
  release: () => Promise<void>
}

export interface WorkLimits {
  researchGlobal: number
  briefPerPersona: number
  briefPerOrg: number
  imagePerOrg: number
}

/**
 * Single-core VPS ceilings. Research is network-bound and dominated by SEARCH;
 * briefs and images are AI calls that degrade quickly when overlapped.
 */
export const DEFAULT_WORK_LIMITS: WorkLimits = {
  researchGlobal: 2,
  briefPerPersona: 2,
  briefPerOrg: 3,
  imagePerOrg: 2,
}

/** A claim outlives its request only if the process dies; the TTL bounds that. */
export const WORK_LIMIT_TTL_SECONDS = {
  research: 20 * 60,
  brief: 5 * 60,
  image: 5 * 60,
} as const

function positiveInt(value: string | undefined, fallback: number): number {
  const raw = Number(value)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback
}

export function resolveWorkLimits(env: NodeJS.ProcessEnv = process.env): WorkLimits {
  return {
    researchGlobal: positiveInt(env.STUDIO_RESEARCH_MAX_GLOBAL, DEFAULT_WORK_LIMITS.researchGlobal),
    briefPerPersona: positiveInt(env.STUDIO_BRIEF_MAX_PER_PERSONA, DEFAULT_WORK_LIMITS.briefPerPersona),
    briefPerOrg: positiveInt(env.STUDIO_BRIEF_MAX_PER_ORG, DEFAULT_WORK_LIMITS.briefPerOrg),
    imagePerOrg: positiveInt(env.STUDIO_IMAGE_MAX_CONCURRENT, DEFAULT_WORK_LIMITS.imagePerOrg),
  }
}

export function researchWorkLimit(limits: WorkLimits): WorkLimit {
  return { scope: 'research', key: 'global', limit: limits.researchGlobal, ttlSeconds: WORK_LIMIT_TTL_SECONDS.research }
}

export function briefWorkLimits(limits: WorkLimits, organizationId: string, personaId: string): WorkLimit[] {
  return [
    { scope: 'brief', key: `org:${organizationId}`, limit: limits.briefPerOrg, ttlSeconds: WORK_LIMIT_TTL_SECONDS.brief },
    { scope: 'brief', key: `persona:${personaId}`, limit: limits.briefPerPersona, ttlSeconds: WORK_LIMIT_TTL_SECONDS.brief },
  ]
}

export function imageWorkLimit(limits: WorkLimits, organizationId: string): WorkLimit {
  return { scope: 'image', key: `org:${organizationId}`, limit: limits.imagePerOrg, ttlSeconds: WORK_LIMIT_TTL_SECONDS.image }
}

type RawFn = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => PromiseLike<{ data: T; error: { message: string } | null }>

function rawOf(client: DbClient | null | undefined): RawFn | null {
  const fn = client?.raw as unknown as RawFn | undefined
  return fn ? (fn as RawFn).bind(client) : null
}

/**
 * Claim every limit, or none. Returns null when any ceiling is reached; the
 * caller then rejects the request with 429 instead of queueing it.
 */
export async function claimWork(client: DbClient | null | undefined, limits: WorkLimit[], owner: string): Promise<WorkClaim | null> {
  const raw = rawOf(client)
  // The Supabase rollback path has no raw SQL, so it cannot enforce a
  // cross-process cap. The per-persona guards still apply there.
  if (!raw) return { owner, release: async () => {} }

  const claimed: WorkLimit[] = []
  for (const limit of limits) {
    let ok = false
    try {
      const result = await raw<{ ok: boolean }>(
        'select content_work_claim(?::text, ?::text, ?::text, ?::int, ?::int) as ok',
        [limit.scope, limit.key, owner, limit.limit, limit.ttlSeconds],
      )
      if (result.error) {
        // A limit that cannot be evaluated must not stop real work; the
        // per-persona research index is still the hard guard for research.
        console.warn('[work-limit] claim failed, allowing request:', result.error.message)
        return { owner, release: async () => {} }
      }
      ok = Boolean((result.data as unknown as Array<{ ok: boolean }> | null)?.[0]?.ok)
    } catch (error) {
      // A limit that cannot be evaluated must not stop real work; the
      // per-persona research index is still the hard guard for research.
      console.warn('[work-limit] claim failed, allowing request:', error instanceof Error ? error.message : error)
      return { owner, release: async () => {} }
    }
    if (!ok) {
      await releaseAll(client, claimed, owner)
      return null
    }
    claimed.push(limit)
  }
  return { owner, release: () => releaseAll(client, claimed, owner) }
}

async function releaseAll(client: DbClient | null | undefined, limits: WorkLimit[], owner: string): Promise<void> {
  const raw = rawOf(client)
  if (!raw) return
  for (const limit of limits) {
    try {
      await raw('select content_work_release(?::text, ?::text, ?::text)', [limit.scope, limit.key, owner])
    } catch (error) {
      console.warn('[work-limit] release failed:', error instanceof Error ? error.message : error)
    }
  }
}
