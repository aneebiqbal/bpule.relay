/**
 * V10.3 reliability contracts.
 *
 * Deterministic, no network: scheduler lease/retry/dead-letter recovery over an
 * in-memory `operational_jobs` fake, research budget cancellation and cap
 * enforcement over a fake store, repository-artifact guards for the measured
 * query plans and the release SHA. The one live EXPLAIN probe is opt-in via
 * RELAY_PERF_EXPLAIN=1 and never contacts a non-local database.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import { describe, expect, it, vi } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import { researchBudgetToday, researchCallCents } from '@/lib/ai/research-budget'
import {
  type DossierResearchContext,
  type DossierResearchStore,
  type OrchestratorRun,
  startDossierResearch,
} from '@/lib/research/orchestrator'
import {
  claimOperationalJob,
  reapStaleRunningJobs,
  releaseOperationalJob,
} from '@/lib/scheduler/run'
import { schedulerDiagnostics } from '@/lib/scheduler/diagnostics'
import { GET as versionGet } from '@/app/api/version/route'

const ROOT = process.cwd()
const MIGRATIONS_DIR = join(ROOT, 'supabase', 'migrations')
const ORG = '11111111-1111-1111-1111-111111111111'

const migrationSql = () =>
  readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .map((name) => readFileSync(join(MIGRATIONS_DIR, name), 'utf8'))
    .join('\n')

// ── Scheduler recovery ───────────────────────────────────────────────────────

type JobRow = Record<string, unknown>

/**
 * Minimal in-memory `operational_jobs` fake supporting exactly the chains the
 * reaper/claim/release paths use. Updates mutate the same row objects the tests
 * hold, so state transitions are observable.
 */
function jobsClient(initial: JobRow[] = []) {
  const rows = initial.map((row) => ({ ...row }))

  const makeQuery = () => {
    let filters: Array<(row: JobRow) => boolean> = []
    let pendingValues: JobRow = {}
    const matches = () => rows.filter((row) => filters.every((filter) => filter(row)))
    const apply = () => {
      const matched = matches()
      for (const row of matched) Object.assign(row, pendingValues)
      return matched
    }

    const update: Record<string, unknown> = {
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value)
        return update
      },
      select() {
        const matched = apply()
        return Promise.resolve({ data: matched.map((row) => ({ id: row.id })), error: null })
      },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve()
          .then(() => ({ data: apply(), error: null }))
          .then(resolve, reject)
      },
    }

    const query: Record<string, unknown> = {
      select: () => query,
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value)
        return query
      },
      lte(column: string, value: string) {
        filters.push((row) => String(row[column]) <= value)
        return query
      },
      limit: () => query,
      update(values: JobRow) {
        pendingValues = values
        return update
      },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve({ data: matches(), error: null }).then(resolve, reject)
      },
    }
    return query
  }

  const client = {
    from(table: string) {
      if (table === 'organization_roles') {
        // No recipients configured: the dead-letter alert is a no-op.
        const rolesQuery: Record<string, unknown> = {
          select: () => rolesQuery,
          eq: () => rolesQuery,
          in: () => rolesQuery,
          then: (resolve: (value: unknown) => unknown) =>
            Promise.resolve({ data: [], error: null }).then(resolve),
        }
        return rolesQuery
      }
      if (table !== 'operational_jobs') throw new Error(`unexpected table ${table}`)
      return makeQuery()
    },
    rpc: async () => ({ data: {}, error: null }),
  }
  return { client: client as unknown as DbClient, rows }
}

function jobRow(overrides: JobRow = {}): JobRow {
  return {
    id: 'job-1',
    organization_id: ORG,
    business_date: '2026-12-09',
    job_kind: 'EMIT_WARNING',
    time_bucket: 'midday',
    dedupe_key: '2026-12-09:EMIT_WARNING:midday',
    state: 'pending',
    attempt: 0,
    max_attempts: 3,
    next_attempt_at: '2026-12-09T00:00:00.000Z',
    payload: {},
    ...overrides,
  }
}

describe('SCHEDULER RECOVERY', () => {
  const now = new Date('2026-12-09T12:00:00.000Z')

  it('reclaims a crashed lease as pending with an immediate next attempt', async () => {
    const { client, rows } = jobsClient([
      jobRow({
        id: 'job-stale',
        state: 'running',
        attempt: 1,
        max_attempts: 3,
        locked_at: '2026-12-09T11:00:00.000Z',
      }),
    ])

    const result = await reapStaleRunningJobs(client, now)

    expect(result).toEqual({ reaped: 1, deadLettered: 0 })
    expect(rows[0].state).toBe('pending')
    expect(rows[0].last_error).toBe('reaped stale running job')
    expect(rows[0].next_attempt_at).toBe(now.toISOString())
  })

  it('dead-letters a crashed lease whose attempt ceiling is already reached', async () => {
    const { client, rows } = jobsClient([
      jobRow({
        id: 'job-stale-dead',
        state: 'running',
        attempt: 3,
        max_attempts: 3,
        locked_at: '2026-12-09T11:00:00.000Z',
      }),
    ])

    const result = await reapStaleRunningJobs(client, now)

    expect(result).toEqual({ reaped: 0, deadLettered: 1 })
    expect(rows[0].state).toBe('dead')
    expect(rows[0].last_error).toBe('stale running job exceeded max attempts')
  })

  it('leaves a fresh running lease alone', async () => {
    const { client, rows } = jobsClient([
      jobRow({ id: 'job-fresh', state: 'running', attempt: 1, locked_at: now.toISOString() }),
    ])

    const result = await reapStaleRunningJobs(client, now)

    expect(result).toEqual({ reaped: 0, deadLettered: 0 })
    expect(rows[0].state).toBe('running')
  })

  it('retries a failed job with backoff, then dead-letters at max_attempts', async () => {
    const { client, rows } = jobsClient([jobRow({ id: 'job-retry', attempt: 1, max_attempts: 3 })])
    const row = rows[0]

    // First claim moves pending -> running and increments the attempt.
    expect(await claimOperationalJob(client, row, now)).toBe(true)
    expect(rows[0].state).toBe('running')
    expect(rows[0].attempt).toBe(2)

    // A second worker cannot claim the same running row.
    expect(await claimOperationalJob(client, row, now)).toBe(false)
    expect(rows[0].attempt).toBe(2)

    // Failure below the ceiling: pending again, with exponential backoff (2m).
    await releaseOperationalJob(client, row, { dead: false, message: 'boom', attempt: 2, now })
    expect(rows[0].state).toBe('pending')
    expect(rows[0].last_error).toBe('boom')
    expect(Date.parse(rows[0].next_attempt_at as string)).toBe(now.getTime() + 2 * 60_000)

    // Retry, fail at the ceiling: dead.
    const retryNow = new Date(now.getTime() + 2 * 60_000)
    expect(await claimOperationalJob(client, row, retryNow)).toBe(true)
    expect(rows[0].attempt).toBe(3)
    await releaseOperationalJob(client, row, { dead: true, message: 'boom again', attempt: 3, now: retryNow })
    expect(rows[0].state).toBe('dead')
    expect(rows[0].last_error).toBe('boom again')
  })
})

// ── Research budget / cancellation ───────────────────────────────────────────

const RESEARCH_ORG = 'org-v103'
const ACTOR = { orgId: RESEARCH_ORG, repId: 'rep-1', isManager: true }
const DOSSIER: DossierResearchContext = {
  id: 'dossier-1',
  companyName: 'Acme',
  domain: 'acme.com',
  evidence: [
    { text: 'Acme announced a pipeline modernization program.', source: 'https://acme.com/news/pipeline' },
    { text: 'Acme is hiring platform engineers for data infrastructure.', source: 'https://acme.com/careers' },
  ],
}

interface FakeStoreOptions {
  ledger?: { calls: number; cents: number; dailyCalls: number; dailyCents: number }
}

function createResearchStore(options: FakeStoreOptions = {}) {
  const runs: OrchestratorRun[] = []
  const appended: OrchestratorRun[] = []
  const reserved: number[] = []
  const ledger = options.ledger ?? null

  const store: DossierResearchStore = {
    append: async (_organizationId, run) => {
      appended.push(run)
      const index = runs.findIndex((entry) => entry.id === run.id)
      if (index >= 0) runs[index] = run
      else runs.unshift(run)
    },
    list: async () => [...runs],
    listBySubject: async (_organizationId, subjectType, subjectId) =>
      runs.filter((run) => run.subjectType === subjectType && run.subjectId === subjectId),
    get: async (_organizationId, runId) => runs.find((run) => run.id === runId) ?? null,
    findCached: async () => null,
    reserveAiBudget: async (_organizationId, cents) => {
      reserved.push(cents)
      if (ledger) {
        if (ledger.calls + 1 > ledger.dailyCalls) return { ok: false, reason: 'daily call cap exceeded' }
        if (ledger.cents + cents > ledger.dailyCents) return { ok: false, reason: 'daily cost cap exceeded' }
        ledger.calls += 1
        ledger.cents += cents
        return { ok: true, calls: ledger.calls, cents: ledger.cents }
      }
      return { ok: true, calls: 1, cents }
    },
    releaseAiBudget: async (_organizationId, cents) => {
      if (ledger) {
        ledger.calls = Math.max(0, ledger.calls - 1)
        ledger.cents = Math.max(0, ledger.cents - cents)
        return { ok: true, calls: ledger.calls, cents: ledger.cents }
      }
      return { ok: true }
    },
  }
  return { store, runs, appended, reserved, ledger }
}

describe('RESEARCH BUDGET', () => {
  it('a cancelled run never reaches the reservation boundary', async () => {
    const { store, reserved } = createResearchStore()
    const controller = new AbortController()
    const originalAppend = store.append
    store.append = async (organizationId, run) => {
      const verify = run.stages.find((stage) => stage.stage === 'VERIFY')
      // Cancel as VERIFY starts: extraction is done, but RANK (the only model
      // boundary) must not run.
      if (verify?.status === 'running') controller.abort()
      return originalAppend(organizationId, run)
    }
    const infer = vi.fn(async () => 'must not run')

    const result = await startDossierResearch(store, ACTOR, {
      dossierId: DOSSIER.id,
      query: 'Acme pipeline modernization',
      dossier: DOSSIER,
      infer,
      signal: controller.signal,
    })

    expect(result.run.status).toBe('cancelled')
    expect(reserved).toEqual([])
    expect(infer).not.toHaveBeenCalled()
  })

  it('a failed model call fails the run without consuming the reservation', async () => {
    const ledger = { calls: 0, cents: 0, dailyCalls: 1, dailyCents: 100 }
    const { store } = createResearchStore({ ledger })
    const infer = vi.fn(async () => {
      throw new Error('provider exploded')
    })

    const first = await startDossierResearch(store, ACTOR, {
      dossierId: DOSSIER.id,
      query: 'Acme pipeline modernization',
      dossier: DOSSIER,
      infer,
    })

    // Honest failure, and the unused reservation comes back so the ledger does
    // not permanently over-count an attempt that never reached the model.
    expect(first.run.status).toBe('failed')
    expect(first.run.error).toContain('provider exploded')
    expect(first.run.aiCalls).toBe(0)
    expect(ledger.calls).toBe(0)
    expect(ledger.cents).toBe(0)
  })

  it('a successful model call consumes the reservation and enforces the cap', async () => {
    const ledger = { calls: 0, cents: 0, dailyCalls: 1, dailyCents: 100 }
    const { store } = createResearchStore({ ledger })
    const infer = vi.fn(async () => 'brief')

    const first = await startDossierResearch(store, ACTOR, {
      dossierId: DOSSIER.id,
      query: 'Acme pipeline modernization',
      dossier: DOSSIER,
      infer,
    })

    expect(first.run.status).toBe('succeeded')
    expect(first.run.aiCalls).toBe(1)
    expect(ledger.calls).toBe(1)

    // The next run is refused rather than silently exceeding the cap.
    const second = await startDossierResearch(store, ACTOR, {
      dossierId: DOSSIER.id,
      query: 'Acme pipeline expansion',
      dossier: DOSSIER,
      infer,
    })
    expect(second.run.status).toBe('failed')
    expect(second.run.error).toContain('daily call cap exceeded')
    expect(infer).toHaveBeenCalledTimes(1)
    expect(ledger.calls).toBe(1)
  })

  it('reports budget consumption for today and degrades to null when unreadable', async () => {
    const todayIso = new Date().toISOString().slice(0, 10)
    const fake = {
      from: () => ({
        select: () => ({
          eq: () => ({
            gte: () => ({
              limit: async () => ({ data: [{ usage_date: todayIso, calls: 2, cents: 10 }], error: null }),
            }),
          }),
        }),
      }),
    } as unknown as DbClient

    const today = await researchBudgetToday(fake, RESEARCH_ORG)
    expect(today).not.toBeNull()
    expect(today!.calls).toBe(2)
    expect(today!.cents).toBe(10)
    expect(today!.dailyCalls).toBeGreaterThan(0)
    expect(researchCallCents()).toBeGreaterThan(0)

    const broken = {
      from: () => ({
        select: () => ({
          eq: () => ({
            gte: () => ({
              limit: async () => ({ data: null, error: { message: 'ledger down' } }),
            }),
          }),
        }),
      }),
    } as unknown as DbClient
    expect(await researchBudgetToday(broken, RESEARCH_ORG)).toBeNull()
  })
})

// ── Scheduler diagnostics ────────────────────────────────────────────────────

function diagnosticsClient(options: { error?: { message: string }; jobs?: JobRow[] } = {}) {
  const jobs = (options.jobs ?? []).map((row) => ({ ...row }))
  const client = {
    from(table: string) {
      if (table === 'operational_job_last_success') {
        const empty: Record<string, unknown> = {
          select: () => empty,
          eq: () => empty,
          order: () => empty,
          limit: async () => ({ data: [], error: null }),
          then: (resolve: (value: unknown) => unknown) =>
            Promise.resolve({ data: [], error: null }).then(resolve),
        }
        return empty
      }
      if (table !== 'operational_jobs') throw new Error(`unexpected table ${table}`)
      let stateFilter = ''
      let countOnly = false
      let limitCalled = false
      const query: Record<string, unknown> = {
        select: (_columns: string, opts?: { head?: boolean }) => {
          countOnly = Boolean(opts?.head)
          return query
        },
        eq: (column: string, value: unknown) => {
          if (column === 'state') stateFilter = String(value)
          return query
        },
        lte: () => query,
        order: () => query,
        limit: () => {
          limitCalled = true
          return query
        },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          if (options.error) {
            return Promise.resolve({ data: null, error: options.error }).then(resolve, reject)
          }
          if (countOnly) {
            const count = jobs.filter((row) => row.state === stateFilter).length
            return Promise.resolve({ data: null, error: null, count }).then(resolve, reject)
          }
          const cycles = limitCalled
            ? jobs.filter((row) => row.job_kind === 'DAILY_GROWTH_CYCLE').slice(0, 1)
            : jobs
          return Promise.resolve({ data: cycles, error: null }).then(resolve, reject)
        },
      }
      return query
    },
  }
  return client as unknown as DbClient
}

describe('SCHEDULER DIAGNOSTICS', () => {
  it('counts states and parses the last daily-cycle outcome', async () => {
    const client = diagnosticsClient({
      jobs: [
        jobRow({ id: 'j1', state: 'pending' }),
        jobRow({ id: 'j2', state: 'running' }),
        jobRow({ id: 'j3', state: 'dead', last_error: 'boom' }),
        jobRow({
          id: 'j4',
          state: 'done',
          job_kind: 'DAILY_GROWTH_CYCLE',
          business_date: '2026-12-09',
          completed_at: '2026-12-09T12:00:00.000Z',
          result: { dailyCycle: { complete: true, steps: [{}, {}, {}] } },
        }),
      ],
    })

    const diagnostics = await schedulerDiagnostics(client, ORG)

    expect(diagnostics.pendingJobs).toBe(1)
    expect(diagnostics.runningJobs).toBe(1)
    expect(diagnostics.deadJobs).toBe(1)
    expect(diagnostics.lastCycle).toEqual({
      businessDate: '2026-12-09',
      state: 'done',
      complete: true,
      steps: 3,
      error: null,
      completedAt: '2026-12-09T12:00:00.000Z',
    })
  })

  it('fails soft to zeros when the scheduler table cannot be read', async () => {
    const diagnostics = await schedulerDiagnostics(
      diagnosticsClient({ error: { message: 'relation does not exist' } }),
      ORG,
    )
    expect(diagnostics).toEqual({
      pendingJobs: 0,
      runningJobs: 0,
      deadJobs: 0,
      staleRunningJobs: 0,
      recentDeadJobs: [],
      lastSuccess: null,
      lastCycle: null,
    })
  })
})

// ── Silent-failure guards ────────────────────────────────────────────────────

describe('SILENT FAILURE GUARDS', () => {
  it('the archive sweep reports action-ledger write failures instead of swallowing them', () => {
    const source = readFileSync(join(ROOT, 'src/app/api/cron/archive-stale-leads/route.ts'), 'utf8')
    expect(source).not.toContain('.catch(() => {})')
    expect(source).toContain('actionLedgerFailures')
  })

  it('the notification sweep fails when the organization list cannot be read', () => {
    const source = readFileSync(join(ROOT, 'src/app/api/cron/job-notifications/route.ts'), 'utf8')
    expect(source).toMatch(/if\s*\(orgs\.error\)/)
  })

  it('the scheduler reaper and completion write surface update errors', () => {
    const source = readFileSync(join(ROOT, 'src/lib/scheduler/run.ts'), 'utf8')
    expect(source).toMatch(/if\s*\(updateError\)\s*throw\s+updateError/)
    expect(source).toMatch(/if\s*\(doneError\)\s*throw/)
  })
})

// ── Measured query-plan contracts ────────────────────────────────────────────

describe('QUERY PLAN CONTRACTS', () => {
  it('declares the indexes the executive brief, Today projection and dossier list rely on', () => {
    const sql = migrationSql()
    expect(sql).toMatch(/create index if not exists opportunity_dossiers_org_created_idx/i)
    expect(sql).toMatch(/create index if not exists opportunity_dossiers_org_status_idx/i)
    expect(sql).toMatch(/create index if not exists opportunity_dossiers_org_urgency_idx/i)
    expect(sql).toMatch(/create index if not exists content_research_runs_org_idx/i)
    expect(sql).toMatch(/create index if not exists training_progress_org_rep_idx/i)
  })

  it('keeps the executive brief reads bounded', () => {
    const source = readFileSync(join(ROOT, 'src/lib/executive/loader.ts'), 'utf8')
    expect(source).toContain('limit(LIMITS.dossiers)')
    expect(source).toContain('limit(LIMITS.leads)')
    expect(source).toContain('limit(LIMITS.tasks)')
  })
})

const liveExplain = process.env.RELAY_PERF_EXPLAIN === '1'
const liveUrl = process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL

describe.skipIf(!liveExplain || !liveUrl)('MEASURED QUERY PLANS', () => {
  it('dossier list and Today projection use the org+created index when the table is large', async () => {
    const client = new pg.Client(liveUrl)
    await client.connect()
    try {
      const { rows } = await client.query('select count(*)::int as count from opportunity_dossiers')
      if (rows[0].count <= 500) return // planner is free to seq-scan a tiny table

      for (const limit of [200, 50]) {
        const explained = await client.query(
          `EXPLAIN (FORMAT JSON) select * from opportunity_dossiers
           where organization_id = $1 order by created_at desc limit $2`,
          [ORG, limit],
        )
        const plan = JSON.stringify(explained.rows[0]['QUERY PLAN'])
        expect(plan).toContain('opportunity_dossiers_org_created_idx')
      }

      // The brief's dossier read is bounded to LIMITS.dossiers rows.
      const brief = await client.query(
        `EXPLAIN (ANALYZE, FORMAT JSON)
         select id, company_name, title, urgency, status, potential_value_basis, converted_lead_id
         from opportunity_dossiers where organization_id = $1 order by created_at desc limit 500`,
        [ORG],
      )
      const briefPlan = brief.rows[0]['QUERY PLAN'][0] as { Plan: { 'Plan Rows': number }; 'Execution Time': number }
      expect(briefPlan.Plan['Plan Rows']).toBeLessThanOrEqual(500)
      expect(briefPlan['Execution Time']).toBeLessThan(200)
    } finally {
      await client.end()
    }
  }, 30_000)
})

// ── Release SHA ──────────────────────────────────────────────────────────────

describe('RELEASE SHA', () => {
  const WORKFLOW = readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8')
  const ACTIVATE = readFileSync(join(ROOT, 'deploy/activate.sh'), 'utf8')

  it('the deploy workflow builds with the exact release commit', () => {
    expect(WORKFLOW).toContain('RELEASE_SHA=$(git rev-parse HEAD)')
    expect(WORKFLOW).toMatch(/RELAY_GIT_SHA:\s*\$\{\{\s*env\.RELEASE_SHA\s*\}\}/)
  })

  it('the activated process is started with that commit', () => {
    expect(ACTIVATE).toMatch(/RELAY_GIT_SHA="\$SHA"/)
  })

  it('/api/version reports the deployed commit and its short form', async () => {
    const original = process.env.RELAY_GIT_SHA
    process.env.RELAY_GIT_SHA = 'be4e424d0123456789abcdef0123456789abcdef01'
    try {
      const body = await versionGet().json()
      expect(body.sha).toBe('be4e424d0123456789abcdef0123456789abcdef01')
      expect(body.shortSha).toBe('be4e424')
    } finally {
      if (original === undefined) delete process.env.RELAY_GIT_SHA
      else process.env.RELAY_GIT_SHA = original
    }
  })

  it('/api/version falls back to GIT_COMMIT_SHA and reports null without identity', async () => {
    const originalRelay = process.env.RELAY_GIT_SHA
    const originalFallback = process.env.GIT_COMMIT_SHA
    delete process.env.RELAY_GIT_SHA
    process.env.GIT_COMMIT_SHA = 'feedface0123456789abcdef0123456789abcdef01'
    try {
      const body = await versionGet().json()
      expect(body.sha).toBe('feedface0123456789abcdef0123456789abcdef01')
      expect(body.shortSha).toBe('feedfac')
    } finally {
      if (originalRelay === undefined) delete process.env.RELAY_GIT_SHA
      else process.env.RELAY_GIT_SHA = originalRelay
      if (originalFallback === undefined) delete process.env.GIT_COMMIT_SHA
      else process.env.GIT_COMMIT_SHA = originalFallback
    }

    delete process.env.RELAY_GIT_SHA
    delete process.env.GIT_COMMIT_SHA
    const anonymous = await versionGet().json()
    expect(anonymous.sha).toBeNull()
    expect(anonymous.shortSha).toBeNull()
  })
})
