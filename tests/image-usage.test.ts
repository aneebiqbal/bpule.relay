/**
 * Durable image quota — unit contract + live Postgres concurrency proof.
 *
 * The unit half pins the SQL shape (one atomic statement, refund CTE, prompt
 * hash only). The live half runs real concurrent reservations against a
 * throwaway organization and asserts the daily limit cannot be oversold.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Pool } from 'pg'
import type { DbClient } from '@/lib/db/types'
import { closeDbPool, dbClientFor } from '@/lib/db/client'
import {
  SqlImageUsageStore,
  createImageUsageStore,
  imagePromptHash,
  resolveDailyImageLimit,
  todayUtc,
} from '@/lib/content/image-usage'
import { DEFAULT_WORK_LIMITS } from '@/lib/content/work-limits'

interface FakeResult {
  data: unknown[] | null
  error?: { message: string } | null
}

function fakeClient(handler: (sql: string, params: unknown[]) => FakeResult) {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const client = {
    provider: 'postgres' as const,
    raw: (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      return Promise.resolve(handler(sql, params))
    },
  }
  return { client: client as unknown as DbClient, calls }
}

describe('SqlImageUsageStore.reserve', () => {
  it('claims the slot and inserts the reservation in ONE atomic statement', async () => {
    const day = todayUtc()
    const { client, calls } = fakeClient((sql) => {
      if (sql.includes('content_work_claim')) return { data: [{ ok: true }] }
      return {
        data: [{ outcome: 'reserved', reservation_id: 'r1', created_at: `${day}T00:00:00Z`, used: 1, limit: 20, existing_id: null }],
      }
    })
    const store = new SqlImageUsageStore(client, 20)

    const outcome = await store.reserve({
      organizationId: 'org-1',
      authUserId: 'auth-1',
      promptHash: 'hash-1',
      idempotencyKey: 'key-1',
    })

    expect(outcome.outcome).toBe('reserved')
    expect(calls).toHaveLength(2)
    const { sql, params } = calls[0]
    expect(sql).toMatch(/on conflict/)
    expect(sql).toMatch(/content_image_daily_counters/)
    expect(sql).toMatch(/content_image_reservations/)
    expect(params).toEqual([
      'org-1', 'key-1', 'key-1', 'key-1', 'auth-1', 'hash-1',
      'org-1', day, 20,
      'org-1', 'auth-1', null, null, 'hash-1', 'key-1', day,
      20,
    ])
    // The reservation is the in-flight token: a concurrency claim is held for
    // exactly as long as the slot is.
    expect(calls[1].sql).toContain('content_work_claim')
    expect(calls[1].params).toEqual(['image', 'org:org-1', 'r1', DEFAULT_WORK_LIMITS.imagePerOrg, 300])
  })

  it('reports busy and refunds the slot when the concurrency ceiling is reached', async () => {
    const day = todayUtc()
    const { client, calls } = fakeClient((sql) => {
      if (sql.includes('content_work_claim')) return { data: [{ ok: false }] }
      if (sql.includes('content_work_release')) return { data: [{ used: 0 }] }
      return {
        data: [{ outcome: 'reserved', reservation_id: 'r-busy', created_at: `${day}T00:00:00Z`, used: 1, limit: 20, existing_id: null }],
      }
    })
    const outcome = await new SqlImageUsageStore(client, 20).reserve({
      organizationId: 'org-1',
      authUserId: 'auth-1',
      promptHash: 'hash-busy',
    })
    expect(outcome).toMatchObject({ outcome: 'busy', used: 1, limit: 20 })
    expect(calls).toHaveLength(3) // reserve, claim (denied), release (refund)
    expect(calls[2].sql).toMatch(/status = 'released'/)
    expect(calls[2].params).toEqual(['r-busy'])
  })

  it('maps exhausted and duplicate outcomes without inventing a reservation', async () => {
    const exhausted = fakeClient(() => ({ data: [{ outcome: 'exhausted', reservation_id: null, created_at: null, used: 20, limit: 20, existing_id: null }] }))
    await expect(
      new SqlImageUsageStore(exhausted.client, 20).reserve({ organizationId: 'o', authUserId: 'a', promptHash: 'h' }),
    ).resolves.toMatchObject({ outcome: 'exhausted', used: 20, limit: 20 })

    const duplicate = fakeClient(() => ({ data: [{ outcome: 'duplicate', reservation_id: null, created_at: null, used: 1, limit: 20, existing_id: 'r0' }] }))
    await expect(
      new SqlImageUsageStore(duplicate.client, 20).reserve({ organizationId: 'o', authUserId: 'a', promptHash: 'h', idempotencyKey: 'k' }),
    ).resolves.toMatchObject({ outcome: 'duplicate', reservation: null })
  })

  it('surfaces a database error instead of silently over-reserving', async () => {
    const failing = fakeClient(() => ({ data: null, error: { message: 'unique violation' } }))
    await expect(
      new SqlImageUsageStore(failing.client, 20).reserve({ organizationId: 'o', authUserId: 'a', promptHash: 'h' }),
    ).rejects.toThrow(/unique violation/)
  })
})

describe('SqlImageUsageStore refund / ledger', () => {
  it('release refunds the counter in one CTE', async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ used: 0 }] }))
    await new SqlImageUsageStore(client, 20).release('r1')
    expect(calls).toHaveLength(1)
    expect(calls[0].sql).toMatch(/status = 'released'/)
    expect(calls[0].sql).toMatch(/greatest\(/)
    expect(calls[0].params).toEqual(['r1'])
  })

  it('commit keeps the slot charged', async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ id: 'r1' }] }))
    await new SqlImageUsageStore(client, 20).commit('r1')
    expect(calls[0].sql).toMatch(/status = 'committed'/)
    expect(calls[0].params).toEqual(['r1'])
  })

  it('records the prompt HASH, never the prompt text', async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ id: 'log1' }] }))
    const prompt = 'a prompt that must never be persisted'
    const hash = imagePromptHash(prompt)
    await new SqlImageUsageStore(client, 20).recordAttempt({
      organizationId: 'o',
      authUserId: 'a',
      provider: 'openai',
      model: 'gpt-image-1.5',
      status: 'succeeded',
      costUsd: 0.2,
      estimated: true,
      promptHash: hash,
    })
    expect(calls[0].sql).toMatch(/prompt_hash/)
    expect(calls[0].params).toContain(hash)
    expect(JSON.stringify(calls[0].params)).not.toContain(prompt)
  })

  it('getQuota reads the counter and defaults to zero', async () => {
    const empty = fakeClient(() => ({ data: [] }))
    await expect(new SqlImageUsageStore(empty.client, 20).getQuota('o')).resolves.toEqual({ used: 0, limit: 20 })
    const used = fakeClient(() => ({ data: [{ reserved_count: 7 }] }))
    await expect(new SqlImageUsageStore(used.client, 20).getQuota('o')).resolves.toEqual({ used: 7, limit: 20 })
  })

  it('refuses to run on a client with no SQL surface', async () => {
    const client = { provider: 'supabase' } as unknown as DbClient
    const store = createImageUsageStore(client, 20)
    await expect(store.getQuota('o')).rejects.toThrow(/SQL-capable/)
  })
})

describe('prompt hash + limits', () => {
  it('hashes deterministically and distinctly', () => {
    expect(imagePromptHash('same')).toBe(imagePromptHash('same'))
    expect(imagePromptHash('a')).not.toBe(imagePromptHash('b'))
    expect(imagePromptHash('a')).toMatch(/^[a-f0-9]{64}$/)
  })

  it('resolves the daily limit from the environment, with a sane default', () => {
    expect(resolveDailyImageLimit({} as NodeJS.ProcessEnv)).toBe(20)
    expect(resolveDailyImageLimit({ STUDIO_IMAGE_DAILY_LIMIT: '5' } as NodeJS.ProcessEnv)).toBe(5)
    expect(resolveDailyImageLimit({ STUDIO_IMAGE_DAILY_LIMIT: '0' } as NodeJS.ProcessEnv)).toBe(20)
    expect(resolveDailyImageLimit({ STUDIO_IMAGE_DAILY_LIMIT: 'nonsense' } as NodeJS.ProcessEnv)).toBe(20)
  })
})

// ── Live Postgres: real concurrency, real RLS ────────────────────────────────
const LIVE = process.env.RELAY_TEST_DATABASE === '1' && Boolean(process.env.DATABASE_URL)
const ORG = '99999999-9999-9999-9999-999999999999'
const AUTH = '88888888-8888-8888-8888-888888888888'
const LIMIT = 3

const describeLive = LIVE ? describe : describe.skip

describeLive('image quota (live Postgres)', () => {
  let owner: Pool | null = null

  beforeAll(async () => {
    // The fixture org/rep is created with the owner URL when present; the app
    // role (relay_app) cannot create organizations.
    if (process.env.RELAY_DDL_DATABASE_URL) {
      owner = new Pool({ connectionString: process.env.RELAY_DDL_DATABASE_URL, ssl: false, connectionTimeoutMillis: 5000 })
      await owner.query(
        "insert into organizations (id, name) values ($1, 'Image usage live fixture') on conflict (id) do nothing",
        [ORG],
      )
      await owner.query(
        "insert into reps (id, name, role, auth_user_id, organization_id) values ($1, 'Image usage live rep', 'admin', $2, $3) on conflict (id) do nothing",
        ['77777777-7777-7777-7777-777777777777', AUTH, ORG],
      )
    }
  })

  afterAll(async () => {
    await closeDbPool()
    if (owner) {
      await owner.query('delete from content_image_generation_logs where organization_id = $1', [ORG])
      await owner.query('delete from content_image_reservations where organization_id = $1', [ORG])
      await owner.query('delete from content_image_daily_counters where organization_id = $1', [ORG])
      await owner.query("delete from content_work_claims where scope = 'image'")
      await owner.end()
    }
  })

  it('never oversells the daily limit under concurrent reservations', async () => {
    // The daily quota is the constraint under test, so the concurrency ceiling
    // is raised out of the way.
    const store = new SqlImageUsageStore(dbClientFor(AUTH), LIMIT, {
      ...DEFAULT_WORK_LIMITS,
      imagePerOrg: LIMIT + 5,
    })
    const results = await Promise.all(
      Array.from({ length: LIMIT + 5 }, (_, i) =>
        store.reserve({ organizationId: ORG, authUserId: AUTH, promptHash: `concurrent-${i}` }),
      ),
    )
    const reserved = results.filter((r) => r.outcome === 'reserved')
    const exhausted = results.filter((r) => r.outcome === 'exhausted')
    expect(reserved).toHaveLength(LIMIT)
    expect(exhausted).toHaveLength(5)
    await expect(store.getQuota(ORG)).resolves.toEqual({ used: LIMIT, limit: LIMIT })

    // Refund the slots so the next test starts from a clean day.
    for (const result of reserved) {
      if (result.outcome === 'reserved') await store.release(result.reservation.id)
    }
    await expect(store.getQuota(ORG)).resolves.toEqual({ used: 0, limit: LIMIT })
  }, 30_000)

  it('enforces the concurrent in-flight ceiling and refunds a busy slot', async () => {
    const store = new SqlImageUsageStore(dbClientFor(AUTH), 50, {
      ...DEFAULT_WORK_LIMITS,
      imagePerOrg: 2,
    })
    const before = await store.getQuota(ORG)
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        store.reserve({ organizationId: ORG, authUserId: AUTH, promptHash: `busy-${Date.now()}-${i}` }),
      ),
    )
    const reserved = results.filter((r) => r.outcome === 'reserved')
    const busy = results.filter((r) => r.outcome === 'busy')
    expect(reserved).toHaveLength(2)
    expect(busy).toHaveLength(2)

    // A busy response must not have consumed the daily quota.
    for (const result of reserved) await store.release(result.reservation.id)
    await expect(store.getQuota(ORG)).resolves.toEqual({ used: before.used, limit: 50 })
  }, 30_000)

  it('rejects a reservation from an identity outside the organization', async () => {
    const outsider = new SqlImageUsageStore(dbClientFor('00000000-0000-0000-0000-000000000000'), LIMIT)
    await expect(
      outsider.reserve({ organizationId: ORG, authUserId: '00000000-0000-0000-0000-000000000000', promptHash: 'outsider' }),
    ).rejects.toThrow(/row-level security|reservation failed/i)
  }, 30_000)

  it('releases a failed attempt so the slot can be reused, and dedupes a retry', async () => {
    const store = new SqlImageUsageStore(dbClientFor(AUTH), LIMIT)
    const quota = await store.getQuota(ORG)
    if (quota.used >= LIMIT) throw new Error('fixture quota is full; run cleanup first')

    const first = await store.reserve({ organizationId: ORG, authUserId: AUTH, promptHash: 'retry-hash' })
    expect(first.outcome).toBe('reserved')
    await store.release(first.reservation.id)
    await expect(store.getQuota(ORG)).resolves.toEqual({ used: quota.used, limit: LIMIT })

    // Same idempotency key: the first holds the slot, the retry is a duplicate.
    const holder = await store.reserve({ organizationId: ORG, authUserId: AUTH, promptHash: 'idem-hash', idempotencyKey: 'idem-key' })
    expect(holder.outcome).toBe('reserved')
    const retry = await store.reserve({ organizationId: ORG, authUserId: AUTH, promptHash: 'idem-hash', idempotencyKey: 'idem-key' })
    expect(retry.outcome).toBe('duplicate')
    await store.commit(holder.reservation.id)

    // The ledger row stores the hash, not the prompt.
    await store.recordAttempt({
      organizationId: ORG,
      authUserId: AUTH,
      provider: 'openai',
      model: 'gpt-image-1.5',
      status: 'succeeded',
      costUsd: 0.2,
      estimated: true,
      promptHash: 'idem-hash',
    })
  }, 30_000)
})
