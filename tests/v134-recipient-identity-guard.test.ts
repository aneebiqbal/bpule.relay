import { describe, expect, it } from 'vitest'
import {
  correctRecipientGreeting,
  recipientFirstName,
  validateRecipientGreeting,
} from '@/lib/identity/greeting'
import { normalizeGreeting } from '@/lib/prospect/connection-note'

/**
 * V13.4 production identity incident: the historical root cause was a style card
 * storing the sender's first name, so writers produced "Hi Dawood Pieter" to a
 * recipient named Pieter. These cases pin the deterministic guard that every
 * outbound surface now runs.
 */
describe('correctRecipientGreeting', () => {
  it('corrects a sender-name greeting using the recipient identity only', () => {
    const result = correctRecipientGreeting('Hi Dawood Pieter, i build web and API products.', { fullName: 'Pieter' })
    expect(result.text).toBe('Hi Pieter, i build web and API products.')
    expect(result.action).toBe('corrected')
    expect(result.reason).toBe('wrong_recipient_name')
  })

  it('corrects a bare sender-name greeting', () => {
    expect(correctRecipientGreeting('Hi Dawood, hope this helps', { fullName: 'Pieter' }).text)
      .toBe('Hi Pieter, hope this helps')
  })

  it('keeps a valid recipient greeting unchanged', () => {
    const result = correctRecipientGreeting('Hi Pieter, nice to meet you', { fullName: 'Pieter Vanden' })
    expect(result.text).toBe('Hi Pieter, nice to meet you')
    expect(result.action).toBe('ok')
  })

  it('does not reject a shared sender/recipient first name', () => {
    const result = correctRecipientGreeting('Hi Dawood, thanks for the reply', { fullName: 'Dawood Raza' })
    expect(result.text).toBe('Hi Dawood, thanks for the reply')
    expect(result.action).toBe('ok')
    expect(result.reason).toBe('ok')
  })

  it('keeps addressee-word greetings', () => {
    const result = correctRecipientGreeting('Hey team, thanks for the note', { fullName: 'Pieter' })
    expect(result.text).toBe('Hey team, thanks for the note')
    expect(result.action).toBe('ok')
    expect(result.reason).toBe('non_name_addressee')
  })

  it('passes a named greeting through when the recipient identity is unknown (never fabricates, never guesses)', () => {
    const result = correctRecipientGreeting('Hi Dawood, hope this helps', { fullName: null })
    expect(result.text).toBe('Hi Dawood, hope this helps')
    expect(result.action).toBe('ok')
    expect(result.reason).toBe('recipient_name_unknown')
  })

  it('resolves compound recipient names', () => {
    expect(recipientFirstName('Jean-Luc Picard')).toBe('Jean-Luc')
    const result = correctRecipientGreeting('Hi Jean-Luc, enjoyed your note', { fullName: 'Jean-Luc Picard' })
    expect(result.text).toBe('Hi Jean-Luc, enjoyed your note')
    expect(result.action).toBe('ok')
  })

  it('corrects a wrong name to a compound recipient first name', () => {
    const result = correctRecipientGreeting('Hi Pierre, enjoyed your note', { fullName: 'Jean-Luc Picard' })
    expect(result.text).toBe('Hi Jean-Luc, enjoyed your note')
    expect(result.action).toBe('corrected')
  })

  it('never rewrites a name elsewhere in the body', () => {
    const result = correctRecipientGreeting("Hi Dawood, I enjoyed Pieter's post on multi-region clusters", { fullName: 'Pieter' })
    expect(result.text).toBe("Hi Pieter, I enjoyed Pieter's post on multi-region clusters")
  })

  it('treats an initial as an ambiguous recipient name', () => {
    expect(recipientFirstName('J. Smith')).toBeNull()
    const result = correctRecipientGreeting('Hi J., thanks for the note', { fullName: 'J. Smith' })
    expect(result.action).toBe('ok')
    expect(result.reason).toBe('recipient_name_unknown')
  })
})

describe('normalizeGreeting wrong-name guard', () => {
  it('corrects "Hi Dawood Pieter" for recipient Pieter', () => {
    expect(normalizeGreeting('Hi Dawood Pieter, i build web and API products.', 'Pieter'))
      .toBe('Hi Pieter, i build web and API products.')
  })

  it('still reduces a correct full-name greeting to the first name', () => {
    expect(normalizeGreeting('Hi Sarah Chen, saw your work on Rails.', 'Sarah Chen'))
      .toBe('Hi Sarah, saw your work on Rails.')
  })

  it('still replaces "Hi there" with the recipient first name', () => {
    expect(normalizeGreeting('Hi there, saw your profile.', 'Sarah Chen'))
      .toBe('Hi Sarah, saw your profile.')
  })
})

describe('validateRecipientGreeting shared-name acceptance', () => {
  it('accepts a greeting that matches the recipient first name exactly', () => {
    expect(validateRecipientGreeting('Hi Dawood, thanks', { fullName: 'Dawood Raza' }).ok).toBe(true)
  })

  it('rejects a greeting naming a different person', () => {
    const result = validateRecipientGreeting('Hi Dawood, thanks', { fullName: 'Pieter Vanden' })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('wrong_recipient_name')
  })
})
