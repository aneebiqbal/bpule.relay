import { describe, expect, it } from 'vitest'
import { researchErrorLabel } from '@/app/api/content/research/route'

describe('researchErrorLabel', () => {
  it('passes Error messages through', () => {
    expect(researchErrorLabel(new Error('provider rate limited'))).toBe('provider rate limited')
  })

  it('never renders a plain object as "[object Object]"', () => {
    const label = researchErrorLabel({ code: 'PROVIDER_RATE_LIMIT', detail: '429' })
    expect(label).not.toContain('[object Object]')
    expect(label).toContain('PROVIDER_RATE_LIMIT')
  })

  it('prefers an object message over a serialised blob', () => {
    expect(researchErrorLabel({ message: 'upstream timeout' })).toBe('upstream timeout')
  })

  it('falls back for primitives and circular objects', () => {
    expect(researchErrorLabel('boom')).toBe('boom')
    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(researchErrorLabel(circular)).toBe('research failed')
  })
})
