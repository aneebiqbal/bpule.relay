import { describe, expect, it } from 'vitest'
import { normalizeRecipientList } from '@/lib/email/contact-points'

describe('normalizeRecipientList', () => {
  it('normalizes arrays and separator strings to unique lowercase addresses', () => {
    const result = normalizeRecipientList(['Team@AcmeHealth.com', 'team@acmehealth.com', 'other@acmehealth.com'])
    expect(result.recipients).toEqual(['team@acmehealth.com', 'other@acmehealth.com'])
    expect(result.invalid).toEqual([])
  })

  it('splits comma and semicolon separated input', () => {
    const result = normalizeRecipientList('a@acme.com, b@acme.com; c@acme.com')
    expect(result.recipients).toEqual(['a@acme.com', 'b@acme.com', 'c@acme.com'])
  })

  it('separates invalid addresses instead of dropping or sending them', () => {
    const result = normalizeRecipientList('good@acme.com, not-an-email, also@bad')
    expect(result.recipients).toEqual(['good@acme.com'])
    expect(result.invalid).toEqual(['not-an-email', 'also@bad'])
  })

  it('ignores non-string values and empty input', () => {
    expect(normalizeRecipientList(null)).toEqual({ recipients: [], invalid: [] })
    expect(normalizeRecipientList(42)).toEqual({ recipients: [], invalid: [] })
    expect(normalizeRecipientList('')).toEqual({ recipients: [], invalid: [] })
  })
})
