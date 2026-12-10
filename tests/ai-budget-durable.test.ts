/**
 * V13.3 durable AI budget enforcement.
 *
 * Two layers:
 *   - a no-DB contract test for the TypeScript → RPC seam (fail-closed,arg
 *     mapping, non-UUID fallback);
 *   - a real-PostgreSQL suite proving the two properties the in-memory budget
 *     could not: concurrent instances cannot both spend the same headroom, and
 *     a hold survives a restart and expires for recovery.
 *
 * The DB suite is opt-in and read-only about the rest of the database: it
 * connects to RELAY_SCHEMA_CONTRACT_DATABASE_URL ?? SERVICE_DATABASE_URL ??
 * DATABASE_URL, skips when none is set / production-like / unreachable / the
 * migration has not been applied, and uses a throwaway organization that is
 * deleted (cascading into the budget tables) after every test.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import pg from 'pg'
import { randomUUID } from 'node:crypto'
import type { DbClient, DbResult } from '@/lib/db/types'
import { postgresServiceDbClient, postgresDbClient } from '@/lib/db/postgres'
import * as budget from '@/lib/ai/budget'

const PRODUCTION_LIKE = /aivencloud|relay_prod/i
const RAW_URL =
  process.env.RELAY_SCHEMA_CONTRACT_DATABASE_URL ??
  process.env.SERVICE_DATABASE_URL ??
  process.env.DATABASE_URL
// The non-service application role, used to exercise the tenant guard the way
// the runtime does. Falls back to the service URL only for the connection; the
// guard still sees relay_service there, so the test is skipped without this.
const APP_URL = process.env.DATABASE_URL && !PRODUCTION_LIKE.test(process.env.DATABASE_URL)
  ? process.env.DATABASE_URL
  : null
const RESERVE_SIG =
  'public.relay_ai_budget_reserve(uuid,bigint,bigint,bigint,bigint,boolean,text,text,integer)'

interface DbProbe {
  pool: pg.Pool | null
  available: boolean
  reason: string
}

async function probeDatabase(): Promise<DbProbe> {
  if (!RAW_URL) return { pool: null, available: false, reason: 'no database URL' }
  if (PRODUCTION_LIKE.test(RAW_URL)) return { pool: null, available: false, reason: 'production-like URL' }
  const pool = new pg.Pool({ connectionString: RAW_URL, max: 2, connectionTimeoutMillis: 3_000 })
  try {
    await pool.query('select 1')
    const fn = await pool.query('select to_regprocedure($1) as f', [RESERVE_SIG])
    if (!fn.rows[0]?.f) {
      await pool.end()
      return { pool: null, available: false, reason: 'migration 20261218010000 not applied' }
    }
    return { pool, available: true, reason: 'ready' }
  } catch {
    await pool.end().catch(() => {})
    return { pool: null, available: false, reason: 'unreachable' }
  }
}

const probe = await probeDatabase()

afterAll(async () => {
  if (probe.pool) await probe.pool.end()
})

// ── TypeScript → RPC contract (no database) ──────────────────────────────────

function fakeClient(
  handler: (name: string, args: Record<string, unknown>) => Promise<DbResult<Record<string, unknown>>>,
): DbClient {
  return { provider: 'postgres', rpc: handler } as unknown as DbClient
}

const ORG = '22222222-2222-4222-8222-222222222222'

describe('durable budget seam (no database)', () => {
  beforeEach(() => {
    process.env.AI_DAILY_BUDGET = '10'
    process.env.AI_MONTHLY_BUDGET = '100'
    process.env.AI_GPT_DAILY_BUDGET = '2'
    budget.resetBudgetState()
  })

  it('reserves through the RPC with micro-USD caps and marks the hold durable', async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = []
    const client = fakeClient(async (name, args) => {
      calls.push({ name, args })
      return { data: { ok: true, reservation_id: randomUUID(), duplicate: false }, error: null }
    })

    const res = await budget.reserveBudget({
      estimatedCostUsd: 1.2345,
      organizationId: ORG,
      feature: 'extract',
      client,
      isGpt: true,
      idempotencyKey: 'req-1',
    })

    expect(res?.durable).toBe(true)
    expect(res?.organizationId).toBe(ORG)
    expect(calls).toHaveLength(1)
    expect(calls[0].name).toBe('relay_ai_budget_reserve')
    expect(calls[0].args).toMatchObject({
      p_org: ORG,
      p_estimated_micro_usd: 1_234_500,
      p_daily_micro_usd: 10_000_000,
      p_monthly_micro_usd: 100_000_000,
      p_gpt_daily_micro_usd: 2_000_000,
      p_is_gpt: true,
      p_feature: 'extract',
      p_idempotency_key: 'req-1',
    })
    await budget.releaseReservation(res!)
  })

  it('fails closed in production when no durable org/client is resolvable', async () => {
    const prevNode = process.env.NODE_ENV
    const prevAllow = process.env.RELAY_AI_ALLOW_MEMORY_BUDGET
    process.env.NODE_ENV = 'production'
    delete process.env.RELAY_AI_ALLOW_MEMORY_BUDGET
    try {
      expect(await budget.reserveBudget({ estimatedCostUsd: 0.01, organizationId: ORG, feature: 'cron' })).toBeNull()
      process.env.RELAY_AI_ALLOW_MEMORY_BUDGET = '1'
      const res = await budget.reserveBudget({ estimatedCostUsd: 0.01, organizationId: ORG, feature: 'cron' })
      expect(res).not.toBeNull()
      await budget.releaseReservation(res!)
    } finally {
      process.env.NODE_ENV = prevNode
      if (prevAllow === undefined) delete process.env.RELAY_AI_ALLOW_MEMORY_BUDGET
      else process.env.RELAY_AI_ALLOW_MEMORY_BUDGET = prevAllow
    }
  })

  it('accepts the SQL-adapter row shape (array-wrapped jsonb)', async () => {
    const client = fakeClient(async () => ({
      data: [{ relay_ai_budget_reserve: { ok: true, reservation_id: randomUUID(), held_micro_usd: 1_000_000 } }],
      error: null,
    }))
    const res = await budget.reserveBudget({ estimatedCostUsd: 1, organizationId: ORG, client })
    expect(res?.durable).toBe(true)
    await budget.releaseReservation(res!)
  })

  it('reads ledger status from the array-wrapped row shape', async () => {
    const client = fakeClient(async () => ({
      data: [{ relay_ai_budget_status: { ok: true, spent_micro_usd: 2_000_000, held_micro_usd: 0, calls: 1 } }],
      error: null,
    }))
    const status = await budget.getLedgerBudgetStatus(client, ORG)
    expect(status?.spentMicroUsd).toBe(2_000_000)
    expect(status?.calls).toBe(1)
  })

  it('fails closed when the ledger is unreachable', async () => {
    const client = fakeClient(async () => ({ data: null, error: { message: 'connection refused' } }))
    const res = await budget.reserveBudget({ estimatedCostUsd: 1, organizationId: ORG, client })
    expect(res).toBeNull()
  })

  it('fails closed when the ledger refuses the hold', async () => {
    const client = fakeClient(async () => ({
      data: { ok: false, reason: 'daily budget exceeded' },
      error: null,
    }))
    const res = await budget.reserveBudget({ estimatedCostUsd: 1, organizationId: ORG, client })
    expect(res).toBeNull()
  })

  it('uses the per-process guard when the scope is not a UUID organization', async () => {
    let rpcCalled = false
    const client = fakeClient(async () => {
      rpcCalled = true
      return { data: { ok: true, reservation_id: randomUUID() }, error: null }
    })
    const res = await budget.reserveBudget({ estimatedCostUsd: 1, organizationId: 'org-test', client })
    expect(rpcCalled).toBe(false)
    expect(res?.durable).toBeFalsy()
    expect(budget.getBudgetStatus('org-test').heldUsd).toBe(1)
    await budget.releaseReservation(res!)
  })

  it('settle forwards the real cost and status; the first settle wins at the RPC', async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = []
    const client = fakeClient(async (name, args) => {
      calls.push({ name, args })
      if (name === 'relay_ai_budget_reserve') {
        return { data: { ok: true, reservation_id: randomUUID() }, error: null }
      }
      return { data: { ok: true, duplicate: false, status: args.p_status }, error: null }
    })
    const res = await budget.reserveBudget({ estimatedCostUsd: 5, organizationId: ORG, client })
    await budget.settleReservation(res!, { costUsd: 2, status: 'partial', error: 'socket hang up' })
    const settle = calls.find((c) => c.name === 'relay_ai_budget_settle')
    expect(settle?.args).toMatchObject({
      p_actual_micro_usd: 2_000_000,
      p_status: 'partial',
      p_error: 'socket hang up',
    })
  })

  it('getLedgerBudgetStatus returns null instead of a false zero when unreadable', async () => {
    const client = fakeClient(async () => ({ data: null, error: { message: 'down' } }))
    expect(await budget.getLedgerBudgetStatus(client, ORG)).toBeNull()
  })
})

// ── Real PostgreSQL ──────────────────────────────────────────────────────────

describe.skipIf(!probe.available)(`durable AI budget ledger (PostgreSQL: ${probe.reason})`, () => {
  let pool: pg.Pool
  let org: string

  beforeAll(() => {
    pool = probe.pool!
  })

  beforeEach(async () => {
    process.env.AI_DAILY_BUDGET = '10'
    process.env.AI_MONTHLY_BUDGET = '100'
    process.env.AI_GPT_DAILY_BUDGET = '2'
    budget.resetBudgetState()
    const { rows } = await pool.query(
      'insert into organizations (name) values ($1) returning id',
      [`ai-budget-${randomUUID()}`],
    )
    org = rows[0].id
  })

  afterEach(async () => {
    // Cascades into relay_ai_budget_day / _reservation / _adjustment.
    await pool.query('delete from organizations where id = $1', [org])
    budget.resetBudgetState()
  })

  it('two instances cannot both spend the same remaining headroom', async () => {
    const instanceA = postgresServiceDbClient(pool)
    const instanceB = postgresServiceDbClient(pool)

    // $10 daily cap, two $6 holds racing the same org/day row.
    const [a, b] = await Promise.all([
      budget.reserveBudget({ estimatedCostUsd: 6, organizationId: org, client: instanceA, feature: 'concurrency' }),
      budget.reserveBudget({ estimatedCostUsd: 6, organizationId: org, client: instanceB, feature: 'concurrency' }),
    ])

    expect([a, b].filter(Boolean)).toHaveLength(1)

    const status = await budget.getLedgerBudgetStatus(instanceA, org)
    expect(status?.heldMicroUsd).toBe(6_000_000)
    expect(status?.availableMicroUsd).toBe(4_000_000)

    for (const r of [a, b]) if (r) await budget.releaseReservation(r)
  })

  it('binds a non-service caller to their own organization', async () => {
    if (!APP_URL) return
    const appPool = new pg.Pool({ connectionString: APP_URL, max: 1 })
    const authUserId = randomUUID()
    try {
      await pool.query(
        `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
         values ($1, $2, $3, false, now(), now())`,
        [authUserId, 'Budget Guard Test', `budget-guard-${authUserId}@example.invalid`],
      )
      await pool.query(
        "insert into reps (auth_user_id, organization_id, name, role) values ($1, $2, $3, $4)",
        [authUserId, org, 'Budget Guard Test', 'rep'],
      )
      const userClient = postgresDbClient(authUserId, appPool)

      const own = await budget.reserveBudget({ estimatedCostUsd: 1, organizationId: org, client: userClient, feature: 'guard' })
      expect(own).not.toBeNull()

      // A different organization is refused, not silently charged.
      const { rows } = await pool.query(
        "insert into organizations (name) values ($1) returning id",
        [`ai-budget-other-${randomUUID()}`],
      )
      const otherOrg = rows[0].id
      try {
        const foreign = await budget.reserveBudget({ estimatedCostUsd: 1, organizationId: otherOrg, client: userClient, feature: 'guard' })
        expect(foreign).toBeNull()
        expect(await budget.getLedgerBudgetStatus(userClient, otherOrg)).toBeNull()
      } finally {
        await pool.query('delete from organizations where id = $1', [otherOrg])
      }

      await budget.releaseReservation(own!)
    } finally {
      await pool.query('delete from neon_auth."user" where id = $1', [authUserId]).catch(() => {})
      await appPool.end()
    }
  })

  it('a hold survives a restart and expires back into headroom', async () => {
    const first = postgresServiceDbClient(pool)
    const held = await budget.reserveBudget({
      estimatedCostUsd: 8,
      organizationId: org,
      client: first,
      feature: 'restart',
      ttlSeconds: 1,
    })
    expect(held).not.toBeNull()

    // A brand-new instance (new client, no shared process memory) still sees
    // the hold and is refused.
    const second = postgresServiceDbClient(pool)
    const blocked = await budget.reserveBudget({ estimatedCostUsd: 8, organizationId: org, client: second, feature: 'restart' })
    expect(blocked).toBeNull()

    // The crashed process never settles. Let the TTL lapse, then recover: the
    // funds return to headroom without any direct table access.
    await new Promise((resolve) => setTimeout(resolve, 1_200))
    const recovered = await pool.query('select public.relay_ai_budget_recover($1::uuid) as n', [org])
    expect(Number(recovered.rows[0].n)).toBe(1)

    const after = await budget.reserveBudget({ estimatedCostUsd: 8, organizationId: org, client: second, feature: 'restart' })
    expect(after).not.toBeNull()

    await budget.releaseReservation(held!)
    await budget.releaseReservation(after!)
  })

  it('settle records actual vs estimated and is idempotent', async () => {
    const client = postgresServiceDbClient(pool)
    const held = await budget.reserveBudget({ estimatedCostUsd: 5, organizationId: org, client, feature: 'settle' })
    expect(held).not.toBeNull()

    await budget.settleReservation(held!, { costUsd: 2, status: 'settled' })
    // A client retry with a different amount must not charge twice.
    await budget.settleReservation(held!, { costUsd: 9, status: 'settled' })

    const status = await budget.getLedgerBudgetStatus(client, org)
    expect(status?.spentMicroUsd).toBe(2_000_000)
    expect(status?.heldMicroUsd).toBe(0)
    expect(status?.availableMicroUsd).toBe(8_000_000)
    expect(status?.calls).toBe(1)
  })

  it('accounts partial and failed attempts as real calls', async () => {
    const client = postgresServiceDbClient(pool)
    const partial = await budget.reserveBudget({ estimatedCostUsd: 3, organizationId: org, client, feature: 'partial' })
    await budget.settleReservation(partial!, { costUsd: 1, status: 'partial', error: 'stream died' })
    const failed = await budget.reserveBudget({ estimatedCostUsd: 3, organizationId: org, client, feature: 'failed' })
    await budget.settleReservation(failed!, { costUsd: 0, status: 'failed', error: 'boom' })

    const status = await budget.getLedgerBudgetStatus(client, org)
    expect(status?.spentMicroUsd).toBe(1_000_000)
    expect(status?.calls).toBe(2)
  })

  it('enforces the monthly cap across days, not just the daily cap', async () => {
    const client = postgresServiceDbClient(pool)
    // The ledger keys on the UTC date; the test database session may run in
    // another timezone where current_date is already the next day.
    const monthStart = await pool.query(
      "select date_trunc('month', (now() at time zone 'UTC')::date)::date as d",
    )
    const day = monthStart.rows[0].d

    // $9 already spent earlier in the month; daily is high so only the monthly
    // cap can reject the $5 hold. Seeding goes through the exposed adjustment
    // RPC because the tables are private to the functions.
    const seeded = await pool.query(
      "select public.relay_ai_budget_adjust($1::uuid, $2::date, 9000000::bigint, 'seed monthly spend', null::uuid) as out",
      [org, day],
    )
    expect(seeded.rows[0].out.ok).toBe(true)
    process.env.AI_DAILY_BUDGET = '1000'
    process.env.AI_MONTHLY_BUDGET = '10'

    const res = await budget.reserveBudget({ estimatedCostUsd: 5, organizationId: org, client, feature: 'monthly' })
    expect(res).toBeNull()

    const status = await budget.getLedgerBudgetStatus(client, org)
    // Daily headroom is $1000; only the $10 monthly cap leaves $1 free.
    expect(status?.availableMicroUsd).toBe(1_000_000)
  })

  it('records an auditable admin adjustment and rejects a blank reason', async () => {
    const client = postgresServiceDbClient(pool)
    const held = await budget.reserveBudget({ estimatedCostUsd: 2, organizationId: org, client, feature: 'adjust' })
    await budget.settleReservation(held!, { costUsd: 2 })

    const adjusted = await pool.query(
      "select public.relay_ai_budget_adjust($1::uuid, (now() at time zone 'UTC')::date, $2::bigint, $3::text, null::uuid) as out",
      [org, -1_000_000, 'correction for duplicate trace'],
    )
    expect(adjusted.rows[0].out).toMatchObject({ ok: true, delta_micro_usd: -1_000_000, spent_micro_usd: 1_000_000 })

    // The adjustment and its audit row are written in the same transaction; a
    // false here means the audit insert rolled back with it.
    const status = await budget.getLedgerBudgetStatus(client, org)
    expect(status?.spentMicroUsd).toBe(1_000_000)

    const blank = await pool.query(
      "select public.relay_ai_budget_adjust($1::uuid, (now() at time zone 'UTC')::date, $2::bigint, '   ', null::uuid) as out",
      [org, 1_000_000],
    )
    expect(blank.rows[0].out.ok).toBe(false)
  })
})
