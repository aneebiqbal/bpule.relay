import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'
import { canOpenLead, repInScope, resolveOperationalScope } from '@/lib/operations/scope'
import { createAssignedTask } from '@/lib/tasks/assigned-tasks'

/**
 * Communication audit — rep weak-message flags + manager review.
 *
 * One flag per message (unique `organization_id, message_id`), so a retried
 * flag is a no-op rather than a second row. A manager approves a better
 * alternative and records concise coaching feedback; the first approval with a
 * note opens ONE idempotent REVIEW task through the canonical task writer, so
 * this connects to the existing coaching surface instead of inventing another.
 *
 * Human preference and recorded business outcome are kept apart: a flag is
 * always HUMAN_PREFERENCE, and the manager queue derives the real won/lost
 * outcome from `leads.status` without ever writing it into the feedback row.
 */
export const FEEDBACK_SIGNAL_TYPES = ['HUMAN_PREFERENCE', 'BUSINESS_OUTCOME'] as const
export type FeedbackSignalType = (typeof FEEDBACK_SIGNAL_TYPES)[number]

export const FEEDBACK_STATUSES = ['OPEN', 'APPROVED', 'DISMISSED'] as const
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number]

export const WEAK_REASON_MAX = 280
export const APPROVED_TEXT_MAX = 4000
export const COACHING_NOTE_MAX = 2000

export interface MessageFeedbackRow {
  id: string
  organization_id: string
  message_id: string
  lead_id: string
  rep_id: string
  signal_type: FeedbackSignalType
  reason: string
  status: FeedbackStatus
  approved_text: string | null
  coaching_note: string | null
  reviewed_by: string | null
  created_at: string
  reviewed_at: string | null
}

export type FeedbackResult =
  | { ok: true; created: boolean; feedback: MessageFeedbackRow; coaching: CoachingLink | null }
  | { ok: false; status: 403 | 404 | 400; error: string }

export interface CoachingLink {
  taskId: string
  created: boolean
}

export interface ManagerFeedbackItem {
  id: string
  leadId: string
  messageId: string
  repId: string
  repName: string
  leadCompany: string
  messageType: string
  messageSnippet: string
  reason: string
  signalType: FeedbackSignalType
  status: FeedbackStatus
  approvedText: string | null
  coachingNote: string | null
  reviewedBy: string | null
  createdAt: string
  reviewedAt: string | null
  /** Recorded business outcome, derived separately — never stored as feedback. */
  businessOutcome: 'won' | 'lost' | 'replied' | 'open'
}

/** Real won/lost/replied result from lead status. Never inferred from a flag. */
export function deriveBusinessOutcome(leadStatus: string | null | undefined): ManagerFeedbackItem['businessOutcome'] {
  if (leadStatus === 'won') return 'won'
  if (leadStatus === 'lost' || leadStatus === 'dead' || leadStatus === 'no') return 'lost'
  if (leadStatus === 'replied') return 'replied'
  return 'open'
}

function clip(text: string, max: number): string {
  const trimmed = text.trim().replace(/\s+/g, ' ')
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed
}

function isManagerLike(auth: AuthContext): boolean {
  return auth.isManager || auth.isAdmin || auth.isOwner
}

function parseTime(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function rowToFeedback(row: Record<string, unknown>): MessageFeedbackRow {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    message_id: String(row.message_id),
    lead_id: String(row.lead_id),
    rep_id: String(row.rep_id),
    signal_type: (row.signal_type as FeedbackSignalType) ?? 'HUMAN_PREFERENCE',
    reason: String(row.reason ?? ''),
    status: (row.status as FeedbackStatus) ?? 'OPEN',
    approved_text: (row.approved_text as string | null) ?? null,
    coaching_note: (row.coaching_note as string | null) ?? null,
    reviewed_by: (row.reviewed_by as string | null) ?? null,
    created_at: parseTime(row.created_at) ?? new Date(0).toISOString(),
    reviewed_at: parseTime(row.reviewed_at),
  }
}

/**
 * A rep (or a manager acting on the rep's message) flags one generated/sent
 * outbound message as weak. Idempotent per message: the first call creates the
 * flag, a repeat returns the stored row with `created: false`.
 */
export async function flagWeakMessage(
  client: DbClient,
  auth: AuthContext,
  input: { leadId: string; messageId: string; reason: string },
): Promise<FeedbackResult> {
  const reason = clip(input.reason, WEAK_REASON_MAX)
  if (!reason) return { ok: false, status: 400, error: 'A short reason is required.' }

  const messageRes = await client
    .from('messages')
    .select('id, organization_id, lead_id, rep_id, type, direction, draft_text, sent_text')
    .eq('id', input.messageId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (messageRes.error) return { ok: false, status: 404, error: 'Message not found.' }
  const message = messageRes.data as Record<string, unknown> | null
  if (!message || message.lead_id !== input.leadId) return { ok: false, status: 404, error: 'Message not found.' }
  if (message.direction === 'inbound' || (!message.draft_text && !message.sent_text)) {
    return { ok: false, status: 400, error: 'Only a generated or sent outbound message can be flagged.' }
  }
  const ownerRepId = (message.rep_id as string | null) ?? null
  if (ownerRepId !== auth.repId && !isManagerLike(auth)) {
    return { ok: false, status: 403, error: 'You can only flag your own message.' }
  }

  const existingRes = await client
    .from('message_feedback')
    .select('id, organization_id, message_id, lead_id, rep_id, signal_type, reason, status, approved_text, coaching_note, reviewed_by, created_at, reviewed_at')
    .eq('organization_id', auth.orgId)
    .eq('message_id', input.messageId)
    .maybeSingle()
  if (existingRes.error) return { ok: false, status: 404, error: 'Message not found.' }
  if (existingRes.data) {
    return { ok: true, created: false, feedback: rowToFeedback(existingRes.data as Record<string, unknown>), coaching: null }
  }

  const insertRes = await client
    .from('message_feedback')
    .insert({
      organization_id: auth.orgId,
      message_id: input.messageId,
      lead_id: input.leadId,
      rep_id: ownerRepId ?? auth.repId,
      signal_type: 'HUMAN_PREFERENCE',
      reason,
      status: 'OPEN',
    })
    .select('id, organization_id, message_id, lead_id, rep_id, signal_type, reason, status, approved_text, coaching_note, reviewed_by, created_at, reviewed_at')
    .single()
  if (insertRes.error || !insertRes.data) return { ok: false, status: 400, error: 'Could not record the flag.' }
  return { ok: true, created: true, feedback: rowToFeedback(insertRes.data as Record<string, unknown>), coaching: null }
}

/**
 * Manager review: approve a better alternative (with optional coaching note) or
 * dismiss the flag. Manager/admin/owner only, and only inside their canonical
 * team scope. The first approval with a note opens one idempotent REVIEW task.
 */
export async function reviewFeedback(
  client: DbClient,
  auth: AuthContext,
  input: {
    feedbackId: string
    leadId?: string | null
    action: 'approve' | 'dismiss'
    approvedText?: string
    coachingNote?: string
  },
): Promise<FeedbackResult> {
  if (!isManagerLike(auth)) return { ok: false, status: 403, error: 'Manager review only.' }

  const feedbackRes = await client
    .from('message_feedback')
    .select('id, organization_id, message_id, lead_id, rep_id, signal_type, reason, status, approved_text, coaching_note, reviewed_by, created_at, reviewed_at')
    .eq('id', input.feedbackId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (feedbackRes.error || !feedbackRes.data) return { ok: false, status: 404, error: 'Feedback not found.' }
  const feedback = feedbackRes.data as Record<string, unknown>
  if (input.leadId && feedback.lead_id !== input.leadId) {
    return { ok: false, status: 404, error: 'Feedback not found.' }
  }

  const messageRes = await client
    .from('messages')
    .select('id, organization_id, lead_id, rep_id')
    .eq('id', feedback.message_id)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (messageRes.error || !messageRes.data) return { ok: false, status: 404, error: 'Message not found.' }
  const message = messageRes.data as Record<string, unknown>

  const scope = await resolveOperationalScope(client, auth)
  if (!repInScope(scope, String(message.rep_id))) {
    return { ok: false, status: 403, error: 'Rep outside your team scope.' }
  }

  const approvedText = input.action === 'approve' ? clip(input.approvedText ?? '', APPROVED_TEXT_MAX) : null
  if (input.action === 'approve' && !approvedText) {
    return { ok: false, status: 400, error: 'An approved alternative is required.' }
  }
  const coachingNote = input.coachingNote ? clip(input.coachingNote, COACHING_NOTE_MAX) : null

  const updateRes = await client
    .from('message_feedback')
    .update({
      status: input.action === 'approve' ? 'APPROVED' : 'DISMISSED',
      approved_text: approvedText,
      coaching_note: coachingNote,
      reviewed_by: auth.repId,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', input.feedbackId)
    .eq('organization_id', auth.orgId)
    .select('id, organization_id, message_id, lead_id, rep_id, signal_type, reason, status, approved_text, coaching_note, reviewed_by, created_at, reviewed_at')
    .single()
  if (updateRes.error || !updateRes.data) return { ok: false, status: 400, error: 'Could not record the review.' }

  // Coaching is a consequence of the review, never a second write that can
  // fail it. Best-effort and idempotent per message.
  let coaching: CoachingLink | null = null
  if (input.action === 'approve' && coachingNote) {
    try {
      coaching = await openMessageCoachingTask(client, auth, message, coachingNote)
    } catch (error) {
      console.error('[feedback] coaching task failed', error instanceof Error ? error.message : error)
    }
  }

  return {
    ok: true,
    created: true,
    feedback: rowToFeedback(updateRes.data as Record<string, unknown>),
    coaching,
  }
}

/** One REVIEW task per weak message, through the canonical task writer. */
async function openMessageCoachingTask(
  client: DbClient,
  auth: AuthContext,
  message: Record<string, unknown>,
  note: string,
): Promise<CoachingLink> {
  const messageId = String(message.id)
  const repId = String(message.rep_id)
  const existing = await client
    .from('assigned_tasks')
    .select('id')
    .eq('organization_id', auth.orgId)
    .eq('assignee_rep_id', repId)
    .eq('kind', 'REVIEW')
    .eq('title', coachingTaskTitle(messageId))
    .in('status', ['OPEN', 'IN_PROGRESS', 'WAITING'])
    .maybeSingle()
  if (existing.data) return { taskId: String(existing.data.id), created: false }

  const task = await createAssignedTask(client, auth, {
    assigneeRepId: repId,
    kind: 'REVIEW',
    title: coachingTaskTitle(messageId),
    description: note,
    leadId: message.lead_id ? String(message.lead_id) : null,
  })
  return { taskId: task.id, created: true }
}

function coachingTaskTitle(messageId: string): string {
  return `Coach — weak outreach message ${messageId}`
}

/** Feedback for one lead, scoped by Lead 360 (owner, manager of owner, admin). */
export async function listLeadFeedback(
  client: DbClient,
  auth: AuthContext,
  leadId: string,
): Promise<MessageFeedbackRow[]> {
  const leadRes = await client
    .from('leads')
    .select('id, organization_id, owner_rep_id')
    .eq('id', leadId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (leadRes.error || !leadRes.data) return []
  const scope = await resolveOperationalScope(client, auth)
  const lead = leadRes.data as { id: string; organization_id: string; owner_rep_id: string | null }
  if (!canOpenLead(auth, scope, { organizationId: lead.organization_id, ownerRepId: lead.owner_rep_id })) {
    return []
  }

  const res = await client
    .from('message_feedback')
    .select('id, organization_id, message_id, lead_id, rep_id, signal_type, reason, status, approved_text, coaching_note, reviewed_by, created_at, reviewed_at')
    .eq('organization_id', auth.orgId)
    .eq('lead_id', leadId)
    .order('created_at', { ascending: false })
    .limit(200)
  if (res.error) return []
  return ((res.data ?? []) as Array<Record<string, unknown>>).map(rowToFeedback)
}

/**
 * Manager queue across the canonical team scope. Returns every flag (any
 * status) with the rep name, message snippet and the real business outcome
 * attached as a separate field.
 */
export async function listManagerFeedback(
  client: DbClient,
  auth: AuthContext,
): Promise<ManagerFeedbackItem[]> {
  if (!isManagerLike(auth)) return []
  const scope = await resolveOperationalScope(client, auth)

  let query = client
    .from('message_feedback')
    .select('id, message_id, lead_id, rep_id, signal_type, reason, status, approved_text, coaching_note, reviewed_by, created_at, reviewed_at')
    .eq('organization_id', auth.orgId)
    .order('created_at', { ascending: false })
    .limit(200)
  if (scope.repIds !== null) query = query.in('rep_id', scope.repIds)
  const feedbackRes = await query
  if (feedbackRes.error) throw feedbackRes.error
  const rows = (feedbackRes.data ?? []) as Array<Record<string, unknown>>
  if (rows.length === 0) return []

  const messageIds = [...new Set(rows.map((row) => String(row.message_id)))]
  const leadIds = [...new Set(rows.map((row) => String(row.lead_id)))]
  const repIds = [...new Set(rows.map((row) => String(row.rep_id)))]

  const [messageRes, leadRes, repRes] = await Promise.all([
    client.from('messages').select('id, type, draft_text, sent_text').eq('organization_id', auth.orgId).in('id', messageIds).limit(500),
    client.from('leads').select('id, company, status').eq('organization_id', auth.orgId).in('id', leadIds).limit(500),
    client.from('reps').select('id, name').eq('organization_id', auth.orgId).in('id', repIds).limit(500),
  ])
  if (messageRes.error) throw messageRes.error
  if (leadRes.error) throw leadRes.error
  if (repRes.error) throw repRes.error

  const messageById = new Map(((messageRes.data ?? []) as Array<Record<string, unknown>>).map((row) => [String(row.id), row]))
  const leadById = new Map(((leadRes.data ?? []) as Array<Record<string, unknown>>).map((row) => [String(row.id), row]))
  const repNameById = new Map(((repRes.data ?? []) as Array<Record<string, unknown>>).map((row) => [String(row.id), String(row.name ?? '')]))

  return rows.map((row) => {
    const message = messageById.get(String(row.message_id))
    const lead = leadById.get(String(row.lead_id))
    const body = String(message?.sent_text ?? message?.draft_text ?? '')
    return {
      id: String(row.id),
      leadId: String(row.lead_id),
      messageId: String(row.message_id),
      repId: String(row.rep_id),
      repName: repNameById.get(String(row.rep_id)) ?? 'Unknown rep',
      leadCompany: String(lead?.company ?? ''),
      messageType: String(message?.type ?? ''),
      messageSnippet: clip(body, 280),
      reason: String(row.reason ?? ''),
      signalType: (row.signal_type as FeedbackSignalType) ?? 'HUMAN_PREFERENCE',
      status: (row.status as FeedbackStatus) ?? 'OPEN',
      approvedText: (row.approved_text as string | null) ?? null,
      coachingNote: (row.coaching_note as string | null) ?? null,
      reviewedBy: (row.reviewed_by as string | null) ?? null,
      createdAt: parseTime(row.created_at) ?? new Date(0).toISOString(),
      reviewedAt: parseTime(row.reviewed_at),
      businessOutcome: deriveBusinessOutcome(lead?.status as string | null ?? null),
    }
  })
}
