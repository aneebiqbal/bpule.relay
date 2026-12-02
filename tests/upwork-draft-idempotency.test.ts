/**
 * BUG-50 — Save Draft must credit once per logical save.
 *
 * The ledger event was keyed on the newly-inserted version row, so a client
 * retry (dropped response → "Failed — Retry", reload, second tab) inserted a
 * second version AND a second UPWORK_PROPOSAL_PREPARED event, double-counting
 * the rep's actions. A save the UI reported as failed was already credited.
 */
import { describe, expect, it } from 'vitest'
import { draftIdempotencyHash } from '@/lib/upwork/draft-key'

const SAVE = {
  organizationId: 'org-1',
  repId: 'rep-1',
  jobId: 'job-1',
  profileId: 'profile-1',
  proposalText: 'I rebuilt a React checkout for a property SaaS.',
  screeningAnswers: [{ question: 'Availability?', answer: 'Immediate' }],
}

describe('draft idempotency key (BUG-50)', () => {
  it('is stable for the same logical save', () => {
    expect(draftIdempotencyHash(SAVE)).toBe(draftIdempotencyHash(SAVE))
  })

  it('changes when the draft is edited', () => {
    const edited = { ...SAVE, proposalText: `${SAVE.proposalText} Also AWS.` }
    expect(draftIdempotencyHash(edited)).not.toBe(draftIdempotencyHash(SAVE))
  })

  it('changes with the sender, so two profiles never share a credit', () => {
    expect(draftIdempotencyHash({ ...SAVE, profileId: 'profile-2' })).not.toBe(draftIdempotencyHash(SAVE))
  })

  it('changes with the screening answers', () => {
    const other = { ...SAVE, screeningAnswers: [{ question: 'Availability?', answer: 'Two weeks' }] }
    expect(draftIdempotencyHash(other)).not.toBe(draftIdempotencyHash(SAVE))
  })

  it('is a hex digest suitable for an idempotency key', () => {
    expect(draftIdempotencyHash(SAVE)).toMatch(/^[0-9a-f]{64}$/)
  })
})
