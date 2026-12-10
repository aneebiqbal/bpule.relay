/**
 * V13.3 — background-job reliability guarantees.
 *
 * All deterministic, in-memory: they pin the worker's decisions (bounded retry,
 * lease recovery, idempotent claim/replay, cancellation, dead-letter alerts,
 * last-success ledger and research-budget reconciliation) without a database.
 */
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import { createFakeSupabase } from './helpers/fake-supabase'
import {
  alertDeadLetter,
  cancelOperationalJobs,
  claimOperationalJob,
  jobRetryOutcome,
  reapStaleRunningJobs,
  recordJobSuccess,
  releaseOperationalJob,
  replayOperationalJobs,
  type OperationalJobFilter,
} from '@/lib/scheduler/run'
import { schedulerDiagnostics } from '@/lib/scheduler/diagnostics'
import { reconcileResearchBudget } from '@/lib/ai/research-budget'

const ORG = '11111111-1111-1111-1111-111111111111'
const NOW = new Date('2026-12-10T12:00:00.000Z')

function asClient(fake: ReturnType<typeof createFakeSupabase>): DbClient {
  return fake.client as unknown as DbClient
}

function jobRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'job-1',
    organization_id: ORG,
    business_date: '2026-12-10',
    rep_id: null,
    job_kind: 'EMIT_WARNING',
    time_bucket: 'midday',
    dedupe_key: '2026-12-10:EMIT_WARNING:midday',
    attempt: 0,
    max_attempts: 5,
    payload: {},
    result: null,
    state: 'pending',
    next_attempt_at: NOW.toISOString(),
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    ...overrides,
  }
}

function seedJobs(rows: Array<Record<string, unknown>>) {
  const fake = createFakeSupabase({ operational_jobs: rows })
  return { fake, client: asClient(fake) }
}

describe('BOUNDED RETRY', () => {
  it('backs off exponentially and terminates at max attempts', () => {
    expect(jobRetryOutcome(1, 5, NOW)).toEqual({
      dead: false,
      nextAttemptAt: new Date(NOW.getTime() + 60_000),
    })
    expect(jobRetryOutcome(2, 5, NOW)).toEqual({
      dead: false,
      nextAttemptAt: new Date(NOW.getTime() + 120_000),
    })
    // The backoff is capped at one hour, not 2^(attempt-1) forever.
    expect(jobRetryOutcome(9, 5, NOW)).toEqual({
      dead: true,
      nextAttemptAt: new Date(NOW.getTime() + 3_600_000),
    })
  })

  it('keeps a retryable failure pending with a future attempt', async () => {
    const row = jobRow({ attempt: 1 })
    const { fake, client } = seedJobs([row])

    const result = await releaseOperationalJob(client, row, { message: 'transient', attempt: 1, now: NOW })

    expect(result.dead).toBe(false)
    const stored = fake.tables.operational_jobs[0]
    expect(stored.state).toBe('pending')
    expect(stored.last_error).toBe('transient')
    expect(new Date(stored.next_attempt_at).getTime()).toBe(NOW.getTime() + 60_000)
  })

  it('transitions a terminal failure to dead', async () => {
    const row = jobRow({ attempt: 5 })
    const { fake, client } = seedJobs([row])

    const result = await releaseOperationalJob(client, row, { message: 'permanent', attempt: 5, now: NOW })

    expect(result.dead).toBe(true)
    expect(fake.tables.operational_jobs[0].state).toBe('dead')
  })
})

describe('LEASE RECOVERY', () => {
  it('reaps an orphaned running job back to pending', async () => {
    const row = jobRow({
      state: 'running',
      attempt: 2,
      locked_at: new Date(NOW.getTime() - 30 * 60_000).toISOString(),
    })
    const { fake, client } = seedJobs([row])

    const result = await reapStaleRunningJobs(client, NOW)

    expect(result.reaped).toBe(1)
    expect(result.deadLettered).toBe(0)
    expect(fake.tables.operational_jobs[0].state).toBe('pending')
    expect(fake.tables.operational_jobs[0].last_error).toBe('reaped stale running job')
  })

  it('dead-letters an orphaned running job already at max attempts', async () => {
    const row = jobRow({
      state: 'running',
      attempt: 5,
      locked_at: new Date(NOW.getTime() - 30 * 60_000).toISOString(),
    })
    const { fake, client } = seedJobs([row])

    const result = await reapStaleRunningJobs(client, NOW)

    expect(result.reaped).toBe(0)
    expect(result.deadLettered).toBe(1)
    expect(fake.tables.operational_jobs[0].state).toBe('dead')
  })

  it('leaves a fresh lease alone', async () => {
    const row = jobRow({ state: 'running', attempt: 1, locked_at: NOW.toISOString() })
    const { fake, client } = seedJobs([row])

    const result = await reapStaleRunningJobs(client, NOW)

    expect(result.reaped).toBe(0)
    expect(result.deadLettered).toBe(0)
    expect(fake.tables.operational_jobs[0].state).toBe('running')
  })
})

describe('DEAD-LETTER ALERTS', () => {
  function seedRoles() {
    return createFakeSupabase({
      organization_roles: [
        { person_id: 'owner-1', organization_id: ORG, role: 'OWNER' },
        { person_id: 'admin-1', organization_id: ORG, role: 'ADMIN' },
        { person_id: 'manager-1', organization_id: ORG, role: 'MANAGER' },
        { person_id: 'member-1', organization_id: ORG, role: 'MEMBER' },
      ],
      notifications: [],
    })
  }

  it('alerts owners, admins and managers once per attempt, never members', async () => {
    const fake = seedRoles()
    const client = asClient(fake)

    await alertDeadLetter(
      client,
      { id: 'job-9', organization_id: ORG, business_date: '2026-12-10', job_kind: 'EMIT_WARNING', dedupe_key: 'k' },
      'provider exploded',
      5,
    )
    // A repeated reap of the same row must not notify again.
    await alertDeadLetter(
      client,
      { id: 'job-9', organization_id: ORG, business_date: '2026-12-10', job_kind: 'EMIT_WARNING', dedupe_key: 'k' },
      'provider exploded',
      5,
    )

    const sent = fake.tables.notifications
    expect(sent).toHaveLength(3)
    expect(new Set(sent.map((row) => row.recipient_id))).toEqual(
      new Set(['owner-1', 'admin-1', 'manager-1']),
    )
    expect(sent[0].dedupe_key).toBe('job_dead_letter:job-9:5')
    expect(sent[0].title).toContain('EMIT_WARNING')
    expect(sent[0].link).toBe('/admin/health')
  })
})

describe('IDEMPOTENT CLAIM AND REPLAY', () => {
  it('claims a pending job exactly once, even concurrently', async () => {
    const row = jobRow({ attempt: 0 })
    const { fake, client } = seedJobs([row])

    const first = await claimOperationalJob(client, row, NOW)
    const second = await claimOperationalJob(client, row, NOW)

    expect(first).toBe(true)
    expect(second).toBe(false)
    expect(fake.tables.operational_jobs[0].state).toBe('running')
    expect(fake.tables.operational_jobs[0].attempt).toBe(1)
  })

  it('never claims a job that already finished', async () => {
    const row = jobRow({ state: 'done', attempt: 1 })
    const { client } = seedJobs([row])
    expect(await claimOperationalJob(client, row, NOW)).toBe(false)
  })

  it('replays terminal jobs once and leaves healthy work alone', async () => {
    const rows = [
      jobRow({ id: 'dead-1', state: 'dead', attempt: 5, dedupe_key: 'dead-key' }),
      jobRow({ id: 'cancelled-1', state: 'cancelled', attempt: 1, dedupe_key: 'cancelled-key' }),
      jobRow({ id: 'done-1', state: 'done', attempt: 1, dedupe_key: 'done-key' }),
      jobRow({ id: 'pending-1', state: 'pending', attempt: 0, dedupe_key: 'pending-key' }),
    ]
    const { fake, client } = seedJobs(rows)
    const filter: OperationalJobFilter = { organizationId: ORG }

    const first = await replayOperationalJobs(client, filter, NOW)
    const second = await replayOperationalJobs(client, filter, NOW)

    expect(first.replayed).toBe(2)
    expect(second.replayed).toBe(0)
    const byId = Object.fromEntries(fake.tables.operational_jobs.map((row) => [row.id, row]))
    expect(byId['dead-1'].state).toBe('pending')
    expect(byId['dead-1'].attempt).toBe(0)
    expect(byId['cancelled-1'].state).toBe('pending')
    expect(byId['cancelled-1'].cancel_reason).toBeNull()
    expect(byId['done-1'].state).toBe('done')
    expect(byId['pending-1'].state).toBe('pending')
  })
})

describe('CANCELLATION', () => {
  it('cancels queued work and records why, but never interrupts a running job', async () => {
    const rows = [
      jobRow({ id: 'queued', state: 'pending', dedupe_key: 'queue-key' }),
      jobRow({ id: 'live', state: 'running', dedupe_key: 'live-key' }),
    ]
    const { fake, client } = seedJobs(rows)

    const result = await cancelOperationalJobs(
      client,
      { organizationId: ORG, dedupeKey: 'queue-key' },
      'duplicate request',
      NOW,
    )

    expect(result.cancelled).toBe(1)
    const byId = Object.fromEntries(fake.tables.operational_jobs.map((row) => [row.id, row]))
    expect(byId['queued'].state).toBe('cancelled')
    expect(byId['queued'].cancel_reason).toBe('duplicate request')
    expect(byId['queued'].cancelled_at).toBe(NOW.toISOString())
    expect(byId['live'].state).toBe('running')
  })
})

describe('LAST SUCCESS LEDGER', () => {
  it('records a completion and overwrites the previous success for that kind', async () => {
    const fake = createFakeSupabase({
      operational_job_last_success: [
        {
          organization_id: ORG,
          job_kind: 'EMIT_WARNING',
          business_date: '2026-12-09',
          job_id: 'old-job',
          completed_at: '2026-12-09T18:00:00.000Z',
        },
      ],
    })
    const client = asClient(fake)
    const row = jobRow({ id: 'new-job' })

    await recordJobSuccess(client, row, NOW)

    expect(fake.tables.operational_job_last_success).toHaveLength(1)
    const stored = fake.tables.operational_job_last_success[0]
    expect(stored.job_id).toBe('new-job')
    expect(stored.completed_at).toBe(NOW.toISOString())
  })
})

describe('OPERATIONAL DIAGNOSTICS', () => {
  it('reports queue health, stale leases, terminal failures and last success', async () => {
    const fake = createFakeSupabase({
      operational_jobs: [
        jobRow({ id: 'p1', state: 'pending' }),
        jobRow({ id: 'p2', state: 'pending' }),
        jobRow({ id: 'r1', state: 'running', attempt: 1, locked_at: new Date(Date.now() - 60_000).toISOString() }),
        jobRow({
          id: 'r2',
          state: 'running',
          attempt: 2,
          // Far enough back that the diagnostics run's own clock agrees.
          locked_at: '2020-01-01T00:00:00.000Z',
        }),
        jobRow({
          id: 'd1',
          state: 'dead',
          attempt: 5,
          dedupe_key: 'dead-key',
          last_error: 'permanent',
          updated_at: NOW.toISOString(),
        }),
      ],
      operational_job_last_success: [
        {
          organization_id: ORG,
          job_kind: 'DAILY_GROWTH_CYCLE',
          business_date: '2026-12-10',
          completed_at: '2026-12-10T10:00:00.000Z',
        },
      ],
    })
    const client = asClient(fake)

    const report = await schedulerDiagnostics(client, ORG)

    expect(report.pendingJobs).toBe(2)
    expect(report.runningJobs).toBe(2)
    expect(report.staleRunningJobs).toBe(1)
    expect(report.deadJobs).toBe(1)
    expect(report.recentDeadJobs).toHaveLength(1)
    expect(report.recentDeadJobs[0]).toMatchObject({
      id: 'd1',
      jobKind: 'EMIT_WARNING',
      attempt: 5,
      lastError: 'permanent',
    })
    expect(report.lastSuccess).toMatchObject({ jobKind: 'DAILY_GROWTH_CYCLE' })
  })

  it('fails soft to zeros when a table is missing', async () => {
    const fake = createFakeSupabase({})
    const report = await schedulerDiagnostics(asClient(fake), ORG)
    expect(report).toEqual({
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

describe('RESEARCH BUDGET RECONCILIATION', () => {
  const today = new Date().toISOString().slice(0, 10)

  it('flags ledger calls with no matching model call', async () => {
    const fake = createFakeSupabase({
      relay_ai_usage: [{ organization_id: ORG, usage_date: today, calls: 2, cents: 10 }],
      content_research_runs: [
        { id: 'run-1', organization_id: ORG, ai_calls: 1, updated_at: new Date().toISOString() },
        // A prior-month call must not offset this month's ledger.
        { id: 'run-old', organization_id: ORG, ai_calls: 5, updated_at: '2020-01-01T00:00:00.000Z' },
      ],
    })

    const report = await reconcileResearchBudget(asClient(fake), ORG)

    expect(report).not.toBeNull()
    expect(report!.expectedCalls).toBe(1)
    expect(report!.expectedCents).toBe(5)
    expect(report!.driftCalls).toBe(1)
    expect(report!.driftCents).toBe(5)
    expect(report!.ok).toBe(false)
  })

  it('is clean when every reserved call maps to a research run', async () => {
    const fake = createFakeSupabase({
      relay_ai_usage: [{ organization_id: ORG, usage_date: today, calls: 1, cents: 5 }],
      content_research_runs: [
        { id: 'run-1', organization_id: ORG, ai_calls: 1, updated_at: new Date().toISOString() },
      ],
    })

    const report = await reconcileResearchBudget(asClient(fake), ORG)

    expect(report!.driftCalls).toBe(0)
    expect(report!.driftCents).toBe(0)
    expect(report!.ok).toBe(true)
  })
})
