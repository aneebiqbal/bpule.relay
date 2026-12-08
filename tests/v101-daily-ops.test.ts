/**
 * V10.1 — daily growth cycle.
 *
 * Pins the contract: one cycle per business day from the existing planner, a
 * claimed/released lease, checkpointed steps that survive a failure and resume,
 * replay as a no-op, and no external-send path anywhere in the cycle.
 */
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { normalizePolicy, type OperatingPolicy } from '@/lib/org-clock'
import { planOperationalJobs } from '@/lib/scheduler/plan'
import {
  claimOperationalJob,
  executeJob,
  releaseOperationalJob,
} from '@/lib/scheduler/run'
import {
  DAILY_CYCLE_STEPS,
  runDailyGrowthCycle,
  type DailyCycleStep,
  type DailyCycleStepHandler,
} from '@/lib/orchestration/daily-cycle'
import type { DbClient } from '@/lib/db/types'
import { createFakeSupabase } from './helpers/fake-supabase'

// Discovery's provider adapters are exercised by the local live run; mocking the
// boundary keeps this unit suite independent of provider config and of the
// opportunities module's own in-flight changes.
vi.mock('@/lib/opportunities/discovery-run', () => ({
  runOpportunityDiscovery: vi.fn(),
}))

const ORG = 'org-v101'
const POLICY: OperatingPolicy = normalizePolicy({
  organizationId: ORG,
  timezone: 'Asia/Karachi',
  workdayStart: '09:00',
  workdayEnd: '18:00',
  workingDays: [1, 2, 3, 4, 5],
})

const DATE = '2026-12-14' // Monday
/** A Karachi wall-clock instant (UTC+5). */
const karachiAt = (hour: number, minute = 0) =>
  new Date(Date.UTC(2026, 11, 14, hour - 5, minute))

describe('V10.1 — planner emits one cycle per business day', () => {
  it('plans exactly one DAILY_GROWTH_CYCLE with a stable dedupe key', () => {
    const jobs = planOperationalJobs({ policy: POLICY, businessDate: DATE, now: karachiAt(10) })
    const cycles = jobs.filter((job) => job.jobKind === 'DAILY_GROWTH_CYCLE')

    expect(cycles).toHaveLength(1)
    expect(cycles[0].dedupeKey).toBe(`${DATE}:DAILY_GROWTH_CYCLE:day`)
    expect(cycles[0].timeBucket).toBe('day')
  })

  it('is deterministic across repeated planning runs', () => {
    const first = planOperationalJobs({ policy: POLICY, businessDate: DATE, now: karachiAt(10) })
    const second = planOperationalJobs({ policy: POLICY, businessDate: DATE, now: karachiAt(10) })

    expect(second.map((job) => job.dedupeKey)).toEqual(first.map((job) => job.dedupeKey))
  })

  it('plans nothing on a non-working day', () => {
    expect(
      planOperationalJobs({ policy: POLICY, businessDate: '2026-12-19', now: karachiAt(10) }),
    ).toEqual([])
  })

  it('does not plan a second cycle later in the same day', () => {
    const endOfDay = planOperationalJobs({ policy: POLICY, businessDate: DATE, now: karachiAt(18, 5) })
    expect(endOfDay.filter((job) => job.jobKind === 'DAILY_GROWTH_CYCLE')).toHaveLength(1)
  })
})

describe('V10.1 — lease claim and release', () => {
  const now = new Date('2026-12-14T05:00:00.000Z')

  function seedJob(state: string, attempt: number) {
    return {
      id: 'job-1',
      organization_id: ORG,
      business_date: DATE,
      rep_id: null,
      job_kind: 'DAILY_GROWTH_CYCLE',
      time_bucket: 'day',
      state,
      attempt,
      max_attempts: 3,
      payload: {},
      next_attempt_at: now.toISOString(),
    }
  }

  it('claims a pending job once, stamping locked_at and the attempt', async () => {
    const { client, tables } = createFakeSupabase({ operational_jobs: [seedJob('pending', 0)] })
    const row = tables.operational_jobs[0]

    expect(await claimOperationalJob(client as unknown as DbClient, row, now)).toBe(true)
    expect(row.state).toBe('running')
    expect(row.locked_at).toBe(now.toISOString())
    expect(row.attempt).toBe(1)

    // The conditional `state = 'pending'` guard makes a second claimant a no-op.
    expect(await claimOperationalJob(client as unknown as DbClient, row, now)).toBe(false)
  })

  it('releases a failed claim to pending with backoff, or dead at the ceiling', async () => {
    const { client, tables } = createFakeSupabase({ operational_jobs: [seedJob('running', 1)] })
    const row = tables.operational_jobs[0]

    await releaseOperationalJob(client as unknown as DbClient, row, {
      dead: false,
      message: 'step exploded',
      attempt: 1,
      now,
    })
    expect(row.state).toBe('pending')
    expect(row.last_error).toBe('step exploded')
    expect(Date.parse(row.next_attempt_at)).toBeGreaterThan(now.getTime())

    await releaseOperationalJob(client as unknown as DbClient, row, {
      dead: true,
      message: 'final failure',
      attempt: 3,
      now,
    })
    expect(row.state).toBe('dead')
  })
})

describe('V10.1 — executeJob replays a completed cycle as a no-op', () => {
  it('returns the stored result without re-running the cycle', async () => {
    const { client } = createFakeSupabase({
      organizations: [{ id: ORG, timezone: 'Asia/Karachi', working_days: [1, 2, 3, 4, 5] }],
    })
    const completed = {
      organizationId: ORG,
      businessDate: DATE,
      timezone: 'Asia/Karachi',
      steps: [],
      complete: true,
      replayed: false,
      startedAt: '2026-12-14T05:00:00.000Z',
      finishedAt: '2026-12-14T05:01:00.000Z',
    }

    const result = await executeJob(client as unknown as DbClient, {
      id: 'job-1',
      organization_id: ORG,
      business_date: DATE,
      rep_id: null,
      job_kind: 'DAILY_GROWTH_CYCLE',
      time_bucket: 'day',
      attempt: 1,
      max_attempts: 3,
      payload: {},
      result: { dailyCycle: completed },
    })

    expect((result.dailyCycle as { replayed?: boolean }).replayed).toBe(true)
  })
})

describe('V10.1 — checkpointed steps continue past a failure and resume', () => {
  const now = new Date('2026-12-14T05:00:00.000Z')
  const client = {} as DbClient

  function stubs(): Partial<Record<DailyCycleStep, DailyCycleStepHandler>> {
    const all = Object.fromEntries(
      DAILY_CYCLE_STEPS.map((step) => [step, async () => ({ step })]),
    ) as Record<DailyCycleStep, DailyCycleStepHandler>
    return all
  }

  it('records a failed step and still runs every later step', async () => {
    const steps = stubs()
    steps.enrich = async () => {
      throw new Error('research budget exhausted')
    }

    const result = await runDailyGrowthCycle(client, ORG, DATE, {
      policy: POLICY,
      now,
      steps,
    })

    expect(result.steps.map((step) => step.step)).toEqual([...DAILY_CYCLE_STEPS])
    expect(result.complete).toBe(false)
    expect(result.replayed).toBe(false)

    const enrich = result.steps.find((step) => step.step === 'enrich')!
    expect(enrich.ok).toBe(false)
    expect(enrich.error).toBe('research budget exhausted')

    const afterEnrich = result.steps.filter((step) => DAILY_CYCLE_STEPS.indexOf(step.step) > DAILY_CYCLE_STEPS.indexOf('enrich'))
    expect(afterEnrich.every((step) => step.ok)).toBe(true)
  })

  it('resumes only the missing/failed steps on the next run', async () => {
    const steps = stubs()
    let recoveries = 0
    steps.enrich = async () => {
      recoveries += 1
      throw new Error('still broken')
    }

    const first = await runDailyGrowthCycle(client, ORG, DATE, { policy: POLICY, now, steps })
    expect(recoveries).toBe(1)

    steps.enrich = async () => ({ recovered: true })
    const second = await runDailyGrowthCycle(client, ORG, DATE, {
      policy: POLICY,
      now,
      steps,
      existingResult: first,
    })

    expect(recoveries).toBe(1)
    expect(second.complete).toBe(true)
    expect(second.replayed).toBe(false)
    const discover = second.steps.find((step) => step.step === 'discover')!
    expect(discover.summary).toEqual({ step: 'discover' })
    expect(second.steps.find((step) => step.step === 'enrich')!.summary).toEqual({ recovered: true })
  })

  it('treats a complete prior result as a no-op replay', async () => {
    const steps = stubs()
    const first = await runDailyGrowthCycle(client, ORG, DATE, { policy: POLICY, now, steps })
    const replay = await runDailyGrowthCycle(client, ORG, DATE, {
      policy: POLICY,
      now,
      steps,
      existingResult: first,
    })

    expect(replay.replayed).toBe(true)
    expect(replay.steps).toEqual(first.steps)
  })
})

describe('V10.1 — the cycle has no external-send path', () => {
  it('never imports an email/application sender', () => {
    const source = readFileSync(
      path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../src/lib/orchestration/daily-cycle.ts'),
      'utf8',
    )

    expect(source).not.toMatch(/sendPreparedEmail|sendQueuedEmail|SEND_EMAIL|SEND_FOLLOWUP/)
    expect(source).not.toMatch(/submit_upwork_application|submitUpworkApplication/)
    expect(source).not.toMatch(/prepareTodaysPost/)
  })
})
