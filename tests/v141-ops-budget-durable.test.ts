/**
 * V14.1 — durable AI budget enforcement on the scheduled paths.
 *
 * The V13.3 ledger (relay_ai_budget_*) is only authoritative when a model call
 * carries a UUID organization AND a SQL-capable client. These tests pin the two
 * scheduled seams that must supply both:
 *
 *   - the scheduler's dossier-research synthesis (`createRuntimeInfer`), and
 *   - the off-peak eval cron (`/api/eval/cron-run` → `runEvalHarness`).
 *
 * They also pin the fail-closed end: with no durable client the runtime's
 * `reserveBudget` returns null, so a scheduled job cannot spend untracked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import * as budget from '@/lib/ai/budget'

const ORG = '33333333-3333-4333-8333-333333333333'

// Hoisted mocks: vi.mock is hoisted above imports, so the mock state lives here.
const runtime = vi.hoisted(() => ({ generate: vi.fn() }))
vi.mock('@/lib/ai/runtime', () => runtime)

const evalModule = vi.hoisted(() => ({ runEval: vi.fn() }))
vi.mock('@/lib/ai/eval', () => evalModule)

const service = vi.hoisted(() => ({
  createServiceSupabase: vi.fn(),
  requireCronSecret: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => service)

const storeModule = vi.hoisted(() => ({ SupabaseStore: vi.fn() }))
vi.mock('@/lib/store/supabase-store', () => storeModule)

function fakeClient(handler: (name: string, args: Record<string, unknown>) => Promise<unknown>): DbClient {
  return { provider: 'postgres', rpc: handler } as unknown as DbClient
}

const ORG_ROW = {
  id: ORG,
  name: 'Rehearsal',
  plan: 'active',
  billing_customer_id: null,
  timezone: 'UTC',
  working_days: [1, 2, 3, 4, 5],
  holidays: [],
  created_at: '2026-12-01T00:00:00.000Z',
  settings: {},
}

function fakeServiceClient() {
  const maybeSingle = vi.fn(async () => ({ data: ORG_ROW, error: null }))
  const eq = vi.fn(() => ({ maybeSingle }))
  const select = vi.fn(() => ({ eq }))
  const from = vi.fn(() => ({ select }))
  return { provider: 'postgres', from } as unknown as DbClient
}

const RULEBOOK = {
  organizationId: ORG,
  signals: [],
  verdictThresholds: { send: { min: 0, max: 12 }, research_more: { min: 0, max: 12 }, skip: { min: 0, max: 12 } },
  maxSignalWeight: 1,
  maxCompleteness: 1,
  confidenceSendThreshold: 0,
}

const LEAD = {
  id: 'lead-1',
  contactName: 'Ada',
  contactTitle: 'Founder',
  company: 'Example',
  url: 'https://example.invalid',
  signalType: 7,
  signalEvidence: 'looking for help',
  verbatimQuote: null,
  tags: [],
  messages: [],
  connectionAcceptedAt: null,
}

function fakeEvalStore() {
  return {
    listGoldenSet: vi.fn(async () => [
      { id: 'g1', leadId: 'lead-1', knownReplied: true, sentText: 'hi', note: null, active: true, createdAt: '2026-12-01T00:00:00.000Z' },
    ]),
    getRulebook: vi.fn(async () => RULEBOOK),
    listFacts: vi.fn(async () => []),
    listPlays: vi.fn(async () => []),
    listProfiles: vi.fn(async () => []),
    getVoiceProfile: vi.fn(async () => null),
    getLead: vi.fn(async () => LEAD),
    matchProofItems: vi.fn(async () => []),
    saveEvalRun: vi.fn(async () => ({ id: 'run-1' })),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.AI_DAILY_BUDGET = '10'
  process.env.AI_MONTHLY_BUDGET = '100'
  process.env.AI_GPT_DAILY_BUDGET = '2'
  budget.resetBudgetState()
  service.requireCronSecret.mockReturnValue({ ok: true })
  runtime.generate.mockResolvedValue({
    data: { summary: 'brief' },
    trace: { provider: 'groq', estimatedCostUsd: 0 },
  })
})

describe('V14.1 — scheduler research seam', () => {
  it('forwards the org and durable client to the runtime', async () => {
    const client = fakeClient(async () => ({ ok: true }))
    const { createRuntimeInfer } = await import('@/lib/research/orchestrator')
    const infer = createRuntimeInfer({ orgId: ORG, budgetClient: client })

    await infer({ query: 'q', findings: [{ title: 't', summary: 's' }] })

    expect(runtime.generate).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, budgetClient: client }),
    )
  })

  it('passes a null client through rather than inventing one', async () => {
    const { createRuntimeInfer } = await import('@/lib/research/orchestrator')
    const infer = createRuntimeInfer({ orgId: ORG, budgetClient: null })

    await infer({ query: 'q', findings: [{ title: 't', summary: 's' }] })

    expect(runtime.generate).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, budgetClient: null }),
    )
  })
})

describe('V14.1 — eval cron seam', () => {
  it('runEvalHarness threads the org and durable client to runEval', async () => {
    const { runEvalHarness } = await import('@/app/api/eval/run/route')
    const client = fakeClient(async () => ({ ok: true }))
    evalModule.runEval.mockResolvedValue({ promptVersion: 'scheduled', goldenSetSize: 1, caseResults: [] })

    await runEvalHarness(fakeEvalStore() as never, 'scheduled', {
      organizationId: ORG,
      budgetClient: client,
    })

    expect(evalModule.runEval).toHaveBeenCalledWith(
      expect.any(Array),
      'scheduled',
      { organizationId: ORG, budgetClient: client },
    )
  })

  it('structuredJsonChain (the eval model call) forwards both to the runtime', async () => {
    const { structuredJsonChain } = await import('@/lib/ai/provider')
    const client = fakeClient(async () => ({ ok: true }))

    await structuredJsonChain([], {
      system: 's',
      user: 'u',
      schema: { type: 'object' },
      organizationId: ORG,
      budgetClient: client,
    })

    expect(runtime.generate).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, budgetClient: client }),
    )
  })
})

describe('V14.1 — eval cron route attribution', () => {
  it('is disabled, not failing closed, when no org is configured', async () => {
    delete process.env.RELAY_EVAL_ORGANIZATION_ID
    const { GET, configuredEvalOrganizationId } = await import('@/app/api/eval/cron-run/route')

    expect(configuredEvalOrganizationId({} as NodeJS.ProcessEnv)).toBeNull()
    const response = await GET(new Request('http://localhost/api/eval/cron-run'))
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ skipped: true })
    expect(service.createServiceSupabase).not.toHaveBeenCalled()
    expect(evalModule.runEval).not.toHaveBeenCalled()
  })

  it('runs only for a real configured org and charges its durable budget', async () => {
    process.env.RELAY_EVAL_ORGANIZATION_ID = ORG
    const client = fakeServiceClient()
    service.createServiceSupabase.mockReturnValue(client)
    storeModule.SupabaseStore.mockImplementation(function () {
      return fakeEvalStore()
    } as never)
    evalModule.runEval.mockResolvedValue({ promptVersion: 'scheduled', goldenSetSize: 1, caseResults: [] })

    const { GET } = await import('@/app/api/eval/cron-run/route')
    const response = await GET(
      new Request('http://localhost/api/eval/cron-run', {
        headers: { authorization: 'Bearer cron-secret' },
      }),
    )

    expect(response.status).toBe(200)
    // The store is bound to the real org, and the service client is the budget
    // client — the runtime can reach the ledger.
    expect(storeModule.SupabaseStore).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, role: 'admin' }),
      client,
      expect.objectContaining({ id: ORG }),
    )
    expect(evalModule.runEval).toHaveBeenCalledWith(
      expect.any(Array),
      'scheduled',
      { organizationId: ORG, budgetClient: client },
    )
  })

  it('refuses an unknown configured org instead of inventing one', async () => {
    process.env.RELAY_EVAL_ORGANIZATION_ID = ORG
    const maybeSingle = vi.fn(async () => ({ data: null, error: null }))
    const client = {
      provider: 'postgres',
      from: vi.fn(() => ({ select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })) })),
    } as unknown as DbClient
    service.createServiceSupabase.mockReturnValue(client)

    const { GET } = await import('@/app/api/eval/cron-run/route')
    const response = await GET(
      new Request('http://localhost/api/eval/cron-run', {
        headers: { authorization: 'Bearer cron-secret' },
      }),
    )

    expect(response.status).toBe(503)
    expect(evalModule.runEval).not.toHaveBeenCalled()
  })
})

describe('V14.1 — a scheduled job cannot spend without a durable client', () => {
  it('reserveBudget fails closed in production with a UUID org but no client', async () => {
    const prevNode = process.env.NODE_ENV
    const prevAllow = process.env.RELAY_AI_ALLOW_MEMORY_BUDGET
    process.env.NODE_ENV = 'production'
    delete process.env.RELAY_AI_ALLOW_MEMORY_BUDGET
    try {
      const reservation = await budget.reserveBudget({
        estimatedCostUsd: 0.01,
        organizationId: ORG,
        feature: 'dossier_research',
        client: null,
      })
      expect(reservation).toBeNull()
    } finally {
      process.env.NODE_ENV = prevNode
      if (prevAllow === undefined) delete process.env.RELAY_AI_ALLOW_MEMORY_BUDGET
      else process.env.RELAY_AI_ALLOW_MEMORY_BUDGET = prevAllow
    }
  })
})
