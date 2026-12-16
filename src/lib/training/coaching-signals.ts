import type { DbClient } from '@/lib/db/types'
import { FEEDBACK_CATEGORIES, type FeedbackCategory } from '@/lib/relay/feedback-categories'

/**
 * Quality → coaching lifecycle signals.
 *
 * Reads the canonical reviewed feedback and the REVIEW tasks the review writer
 * already opens. Nothing is invented: a flag with no task reads "not assigned",
 * and recurrence counts only confirmed (APPROVED) flags.
 */

export interface CoachingSignal {
  repId: string
  repName: string | null
  feedbackId: string
  messageId: string
  category: FeedbackCategory | null
  reason: string
  coachingNote: string | null
  approvedText: string | null
  reviewedAt: string | null
  leadId: string | null
  taskId: string | null
  taskStatus: string | null
  /** The curriculum exercise that addresses this category, when one is mapped. */
  exerciseId: string | null
  /** Confirmed flags in the same category for the same rep. */
  recurrence: number
}

/** One best-fit curriculum exercise per feedback category. */
const EXERCISE_BY_CATEGORY: Record<FeedbackCategory, string> = {
  wrong_identity: 'd3-e2',
  wrong_company: 'd2-e2',
  generic: 'd3-e2',
  poor_relevance: 'd2-e2',
  unsupported_claim: 'd4-e2',
  missed_opportunity: 'd4-e2',
  unnecessary_pitch: 'd3-e2',
  incorrect_tone: 'd4-e2',
  excessive_length: 'd3-e2',
  incorrect_next_action: 'd4-e3',
}

export function coachingExerciseFor(category: FeedbackCategory | null): string | null {
  return category ? EXERCISE_BY_CATEGORY[category] : null
}

export function loadCoachingSignals(client: DbClient, orgId: string): Promise<CoachingSignal[]> {
  return (async () => {
    const [feedbackRes, taskRes, repRes] = await Promise.all([
      client
        .from('message_feedback')
        .select('id, message_id, rep_id, category, reason, status, approved_text, coaching_note, reviewed_at, lead_id')
        .eq('organization_id', orgId)
        .eq('status', 'APPROVED')
        .order('reviewed_at', { ascending: false, nullsFirst: false })
        .limit(500),
      client
        .from('assigned_tasks')
        .select('id, assignee_rep_id, title, status, kind')
        .eq('organization_id', orgId)
        .eq('kind', 'REVIEW')
        .limit(500),
      client.from('reps').select('id, name').eq('organization_id', orgId).limit(200),
    ])
    if (feedbackRes.error || taskRes.error) return []

    const repNameById = new Map<string, string>()
    for (const row of (repRes.data ?? []) as Array<{ id: string; name: string }>) {
      repNameById.set(row.id, row.name)
    }

    // The review writer titles the task `Coach — weak outreach message <messageId>`.
    const taskByMessage = new Map<string, { id: string; status: string | null }>()
    for (const task of (taskRes.data ?? []) as Array<{ id: string; title: string; status: string | null }>) {
      const match = /weak outreach message (.+)$/.exec(task.title)
      if (match) taskByMessage.set(match[1], { id: String(task.id), status: task.status })
    }

    const rows = (feedbackRes.data ?? []) as Array<Record<string, unknown>>
    const recurrence = new Map<string, number>()
    for (const row of rows) {
      const repId = String(row.rep_id ?? '')
      const category = typeof row.category === 'string' && (FEEDBACK_CATEGORIES as readonly string[]).includes(row.category)
        ? (row.category as FeedbackCategory)
        : null
      if (!repId || !category) continue
      const key = `${repId}:${category}`
      recurrence.set(key, (recurrence.get(key) ?? 0) + 1)
    }

    return rows.map((row) => {
      const repId = String(row.rep_id ?? '')
      const category = typeof row.category === 'string' && (FEEDBACK_CATEGORIES as readonly string[]).includes(row.category)
        ? (row.category as FeedbackCategory)
        : null
      const messageId = String(row.message_id ?? '')
      const task = taskByMessage.get(messageId) ?? null
      return {
        repId,
        repName: repNameById.get(repId) ?? null,
        feedbackId: String(row.id),
        messageId,
        category,
        reason: String(row.reason ?? ''),
        coachingNote: (row.coaching_note as string | null) ?? null,
        approvedText: (row.approved_text as string | null) ?? null,
        reviewedAt: (row.reviewed_at as string | null) ?? null,
        leadId: (row.lead_id as string | null) ?? null,
        taskId: task?.id ?? null,
        taskStatus: task?.status ?? null,
        exerciseId: coachingExerciseFor(category),
        recurrence: repId && category ? recurrence.get(`${repId}:${category}`) ?? 1 : 1,
      }
    })
  })()
}
