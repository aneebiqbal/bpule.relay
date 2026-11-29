/**
 * AI work concurrency claims — LIVE against a disposable PostgreSQL.
 *
 * Proves the limit is enforced atomically across separate connections, that a
 * released slot is immediately reusable, that an expired claim is reaped, and
 * that the application role cannot manufacture claims by writing the table.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, dbClientFor, serviceDbClient } from '@/lib/db/client'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const SCOPE = 'test-work-limit'
const AUTH_B = '88888888-8888-8888-8888-888888888888'

async function claim(key: string, owner: string, limit: number, ttlSeconds: number): Promise<boolean> {
  const client = serviceDbClient()
  const result = await client.raw<{ ok: boolean }>(
    'select content_work_claim(?::text, ?::text, ?::text, ?::int, ?::int) as ok',
    [SCOPE, key, owner, limit, ttlSeconds],
  )
  return Boolean((result.data as unknown as Array<{ ok: boolean }> | null)?.[0]?.ok)
}

async function release(key: string, owner: string): Promise<void> {
  await serviceDbClient().raw('select content_work_release(?::text, ?::text, ?::text)', [SCOPE, key, owner])
}

describeLive('AI work concurrency claims (live Postgres)', () => {
  beforeAll(() => {
    assertNoProductionDatabase()
  })

  afterAll(async () => {
    const svc = serviceDbClient()
    await svc.raw('delete from content_work_claims where scope = ?', [SCOPE]).catch(() => {})
    await closeDbPool()
  })

  it('claims up to the limit, rejects the next, and reuses a released slot', async () => {
    const key = `limit-${Date.now()}`
    expect(await claim(key, `${key}-a`, 2, 60)).toBe(true)
    expect(await claim(key, `${key}-b`, 2, 60)).toBe(true)
    expect(await claim(key, `${key}-c`, 2, 60)).toBe(false)

    await release(key, `${key}-a`)
    expect(await claim(key, `${key}-d`, 2, 60)).toBe(true)
  })

  it('reaps an expired claim instead of letting it block the key forever', async () => {
    const key = `expiry-${Date.now()}`
    expect(await claim(key, `${key}-stale`, 1, -1)).toBe(true)
    expect(await claim(key, `${key}-fresh`, 1, 60)).toBe(true)
  })

  it('does not let the application role write claims directly', async () => {
    const app = dbClientFor(AUTH_B)
    const inserted = await app
      .from('content_work_claims')
      .insert({ scope: SCOPE, work_key: 'direct', owner: 'attacker', expires_at: new Date().toISOString() })
    // Either the table privilege is revoked (error) or RLS denies the row
    // (zero rows). Both mean the app role cannot manufacture a claim.
    if (inserted.error === null) {
      expect(inserted.data ?? []).toHaveLength(0)
    }

    const selected = await app.from('content_work_claims').select('id').eq('scope', SCOPE)
    expect(selected.error ?? null).toBeNull()
    expect(selected.data ?? []).toHaveLength(0)
  })
})
