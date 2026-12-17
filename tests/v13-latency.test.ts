/**
 * V13 — runtime phase timing.
 *
 * The phase timer is opt-in (RELAY_AI_PHASE_TIMING=1) and must be free when
 * disabled. These tests prove the disabled path adds nothing to a trace and the
 * enabled path reports the real phase order.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { clearAiProviderEnv, restoreAiProviderEnv, snapshotAiProviderEnv } from './helpers/ai-env'

const realAiEnv = snapshotAiProviderEnv()
afterEach(() => {
  restoreAiProviderEnv(realAiEnv)
  delete process.env.RELAY_AI_PHASE_TIMING
  vi.unstubAllGlobals()
})

import { generate, clearResultCache, resetHealth, getLastPhaseTiming } from '@/lib/ai/runtime'
import { startPhases, markPhase, finishPhases } from '@/lib/ai/runtime/phase-timing'
import * as budget from '@/lib/ai/budget'

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function setBaseEnv() {
  clearAiProviderEnv()
  delete process.env.RELAY_AI_ROUTING
  delete process.env.RELAY_AI_MODEL
  delete process.env.RELAY_AI_PROVIDER
  delete process.env.RELAY_AI_ALLOW_UNKNOWN_PRICING
  delete process.env.RELAY_AI_PAID_APPROVED
  process.env.OPENCODE_API_KEY = 'test-opencode'
  process.env.SCOUT_AI_PREFERRED_PROVIDER = 'opencode'
  process.env.AI_DAILY_BUDGET = '1000'
  process.env.AI_MONTHLY_BUDGET = '10000'
  budget.resetBudgetState()
  clearResultCache()
  resetHealth()
}

describe('phase timer', () => {
  beforeEach(() => setBaseEnv())

  it('is free when disabled', () => {
    delete process.env.RELAY_AI_PHASE_TIMING
    expect(startPhases()).toBeNull()
    expect(() => markPhase(null, 'provider')).not.toThrow()
    expect(finishPhases(null)).toBeNull()
  })

  it('records ordered phases and a total when enabled', () => {
    process.env.RELAY_AI_PHASE_TIMING = '1'
    const t = startPhases()
    expect(t).not.toBeNull()
    markPhase(t, 'context')
    markPhase(t, 'provider')
    const done = finishPhases(t)
    expect(done!.phases.map((p) => p.name)).toEqual(['context', 'provider'])
    expect(done!.phases.every((p) => p.ms >= 0)).toBe(true)
    // totalMs and each phase are independently rounded to 2 decimals, so the
    // sum of rounded phases can exceed the rounded total by up to one
    // centisecond per measurement. Compare with that tolerance instead of
    // asserting an exact float ordering.
    const phaseSum = done!.phases.reduce((s, p) => s + p.ms, 0)
    expect(done!.totalMs).toBeGreaterThanOrEqual(phaseSum - 0.01 * (done!.phases.length + 1))
  })
})

describe('generate() phase timing', () => {
  beforeEach(() => setBaseEnv())

  function mockFetch() {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      choices: [{ message: { role: 'assistant', content: '{"ok":true}' } }],
      usage: { prompt_tokens: 100, completion_tokens: 50 },
    })))
  }

  it('adds no phase data to the trace when disabled', async () => {
    delete process.env.RELAY_AI_PHASE_TIMING
    mockFetch()

    const result = await generate<{ ok: boolean }>({
      task: 'FAST_STRUCTURED',
      system: 'sys',
      user: 'json',
      schema: { type: 'object' },
      organizationId: 'org-test',
      repId: 'rep-test',
      skipCache: true,
    })

    expect(result.trace.phases).toBeUndefined()
    expect(result.trace.phaseTotalMs).toBeUndefined()
  })

  it('reports the real phase order when enabled', async () => {
    process.env.RELAY_AI_PHASE_TIMING = '1'
    mockFetch()

    const result = await generate<{ ok: boolean }>({
      task: 'FAST_STRUCTURED',
      system: 'sys',
      user: 'json',
      schema: { type: 'object' },
      organizationId: 'org-test',
      repId: 'rep-test',
      skipCache: true,
    })

    const names = result.trace.phases?.map((p) => p.name) ?? []
    for (const expected of ['context', 'routing', 'cache', 'provider', 'validate', 'settle', 'persist']) {
      expect(names, `missing phase ${expected}`).toContain(expected)
    }
    // Phases are reported in execution order.
    expect(names.indexOf('context')).toBeLessThan(names.indexOf('provider'))
    expect(names.indexOf('provider')).toBeLessThan(names.indexOf('persist'))
    expect(result.trace.phaseTotalMs ?? 0).toBeGreaterThan(0)
    expect(getLastPhaseTiming()?.totalMs).toBe(result.trace.phaseTotalMs)
  })
})
