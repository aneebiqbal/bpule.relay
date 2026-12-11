import { describe, expect, it, vi } from 'vitest'

const { generateMock } = vi.hoisted(() => ({ generateMock: vi.fn() }))

vi.mock('@/lib/ai/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/runtime')>()
  return { ...actual, generate: generateMock }
})

import { extractUpworkJob } from '@/lib/upwork-v2'

/**
 * BUG-64 on the actual Upwork analyzer: the extraction prompt is clipped to
 * 10k chars, so the shared AI runtime cache must be salted with the FULL text.
 * Otherwise two job posts sharing a 10k prefix collide and an edit past the
 * clip silently serves the stale extraction.
 */
describe('Upwork analyzer cache key (BUG-64)', () => {
  it('salts the cache key with the full cleaned text, so a tail edit invalidates', async () => {
    generateMock.mockResolvedValue({
      data: {},
      trace: {},
      actualModel: 'mock',
      selectedModel: null,
      pricingUnknown: false,
    })
    const prefix = 'We are hiring. '.repeat(700) // > 10k characters
    await extractUpworkJob({ rawText: `${prefix} Tail says Kubernetes.` })
    await extractUpworkJob({ rawText: `${prefix} Tail says Terraform.` })

    const salts = generateMock.mock.calls.map((call) => call[0].cacheSalt)
    expect(salts).toHaveLength(2)
    expect(salts[0]).toBeTruthy()
    expect(salts[0]).not.toBe(salts[1])
  })

  it('produces the same salt for identical content, so repeats reuse', async () => {
    generateMock.mockClear()
    generateMock.mockResolvedValue({
      data: {},
      trace: {},
      actualModel: 'mock',
      selectedModel: null,
      pricingUnknown: false,
    })
    const text = 'We are hiring. '.repeat(700)
    await extractUpworkJob({ rawText: text })
    await extractUpworkJob({ rawText: text })
    const salts = generateMock.mock.calls.map((call) => call[0].cacheSalt)
    expect(salts[0]).toBe(salts[1])
  })
})
