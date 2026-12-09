import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'

/**
 * Immutable review history for the V13 communication audit.
 *
 * `message_feedback` is a single mutable row per message, so a second review
 * overwrites `approved_text`, `coaching_note` and `reviewed_by`. Every review
 * transition is appended here first, through `recordFeedbackReview`, which the
 * manager-review path in `src/lib/relay/feedback.ts` calls before it mutates the
 * latest-state row. The table has no update/delete policy, so the history cannot
 * be rewritten even though the current state can.
 *
 * Human preference only: nothing here records a won/lost outcome. Those stay on
 * leads/conversation_states and are derived separately.
 */
export const FEEDBACK_REVIEW_ACTIONS = ['APPROVED', 'DISMISSED'] as const
export type FeedbackReviewAction = (typeof FEEDBACK_REVIEW_ACTIONS)[number]

export interface MessageFeedbackReviewRow {
  id: string
  organization_id: string
  feedback_id: string
  action: FeedbackReviewAction
  approved_text: string | null
  coaching_note: string | null
  actor_id: string | null
  created_at: string
}

const COLUMNS =
  'id, organization_id, feedback_id, action, approved_text, coaching_note, actor_id, created_at'

function parseTime(value: unknown): string {
  if (typeof value !== 'string' || !value) return new Date(0).toISOString()
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : new Date(0).toISOString()
}

function rowToReview(row: Record<string, unknown>): MessageFeedbackReviewRow {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    feedback_id: String(row.feedback_id),
    action: (row.action as FeedbackReviewAction) ?? 'APPROVED',
    approved_text: (row.approved_text as string | null) ?? null,
    coaching_note: (row.coaching_note as string | null) ?? null,
    actor_id: (row.actor_id as string | null) ?? null,
    created_at: parseTime(row.created_at),
  }
}

/**
 * Append one review event. Call before the `message_feedback` update so a failed
 * audit write aborts the review instead of leaving an unaudited decision.
 * Returns null when the append was rejected (RLS or a database error); the
 * caller must treat that as a failed review.
 */
export async function recordFeedbackReview(
  client: DbClient,
  auth: AuthContext,
  input: {
    feedbackId: string
    action: FeedbackReviewAction
    approvedText?: string | null
    coachingNote?: string | null
  },
): Promise<MessageFeedbackReviewRow | null> {
  const { data, error } = await client
    .from('message_feedback_reviews')
    .insert({
      organization_id: auth.orgId,
      feedback_id: input.feedbackId,
      action: input.action,
      approved_text: input.approvedText ?? null,
      coaching_note: input.coachingNote ?? null,
      actor_id: auth.repId,
    })
    .select(COLUMNS)
    .single()
  if (error || !data) {
    console.error('[feedback-audit] review append failed', error?.message ?? 'no row returned')
    return null
  }
  return rowToReview(data as Record<string, unknown>)
}

/**
 * Review history for one feedback row, oldest first. Tenant-scoped by RLS; the
 * caller is responsible for the team-scope check that authorized the review
 * (the manager queue already applies `resolveOperationalScope`).
 */
export async function listFeedbackReviews(
  client: DbClient,
  auth: AuthContext,
  feedbackId: string,
): Promise<MessageFeedbackReviewRow[]> {
  const res = await client
    .from('message_feedback_reviews')
    .select(COLUMNS)
    .eq('organization_id', auth.orgId)
    .eq('feedback_id', feedbackId)
    .order('created_at', { ascending: true })
    .limit(200)
  if (res.error) {
    console.error('[feedback-audit] review read failed', res.error.message)
    return []
  }
  return ((res.data ?? []) as Array<Record<string, unknown>>).map(rowToReview)
}
