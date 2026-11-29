/**
 * Provider-side contracts: cost estimation, failure classification, the
 * never-succeed-without-an-image rule, and the route's quota/idempotency
 * behaviour. The live provider diagnosis itself is in
 * `src/lib/content/image-provider-diagnosis.md` (probes are not repeated here).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import {
  imageFailureCategory,
  imageFailureReason,
  imageRegenerationOutcome,
} from '@/lib/content/image-failure'
import { estimateImageCost, imagePromptHash, resolveImageModel } from '@/lib/content/image-usage'

const { getCurrentUserMock, getDbClientMock, fetchMock } = vi.hoisted(() => ({
  getCurrentUserMock: vi.fn(),
  getDbClientMock: vi.fn(),
  fetchMock: vi.fn(),
}))

vi.mock('@/lib/auth/current', () => ({ getCurrentUser: getCurrentUserMock }))
vi.mock('@/lib/store', () => ({ createScoutStore: vi.fn() }))
vi.mock('@/lib/db/provider', () => ({ getDbClient: getDbClientMock }))

import { POST as imagePost } from '@/app/api/content/intelligence/v2/daily-brief/image/route'

interface FakeResult {
  data: unknown[] | null
  error?: { message: string } | null
}

const USER = { rep: { id: 'rep-1', role: 'admin' }, organization: { id: 'org-1' }, authUserId: 'auth-1' }

function usageClient(reserve: FakeResult = { data: [{ outcome: 'reserved', reservation_id: 'r1', created_at: '2026-11-29T00:00:00Z', used: 1, limit: 20, existing_id: null }] }) {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const client = {
    provider: 'postgres' as const,
    raw: (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      let result: FakeResult
      if (sql.includes('content_image_daily_counters') && sql.includes('content_image_reservations')) result = reserve
      else if (sql.includes("status = 'released'")) result = { data: [{ used: 0 }] }
      else if (sql.includes("status = 'committed'")) result = { data: [{ id: 'r1' }] }
      else if (sql.includes('content_image_generation_logs')) result = { data: [{ id: 'log1' }] }
      else if (sql.includes('content_work_claim')) result = { data: [{ ok: true }] }
      else result = { data: [] }
      return Promise.resolve(result)
    },
  }
  return { client: client as unknown as DbClient, calls }
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return imagePost(new Request('http://localhost/api/content/intelligence/v2/daily-brief/image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }) as never)
}

function providerResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('OPENAI_API_KEY_IMAGE', 'sk-test-image')
  vi.stubEnv('OPENAI_API_KEY', 'sk-test-chat')
  getCurrentUserMock.mockResolvedValue(USER)
})

describe('image cost estimation', () => {
  const usage = {
    input_tokens: 10,
    input_tokens_details: { image_tokens: 0, text_tokens: 10 },
    output_tokens: 6358,
    output_tokens_details: { image_tokens: 6208, text_tokens: 150 },
  }

  it('estimates gpt-image-1.5 from the provider usage and marks it estimated', () => {
    const estimate = estimateImageCost('gpt-image-1.5', usage)
    expect(estimate.estimated).toBe(true)
    // 10 text-in @$5 + 150 text-out @$15 + 6208 image-out @$32, per 1M tokens.
    expect(estimate.costUsd).toBeCloseTo(0.200956, 6)
  })

  it('uses the gpt-image-1 rate card for gpt-image-1', () => {
    expect(estimateImageCost('gpt-image-1', usage).costUsd).toBeCloseTo(0.25062, 6)
  })

  it('returns null rather than a made-up number for an unknown model', () => {
    expect(estimateImageCost('some-future-model', usage)).toEqual({ costUsd: null, estimated: false })
  })

  it('returns null when the provider returns no usage', () => {
    expect(estimateImageCost('gpt-image-1.5', null)).toEqual({ costUsd: null, estimated: false })
    expect(estimateImageCost('gpt-image-1.5', undefined)).toEqual({ costUsd: null, estimated: false })
  })
})

describe('provider failure classification', () => {
  it('classifies the diagnosed 400 model error as unknown but keeps the provider message', () => {
    const message = "The model 'gpt-image-1' does not exist."
    expect(imageFailureCategory(400, message)).toBe('unknown')
    // The reason carries the provider's own explanation instead of a blank 502.
    expect(imageFailureReason(400, message)).toContain("The model 'gpt-image-1' does not exist.")
  })

  it('classifies auth, rate limit, provider, timeout and invalid response', () => {
    expect(imageFailureCategory(401)).toBe('auth')
    expect(imageFailureCategory(403)).toBe('auth')
    expect(imageFailureCategory(429)).toBe('rate_limit')
    expect(imageFailureCategory(503)).toBe('provider')
    expect(imageFailureCategory(504)).toBe('timeout')
    expect(imageFailureCategory(502)).toBe('invalid_response')
    expect(imageFailureCategory(null, 'Failed to fetch')).toBe('timeout')
  })

  it('never reports success unless a usable image came back', () => {
    expect(imageRegenerationOutcome(200, 'https://example.com/a.png').keepExisting).toBe(false)
    expect(imageRegenerationOutcome(200, null).keepExisting).toBe(true)
    expect(imageRegenerationOutcome(200, '').keepExisting).toBe(true)
    expect(imageRegenerationOutcome(400, 'https://example.com/a.png').keepExisting).toBe(true)
    expect(imageRegenerationOutcome(500, null).keepExisting).toBe(true)
  })
})

describe('model + limit resolution', () => {
  it('defaults to the model this account can actually use', () => {
    expect(resolveImageModel({} as NodeJS.ProcessEnv)).toBe('gpt-image-2.6-flare')
    expect(resolveImageModel({ OPENAI_IMAGE_MODEL: 'gpt-image-2.6-flare' } as NodeJS.ProcessEnv)).toBe('gpt-image-2.6-flare')
    expect(resolveImageModel({ OPENAI_IMAGE_MODEL: '   ' } as NodeJS.ProcessEnv)).toBe('gpt-image-2.6-flare')
  })
})

describe('image route quota + telemetry', () => {
  it('rejects an unauthenticated caller before touching the quota', async () => {
    getCurrentUserMock.mockResolvedValue(null)
    const res = await post({ prompt: 'hello' })
    expect(res.status).toBe(401)
    expect(getDbClientMock).not.toHaveBeenCalled()
  })

  it('rejects an empty or over-length prompt with 400', async () => {
    expect((await post({ prompt: '   ' })).status).toBe(400)
    const long = 'x'.repeat(4001)
    expect((await post({ prompt: long })).status).toBe(400)
  })

  it('returns a usable image, commits the slot and records an estimated cost', async () => {
    const { client, calls } = usageClient()
    getDbClientMock.mockResolvedValue(client)
    fetchMock.mockResolvedValue(providerResponse({ data: [{ b64_json: 'abc123' }], usage: { input_tokens: 10, input_tokens_details: { text_tokens: 10, image_tokens: 0 }, output_tokens: 100, output_tokens_details: { image_tokens: 90, text_tokens: 10 } } }))

    const res = await post({ prompt: 'a plain white square' })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ url: 'data:image/png;base64,abc123', model: 'gpt-image-2.6-flare' })

    const record = calls.find((c) => c.sql.includes('content_image_generation_logs'))
    expect(record?.params).toContain('gpt-image-2.6-flare')
    expect(record?.params).toContain('succeeded')
    expect(record?.params).toContain(imagePromptHash('a plain white square'))
    expect(JSON.stringify(record?.params)).not.toContain('a plain white square')
    expect(calls.some((c) => c.sql.includes("status = 'committed'"))).toBe(true)
  })

  it('releases the slot and reports the provider reason on a 400 model error', async () => {
    const { client, calls } = usageClient()
    getDbClientMock.mockResolvedValue(client)
    fetchMock.mockResolvedValue(providerResponse({ error: { message: "The model 'gpt-image-1' does not exist." } }, 400))

    const res = await post({ prompt: 'hello' })
    expect(res.status).toBe(502)
    const body = await res.json()
    expect(body.error).toContain("The model 'gpt-image-1' does not exist.")
    expect(calls.some((c) => c.sql.includes("status = 'released'"))).toBe(true)
    const record = calls.find((c) => c.sql.includes('content_image_generation_logs'))
    expect(record?.params).toContain('failed')
  })

  it('never reports success when a 200 response carries no image', async () => {
    const { client, calls } = usageClient()
    getDbClientMock.mockResolvedValue(client)
    fetchMock.mockResolvedValue(providerResponse({ data: [] }))

    const res = await post({ prompt: 'hello' })
    expect(res.status).toBe(502)
    expect(calls.some((c) => c.sql.includes("status = 'released'"))).toBe(true)
  })

  it('returns 429 with the quota when the organization is at its limit', async () => {
    const { client } = usageClient({ data: [{ outcome: 'exhausted', reservation_id: null, created_at: null, used: 20, limit: 20, existing_id: null }] })
    getDbClientMock.mockResolvedValue(client)

    const res = await post({ prompt: 'hello' })
    expect(res.status).toBe(429)
    await expect(res.json()).resolves.toMatchObject({ used: 20, limit: 20, remaining: 0 })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns 409 for a repeated idempotency key without calling the provider', async () => {
    const { client } = usageClient({ data: [{ outcome: 'duplicate', reservation_id: null, created_at: null, used: 1, limit: 20, existing_id: 'r0' }] })
    getDbClientMock.mockResolvedValue(client)

    const res = await post({ prompt: 'hello', idempotencyKey: 'k' }, { 'Idempotency-Key': 'k' })
    expect(res.status).toBe(409)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns 503 when no image key is configured, without holding a slot', async () => {
    vi.stubEnv('OPENAI_API_KEY_IMAGE', '')
    vi.stubEnv('OPENAI_API_KEY', '')

    const res = await post({ prompt: 'hello' })
    expect(res.status).toBe(503)
    expect(getDbClientMock).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
