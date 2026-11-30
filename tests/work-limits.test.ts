/**
 * Unit coverage for the durable AI-work concurrency limits.
 *
 * The PostgreSQL function is covered live; these tests pin the contract the
 * routes depend on: a denied claim releases the slots already taken, a
 * successful claim releases exactly what it took, and a provider without raw
 * SQL degrades to no limit rather than failing every request.
 */
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import {
  claimWork,
  DEFAULT_WORK_LIMITS,
  researchWorkLimit,
  resolveWorkLimits,
} from '@/lib/content/work-limits'

interface Queued {
  ok?: boolean
  error?: string
}

function fakeClient(results: Queued[]): { client: DbClient; calls: Array<{ sql: string; params: unknown[] }> } {
  const queue = [...results]
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const client = {
    provider: 'postgres' as const,
    raw: (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      const next = queue.shift() ?? { ok: true }
      if (next.error) return Promise.resolve({ data: null, error: { message: next.error } })
      return Promise.resolve({ data: [{ ok: Boolean(next.ok) }], error: null })
    },
  } as unknown as DbClient
  return { client, calls }
}

describe('resolveWorkLimits', () => {
  it('falls back to the single-core defaults', () => {
    expect(resolveWorkLimits({})).toEqual(DEFAULT_WORK_LIMITS)
  })

  it('reads each ceiling from the environment', () => {
    expect(
      resolveWorkLimits({
        STUDIO_RESEARCH_MAX_GLOBAL: '3',
        STUDIO_BRIEF_MAX_PER_PERSONA: '1',
        STUDIO_BRIEF_MAX_PER_ORG: '4',
        STUDIO_IMAGE_MAX_CONCURRENT: '2',
      }),
    ).toEqual({ researchGlobal: 3, briefPerPersona: 1, briefPerOrg: 4, imagePerOrg: 2 })
  })

  it('ignores non-positive values instead of creating a zero-slot limit', () => {
    expect(resolveWorkLimits({ STUDIO_RESEARCH_MAX_GLOBAL: '0' }).researchGlobal).toBe(
      DEFAULT_WORK_LIMITS.researchGlobal,
    )
  })
})

describe('claimWork', () => {
  it('claims a limit and releases it on demand', async () => {
    const { client, calls } = fakeClient([{ ok: true }])
    const claim = await claimWork(client, [researchWorkLimit(DEFAULT_WORK_LIMITS)], 'owner-1')
    expect(claim).not.toBeNull()
    expect(calls).toHaveLength(1)

    await claim!.release()
    expect(calls).toHaveLength(2)
    expect(calls[1].sql).toContain('content_work_release')
    expect(calls[1].params).toEqual(['research', 'global', 'owner-1'])
  })

  it('releases already-claimed slots when a later limit is reached', async () => {
    const { client, calls } = fakeClient([{ ok: true }, { ok: false }])
    const limits = [
      { scope: 'brief', key: 'org:a', limit: 3, ttlSeconds: 60 },
      { scope: 'brief', key: 'persona:b', limit: 2, ttlSeconds: 60 },
    ]
    const claim = await claimWork(client, limits, 'owner-2')
    expect(claim).toBeNull()
    expect(calls).toHaveLength(3) // claim, claim (denied), release of the first
    expect(calls[2].sql).toContain('content_work_release')
    expect(calls[2].params).toEqual(['brief', 'org:a', 'owner-2'])
  })

  it('fails open when raw SQL is unavailable', async () => {
    const client = { provider: 'supabase' as const } as DbClient
    const claim = await claimWork(client, [researchWorkLimit(DEFAULT_WORK_LIMITS)], 'owner-3')
    expect(claim).not.toBeNull()
    await expect(claim!.release()).resolves.toBeUndefined()
  })

  it('fails open when the claim function errors', async () => {
    const { client, calls } = fakeClient([{ error: 'relation does not exist' }])
    const claim = await claimWork(client, [researchWorkLimit(DEFAULT_WORK_LIMITS)], 'owner-4')
    expect(claim).not.toBeNull()
    expect(calls).toHaveLength(1)
  })
})
