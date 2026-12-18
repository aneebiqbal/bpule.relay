import { describe, expect, it } from 'vitest'
import { classifySendDisposition, toDraftEditDisposition } from '@/lib/relay/edit-learning'

describe('classifySendDisposition', () => {
  it('reports SENT_UNCHANGED when the sent text matches the draft', () => {
    expect(classifySendDisposition('Hi Sarah, quick note.', 'Hi Sarah, quick note.')).toBe('SENT_UNCHANGED')
  })

  it('reports SENT_UNCHANGED when there was no original draft text', () => {
    expect(classifySendDisposition(null, 'Anything at all.')).toBe('SENT_UNCHANGED')
  })

  it('distinguishes light and heavy edits deterministically', () => {
    expect(classifySendDisposition('Hi Sarah, quick note.', 'Hi Sarah, a quick note this week.')).toBe('LIGHT_EDIT')
    const longOriginal = 'Hi Sarah, I run Aneeb and we build web and mobile software products for teams, and we also operate our own internal tools, so we know what it takes to support software in production. Happy to share more about how we work if relevant. Best, Aneeb'
    expect(classifySendDisposition(longOriginal, 'Hi Sarah, quick note.')).toBe('HEAVY_EDIT')
  })

  it('reports REJECTED when the send was rejected', () => {
    expect(classifySendDisposition('original', 'different', true)).toBe('REJECTED')
  })
})

describe('toDraftEditDisposition', () => {
  it('maps the send-only SENT_UNCHANGED state onto the draft column value', () => {
    expect(toDraftEditDisposition('SENT_UNCHANGED')).toBe('UNCHANGED')
  })

  it('passes the values the draft column already accepts', () => {
    expect(toDraftEditDisposition('LIGHT_EDIT')).toBe('LIGHT_EDIT')
    expect(toDraftEditDisposition('HEAVY_EDIT')).toBe('HEAVY_EDIT')
    expect(toDraftEditDisposition('REJECTED')).toBe('REJECTED')
  })
})
