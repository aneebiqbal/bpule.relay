import { describe, expect, it } from 'vitest'
import { sendIdempotencyKey } from '@/lib/conversation/canonical-message'

/**
 * Regression: the logged-send idempotency key used to be
 * `${leadId}:${draft.updatedAt ?? 'manual'}:${text.length}`. Two different
 * messages of the same length from one lead therefore shared a key, so the
 * second send was treated as a retry and its text was never recorded — the rep
 * saw the optimistic turn, then the old message.
 *
 * The key now identifies the compose action, so it must still collapse a retry
 * while separating a fresh compose.
 */
describe('sendIdempotencyKey', () => {
  const lead = '10000000-0000-0000-0000-0000000000aa'

  it('is stable for one compose, so a retry or double-submit is deduped', () => {
    expect(sendIdempotencyKey(lead, 'reply', 'compose-1')).toBe(sendIdempotencyKey(lead, 'reply', 'compose-1'))
  })

  it('separates two composes, so an intentional repeat is not swallowed as a retry', () => {
    expect(sendIdempotencyKey(lead, 'reply', 'compose-1')).not.toBe(sendIdempotencyKey(lead, 'reply', 'compose-2'))
  })

  it('separates intents, so the same text as a reply and a follow-up are distinct sends', () => {
    expect(sendIdempotencyKey(lead, 'reply', 'compose-1')).not.toBe(sendIdempotencyKey(lead, 'followup', 'compose-1'))
  })

  it('separates leads', () => {
    expect(sendIdempotencyKey(lead, 'reply', 'compose-1')).not.toBe(
      sendIdempotencyKey('10000000-0000-0000-0000-0000000000bb', 'reply', 'compose-1'),
    )
  })
})
