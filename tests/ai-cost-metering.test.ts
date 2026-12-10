/**
 * Workstream 5 — accurate AI metering + cost-aware routing.
 *
 * Deterministic, no real provider calls: fetch is stubbed and every assertion
 * runs against canned provider responses.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { clearAiProviderEnv, restoreAiProviderEnv, snapshotAiProviderEnv } from './helpers/ai-env'

const realAiEnv = snapshotAiProviderEnv()
afterEach(() => {
  restoreAiProviderEnv(realAiEnv)
  vi.unstubAllGlobals()
})

import {
  lookupModelPricing,
  costFromPricing,
  estimateCallCostUsd,
} from '@/lib/ai/cost'
import {
  orderProviders,
  routingMode,
  paidProviderApproved,
  type RoutableProvider,
} from '@/lib/ai/runtime/model-router'
import * as budget from '@/lib/ai/budget'
import { generate, clearResultCache, resetHealth, classifyProviderFailure } from '@/lib/ai/runtime'

function setBaseEnv() {
  clearAiProviderEnv()
  delete process.env.RELAY_AI_ROUTING
  delete process.env.RELAY_AI_MODEL
  delete process.env.RELAY_AI_PROVIDER
  delete process.env.RELAY_AI_ALLOW_UNKNOWN_PRICING
  delete process.env.RELAY_AI_PAID_APPROVED
  process.env.AI_DAILY_BUDGET = '1000'
  process.env.AI_MONTHLY_BUDGET = '10000'
  budget.resetBudgetState()
  clearResultCache()
  resetHealth()
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('pricing lookup', () => {
  it('reads real rates from the provider registries', () => {
    const mini = lookupModelPricing('openai', 'gpt-4o-mini')
    expect(mini.pricingUnknown).toBe(false)
    if (!mini.pricingUnknown) {
      expect(mini.pricing.inputPerMillion).toBe(0.15)
      expect(mini.pricing.outputPerMillion).toBe(0.6)
    }

    const groq = lookupModelPricing('groq', 'openai/gpt-oss-120b')
    expect(groq.pricingUnknown).toBe(false)
    if (!groq.pricingUnknown) {
      expect(groq.pricing.inputPerMillion).toBe(0.24)
      expect(groq.pricing.outputPerMillion).toBe(1.2)
    }

    const flash = lookupModelPricing('opencode', 'glm-5.3-flash')
    expect(flash.pricingUnknown).toBe(false)

    // Alias key resolves too (groq models are keyed without the openai/ prefix).
    const alias = lookupModelPricing('groq', 'gpt-oss-120b')
    expect(alias.pricingUnknown).toBe(false)
  })

  it('marks an unpublished model unknown instead of free', () => {
    expect(lookupModelPricing('openai', 'not-a-real-model').pricingUnknown).toBe(true)
    expect(lookupModelPricing('groq', 'mystery').pricingUnknown).toBe(true)
  })
})

describe('cost math', () => {
  const pricing = { inputPerMillion: 1, outputPerMillion: 2, cacheReadPerMillion: 1 }

  it('prices input and output separately', () => {
    expect(costFromPricing(pricing, 1_000_000, 1_000_000)).toBe(3)
  })

  it('distinguishes cache-read tokens from fresh input', () => {
    const withDiscount = { inputPerMillion: 2, outputPerMillion: 4, cacheReadPerMillion: 1 }
    // 600k fresh input @ $2 + 400k cached @ $1 = $1.6
    expect(costFromPricing(withDiscount, 1_000_000, 0, 400_000)).toBeCloseTo(1.6)
    // Cache reads are never counted twice as fresh input.
    expect(costFromPricing(withDiscount, 1_000_000, 0, 1_000_000)).toBeCloseTo(1)
  })

  it('reservation estimate covers the whole prompt plus max output', () => {
    // 400 chars -> 100 tokens; 200 max output; rates 1/2 per 1M
    expect(estimateCallCostUsd(pricing, 400, 200)).toBeCloseTo((100 * 1 + 200 * 2) / 1_000_000)
  })
})

describe('budget reservation + reconciliation', () => {
  beforeEach(() => {
    setBaseEnv()
    process.env.AI_DAILY_BUDGET = '10'
    process.env.AI_MONTHLY_BUDGET = '100'
    budget.resetBudgetState()
  })

  it('holds funds atomically and rejects a hold that crosses the cap', async () => {
    const a = await budget.reserveBudget({ estimatedCostUsd: 6, organizationId: 'org-1', feature: 'test' })
    expect(a).not.toBeNull()
    const status = budget.getBudgetStatus('org-1')
    expect(status.heldUsd).toBe(6)
    expect(status.availableUsd).toBe(4)

    const b = await budget.reserveBudget({ estimatedCostUsd: 6, organizationId: 'org-1' })
    expect(b).toBeNull()

    // Another org has its own headroom.
    const c = await budget.reserveBudget({ estimatedCostUsd: 6, organizationId: 'org-2' })
    expect(c).not.toBeNull()
  })

  it('settle releases the hold so only actual spend remains', async () => {
    const res = await budget.reserveBudget({ estimatedCostUsd: 5, organizationId: 'org-1' })!
    budget.recordCost({
      feature: 'test', operation: 'extract', provider: 'opencode', model: 'glm-5.3-flash',
      inputTokens: 100, outputTokens: 50, latencyMs: 10, cacheHit: false, retryCount: 0,
      fallback: false, estimatedCostUsd: 1, costTier: 'tier1', organizationId: 'org-1',
    })
    await budget.settleReservation(res)

    const status = budget.getBudgetStatus('org-1')
    expect(status.heldUsd).toBe(0)
    expect(status.spentUsd).toBe(1)
    expect(status.availableUsd).toBe(9)
  })

  it('release returns the full hold when nothing was spent', async () => {
    const res = await budget.reserveBudget({ estimatedCostUsd: 7, organizationId: 'org-1' })!
    await budget.releaseReservation(res)
    expect(budget.getBudgetStatus('org-1').heldUsd).toBe(0)
    expect(budget.getBudgetStatus('org-1').availableUsd).toBe(10)
  })

  it('enforces the monthly cap independently of the daily cap', async () => {
    process.env.AI_DAILY_BUDGET = '1000'
    process.env.AI_MONTHLY_BUDGET = '8'
    budget.resetBudgetState()
    expect(await budget.reserveBudget({ estimatedCostUsd: 6, organizationId: 'org-1' })).not.toBeNull()
    expect(await budget.reserveBudget({ estimatedCostUsd: 6, organizationId: 'org-1' })).toBeNull()
  })

  it('fails closed on non-finite estimates (unknown pricing)', async () => {
    expect(await budget.reserveBudget({ estimatedCostUsd: NaN, organizationId: 'org-1' })).toBeNull()
    expect(await budget.reserveBudget({ estimatedCostUsd: -1, organizationId: 'org-1' })).toBeNull()
  })

  it('blocks new holds once the daily budget is spent', async () => {
    budget.recordCost({
      feature: 'test', operation: 'extract', provider: 'opencode', model: 'glm-5.3-flash',
      inputTokens: 1, outputTokens: 1, latencyMs: 1, cacheHit: false, retryCount: 0,
      fallback: false, estimatedCostUsd: 10, costTier: 'tier1', organizationId: 'org-1',
    })
    expect(budget.isBudgetExceeded('org-1')).toBe(true)
    expect(await budget.reserveBudget({ estimatedCostUsd: 0, organizationId: 'org-1' })).toBeNull()
  })
})

describe('routing modes', () => {
  beforeEach(() => setBaseEnv())

  it('defaults to free-first', () => {
    expect(routingMode()).toBe('free-first')
    expect(paidProviderApproved()).toBe(false)
  })

  it('reads the configured mode', () => {
    process.env.RELAY_AI_ROUTING = 'balanced'
    expect(routingMode()).toBe('balanced')
    process.env.RELAY_AI_ROUTING = 'quality-first'
    expect(routingMode()).toBe('quality-first')
    process.env.RELAY_AI_ROUTING = 'explicit'
    expect(routingMode()).toBe('explicit')
    process.env.RELAY_AI_ROUTING = 'nonsense'
    expect(routingMode()).toBe('free-first')
  })

  const all: RoutableProvider[] = ['opencode', 'groq', 'longcat', 'openai']

  it('free-first keeps paid providers out unless approved', () => {
    expect(orderProviders('free-first', all, 'opencode')).toEqual(['opencode', 'groq', 'longcat'])
    process.env.RELAY_AI_PAID_APPROVED = '1'
    expect(paidProviderApproved()).toBe(true)
    expect(orderProviders('free-first', all, 'opencode')).toEqual(['opencode', 'groq', 'longcat', 'openai'])
  })

  it('quality-first puts approved paid first, otherwise stays free', () => {
    expect(orderProviders('quality-first', all, 'opencode')).toEqual(['opencode', 'groq', 'longcat'])
    process.env.RELAY_AI_PAID_APPROVED = '1'
    expect(orderProviders('quality-first', all, 'opencode')).toEqual(['openai', 'opencode', 'groq', 'longcat'])
  })

  it('balanced inserts approved paid after the preferred free provider', () => {
    process.env.RELAY_AI_PAID_APPROVED = '1'
    expect(orderProviders('balanced', all, 'opencode')).toEqual(['opencode', 'openai', 'groq', 'longcat'])
  })
})

describe('provider failure classification', () => {
  it('maps each failure to a stable reason', () => {
    expect(classifyProviderFailure('Groq json_validate_failed (structured output rejected)')).toBe('malformed')
    expect(classifyProviderFailure('All providers failed: openai/gpt-4o-mini: OpenAI 429 rate limited')).toBe('rate_limit')
    expect(classifyProviderFailure('missing_credentials')).toBe('missing_credentials')
    expect(classifyProviderFailure('skipped_unhealthy')).toBe('unhealthy')
    expect(classifyProviderFailure('pricing_unknown: no published rate for x')).toBe('pricing_unknown')
    expect(classifyProviderFailure('budget_exceeded: AI budget exceeded')).toBe('budget_exceeded')
    expect(classifyProviderFailure('paid_not_approved: set RELAY_AI_PAID_APPROVED=1')).toBe('paid_not_approved')
    expect(classifyProviderFailure('something else entirely')).toBeNull()
  })
})

describe('generate() metering and fallback recording', () => {
  beforeEach(() => setBaseEnv())

  function mockFetch(handler: (url: string) => Promise<Response>) {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => handler(String(input))))
  }

  it('records actual vs selected model and surfaces json_validate_failed', async () => {
    process.env.GROQ_API_KEY = 'test-groq'
    process.env.OPENCODE_API_KEY = 'test-opencode'
    process.env.SCOUT_AI_PREFERRED_PROVIDER = 'groq'

    mockFetch(async (url) => {
      if (url.includes('groq')) {
        return jsonResponse({ error: { code: 'json_validate_failed', message: 'model could not produce JSON' } }, 400)
      }
      return jsonResponse({
        choices: [{ message: { role: 'assistant', content: '{"ok":true}' } }],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      })
    })

    const result = await generate<{ ok: boolean }>({
      task: 'FAST_STRUCTURED',
      system: 'system prompt',
      user: 'return json',
      schema: { type: 'object' },
      organizationId: 'org-test',
      repId: 'rep-test',
      callSite: 'test:fallback',
      skipCache: true,
    })

    // Actual model is the provider that produced the data…
    expect(result.trace.provider).toBe('opencode')
    expect(result.trace.model).toBe('glm-5.3-flash')
    expect(result.actualModel).toBe('glm-5.3-flash')
    // …and the selection is recorded separately, never overwritten by the fallback.
    expect(result.selectedModel).toBe('openai/gpt-oss-120b')
    expect(result.trace.selectedProvider).toBe('groq')
    expect(result.trace.fallback).toBe(true)
    expect(result.trace.fallbackReason).toContain('json_validate_failed')

    // The failure is classified and visible in the trace.
    expect(result.trace.skippedProviders?.some((s) => s.provider === 'groq' && s.reason === 'malformed')).toBe(true)

    // Cost is real, provider-reported, and non-zero.
    expect(result.trace.inputTokens).toBe(100)
    expect(result.trace.outputTokens).toBe(50)
    expect(result.trace.costBasis).toBe('provider_reported')
    expect(result.trace.pricingUnknown).toBe(false)
    // 100 input @ $0.15/M + 50 output @ $0.50/M
    expect(result.trace.estimatedCostUsd).toBeCloseTo((100 * 0.15 + 50 * 0.5) / 1_000_000)
  })

  it('estimates cost (not provider-reported) when a streamed text response has no usage', async () => {
    process.env.OPENCODE_API_KEY = 'test-opencode'
    process.env.SCOUT_AI_PREFERRED_PROVIDER = 'opencode'

    const sse = 'data: {"choices":[{"delta":{"content":"Hello there, this is a drafted reply."}}]}\n\ndata: [DONE]\n\n'
    mockFetch(async () => new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }))

    const result = await generate<string>({
      task: 'INTERACTIVE_WRITING',
      system: 'system prompt',
      user: 'write a reply',
      organizationId: 'org-test',
      repId: 'rep-test',
      callSite: 'test:stream-estimate',
      skipCache: true,
      stream: true,
      onChunk: () => {},
    })

    expect(result.trace.provider).toBe('opencode')
    expect(result.trace.costBasis).toBe('estimated')
    expect(result.trace.estimatedCostUsd).toBeGreaterThan(0)
    expect(result.trace.inputTokens).toBeGreaterThan(0)
    expect(result.trace.outputTokens).toBeGreaterThan(0)
  })

  it('fails closed on unknown pricing (explicit model not in any registry)', async () => {
    process.env.OPENCODE_API_KEY = 'test-opencode'
    process.env.RELAY_AI_ROUTING = 'explicit'
    process.env.RELAY_AI_MODEL = 'mystery-model'
    process.env.RELAY_AI_PROVIDER = 'opencode'

    const fetchMock = vi.fn(async () => jsonResponse({ choices: [] }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(generate({
      task: 'FAST_STRUCTURED',
      system: 'sys',
      user: 'json',
      schema: { type: 'object' },
      organizationId: 'org-test',
      repId: 'rep-test',
      skipCache: true,
    })).rejects.toThrow(/pricing_unknown/)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails closed when the budget is exhausted before calling a provider', async () => {
    process.env.OPENCODE_API_KEY = 'test-opencode'
    process.env.SCOUT_AI_PREFERRED_PROVIDER = 'opencode'
    process.env.AI_DAILY_BUDGET = '0'
    budget.resetBudgetState()

    const fetchMock = vi.fn(async () => jsonResponse({ choices: [] }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(generate({
      task: 'FAST_STRUCTURED',
      system: 'sys',
      user: 'json',
      schema: { type: 'object' },
      organizationId: 'org-test',
      repId: 'rep-test',
      skipCache: true,
    })).rejects.toThrow(/budget_exceeded/)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('requires explicit mode to have a configured model', async () => {
    process.env.RELAY_AI_ROUTING = 'explicit'
    await expect(generate({
      task: 'FAST_STRUCTURED',
      system: 'sys',
      user: 'json',
      schema: { type: 'object' },
      organizationId: 'org-test',
      repId: 'rep-test',
      skipCache: true,
    })).rejects.toThrow(/explicit/)
  })

  it('captures provider-reported usage from the final streamed frame and settles the hold', async () => {
    process.env.OPENCODE_API_KEY = 'test-opencode'
    process.env.SCOUT_AI_PREFERRED_PROVIDER = 'opencode'

    const sse = [
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":" world"}}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":7,"prompt_tokens_details":{"cached_tokens":40}}}\n\n',
      'data: [DONE]\n\n',
    ].join('')
    mockFetch(async () => new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }))

    const result = await generate<string>({
      task: 'INTERACTIVE_WRITING',
      system: 'system prompt',
      user: 'write a reply',
      organizationId: 'org-test',
      repId: 'rep-test',
      callSite: 'test:stream-usage',
      skipCache: true,
      stream: true,
      onChunk: () => {},
    })

    expect(result.trace.costBasis).toBe('provider_reported')
    expect(result.trace.inputTokens).toBe(120)
    expect(result.trace.outputTokens).toBe(7)
    expect(result.trace.cacheReadTokens).toBe(40)
    const pricing = lookupModelPricing('opencode', 'glm-5.3-flash')
    if (!pricing.pricingUnknown) {
      expect(result.trace.estimatedCostUsd).toBeCloseTo(
        costFromPricing(pricing.pricing, 120, 7, 40),
      )
    }

    // The reservation is settled against the real usage, not left held.
    const status = budget.getBudgetStatus('org-test')
    expect(status.heldUsd).toBe(0)
    expect(status.spentUsd).toBeCloseTo(result.trace.estimatedCostUsd)
  })

  it('records a labelled partial estimate and releases the hold when a stream dies mid-way', async () => {
    process.env.OPENCODE_API_KEY = 'test-opencode'
    process.env.SCOUT_AI_PREFERRED_PROVIDER = 'opencode'

    let sent = false
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) {
          sent = true
          controller.enqueue(new TextEncoder().encode(
            'data: {"choices":[{"delta":{"content":"Partial draft text before the socket dies"}}]}\n\n',
          ))
        } else {
          controller.error(new Error('socket hang up'))
        }
      },
    })
    mockFetch(async () => new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }))

    await expect(generate<string>({
      task: 'INTERACTIVE_WRITING',
      system: 'system prompt',
      user: 'write a reply',
      organizationId: 'org-test',
      repId: 'rep-test',
      callSite: 'test:stream-interrupt',
      skipCache: true,
      stream: true,
      onChunk: () => {},
    })).rejects.toThrow(/All providers failed/)

    // The provider still billed for the tokens it streamed: the hold is gone
    // and the partial estimate is recorded rather than silently dropped.
    const status = budget.getBudgetStatus('org-test')
    expect(status.heldUsd).toBe(0)
    expect(status.spentUsd).toBeGreaterThan(0)
    const summary = budget.getUsageSummary('org-test')
    expect(summary.calls).toBe(1)
  })
})
