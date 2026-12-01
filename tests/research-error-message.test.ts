import { describe, expect, it } from 'vitest'
import { errorMessage } from '@/lib/content/research/errors'

describe('errorMessage', () => {
  it('passes Error messages through', () => {
    expect(errorMessage(new Error('provider down'))).toBe('provider down')
  })

  it('extracts the message from a plain DB error object', () => {
    expect(errorMessage({ message: 'insert failed', code: '23505', details: 'key', hint: 'none' })).toBe('insert failed')
  })

  it('never renders a plain object as "[object Object]"', () => {
    const message = errorMessage({ code: 'PROVIDER_RATE_LIMIT', detail: '429' })
    expect(message).not.toContain('[object Object]')
    expect(message).toContain('PROVIDER_RATE_LIMIT')
  })

  it('passes strings through and falls back for empty values', () => {
    expect(errorMessage('boom')).toBe('boom')
    expect(errorMessage(null)).toBe('research failed')
    expect(errorMessage(undefined, 'nope')).toBe('nope')
  })

  it('handles circular objects', () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(errorMessage(circular)).toBe('research failed')
  })
})
