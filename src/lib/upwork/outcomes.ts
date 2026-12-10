/**
 * Outcome recording for the Upwork lifecycle.
 *
 * One canonical map from a lifecycle transition to the timestamp it sets, the
 * action-ledger event it emits and whether pending follow-ups are cancelled.
 * The PATCH route and the tests read this same table, so a status can never
 * record the wrong timestamp or emit the wrong outcome.
 */
import type { UpworkJobStatus } from '@/lib/domain/types'

export type UpworkOutcomeStatus = 'CLIENT_REPLIED' | 'INTERVIEW' | 'WON' | 'LOST'

export interface UpworkOutcomeRecording {
  status: UpworkOutcomeStatus
  timestampField: 'firstReplyAt' | 'interviewAt' | 'wonAt' | 'lostAt'
  eventType: 'UPWORK_CLIENT_REPLIED' | 'UPWORK_INTERVIEW' | 'UPWORK_WON' | 'UPWORK_LOST'
  /** A reply, interview or close means no further follow-up is owed. */
  cancelFollowUps: boolean
}

export const UPWORK_OUTCOME_RECORDING: Record<UpworkOutcomeStatus, UpworkOutcomeRecording> = {
  CLIENT_REPLIED: { status: 'CLIENT_REPLIED', timestampField: 'firstReplyAt', eventType: 'UPWORK_CLIENT_REPLIED', cancelFollowUps: true },
  INTERVIEW: { status: 'INTERVIEW', timestampField: 'interviewAt', eventType: 'UPWORK_INTERVIEW', cancelFollowUps: false },
  WON: { status: 'WON', timestampField: 'wonAt', eventType: 'UPWORK_WON', cancelFollowUps: true },
  LOST: { status: 'LOST', timestampField: 'lostAt', eventType: 'UPWORK_LOST', cancelFollowUps: true },
}

export function upworkOutcomeRecording(to: UpworkJobStatus): UpworkOutcomeRecording | null {
  return UPWORK_OUTCOME_RECORDING[to as UpworkOutcomeStatus] ?? null
}

/** True when the application already carries a timestamp for this outcome. */
export function alreadyRecorded(application: { firstReplyAt?: string | null; interviewAt?: string | null; wonAt?: string | null; lostAt?: string | null } | null, recording: UpworkOutcomeRecording): boolean {
  if (!application) return false
  return Boolean(application[recording.timestampField])
}
