/**
 * Feedback reason categories — the shared vocabulary of RELAY_V13.1_CONTRACT.md §2.
 *
 * Pure and dependency-free so the rep-facing control, the manager queue and the
 * learning hook all read one list. Agent 2's `learning.ts` uses the same values;
 * this module is the client-safe source (feedback.ts re-exports it).
 */
export const FEEDBACK_CATEGORIES = [
  'wrong_identity',
  'wrong_company',
  'generic',
  'poor_relevance',
  'unsupported_claim',
  'missed_opportunity',
  'unnecessary_pitch',
  'incorrect_tone',
  'excessive_length',
  'incorrect_next_action',
] as const

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  wrong_identity: 'Wrong identity / sender',
  wrong_company: 'Wrong company or contact',
  generic: 'Too generic',
  poor_relevance: 'Poor relevance',
  unsupported_claim: 'Unsupported claim',
  missed_opportunity: 'Missed opportunity',
  unnecessary_pitch: 'Unnecessary pitch',
  incorrect_tone: 'Incorrect tone',
  excessive_length: 'Too long',
  incorrect_next_action: 'Wrong next action',
}

export function isFeedbackCategory(value: unknown): value is FeedbackCategory {
  return typeof value === 'string' && (FEEDBACK_CATEGORIES as readonly string[]).includes(value)
}
