import { describe, expect, it } from 'vitest'
import { sendIdempotencyKey } from '@/components/conversation/lead-conversation'

/**
 * Regression: the logged-send idempotency key used to be
 * `${leadId}:${draft.updatedAt ?? 'manual'}:${text.length}`. Two different
 * messages of the same length from one lead therefore shared a key, so the
 * second send was treated as a retry and its text was never recorded — the rep
 * saw the optimistic turn, then the old message.
 */
describe('sendIdempotencyKey', () => {
  const lead = '10000000-0000-0000-0000-0000000000aa'

  it('keys on content, so two different same-length messages do not collide', () => {
    const a = sendIdempotencyKey(lead, undefined, 'Send certification 1797160589310')
    const b = sendIdempotencyKey(lead, undefined, 'Send certification 1797160550798')
    expect(a).not.toBe(b)
  })

  it('is stable for the same text, so a genuine double-submit is deduped', () => {
    expect(sendIdempotencyKey(lead, undefined, 'Thanks for connecting today')).toBe(
      sendIdempotencyKey(lead, undefined, 'Thanks for connecting today'),
    )
  })

  it('keeps a draft-scoped key distinct from a manual one', () => {
    const manual = sendIdempotencyKey(lead, undefined, 'Same text')
    const drafted = sendIdempotencyKey(lead, '2026-12-13T00:00:00.000Z', 'Same text')
    expect(manual).not.toBe(drafted)
  })
})
