import { createHash } from 'node:crypto'

export interface DraftIdempotencyInput {
  organizationId: string
  repId: string
  jobId: string
  profileId: string
  proposalText: string
  screeningAnswers: unknown
}

/**
 * Stable key for one logical "Save draft".
 *
 * Keying the ledger event on the inserted version row made every retry a new
 * event, so a dropped response (the UI shows "Failed — Retry") credited the
 * draft twice. Hashing the save itself collapses a retry and still gives an
 * edited draft its own action.
 */
export function draftIdempotencyHash(input: DraftIdempotencyInput): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex')
}
