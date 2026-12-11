/**
 * Owner follow-ups — one canonical delivery path.
 *
 * A follow-up is an assigned task (`assigned_tasks`), so it lands in the
 * assignee's Today through the existing unified-task projection. This module
 * decides what the task says and posts it to the canonical task API; it never
 * opens a second task store.
 *
 * Relationship types stay distinct (V14.2): a talent relationship, a
 * partnership/referral channel or a channel preference is never written as a
 * confirmed sales deal. Only `opportunity` may read as commercial, and even
 * then it is qualified, not assumed.
 */
import type { CreateAssignedTaskInput } from '@/lib/tasks/assigned-tasks'
import type { UnifiedTaskPriority } from '@/lib/tasks/types'

export type FollowUpRelationship = 'opportunity' | 'talent' | 'partnership' | 'channel'

export const FOLLOWUP_RELATIONSHIPS: readonly FollowUpRelationship[] = [
  'opportunity',
  'talent',
  'partnership',
  'channel',
]

export const FOLLOWUP_RELATIONSHIP_LABELS: Record<FollowUpRelationship, string> = {
  opportunity: 'Commercial opportunity',
  talent: 'Talent relationship',
  partnership: 'Partnership / referral',
  channel: 'Channel preference',
}

const FOLLOWUP_PRIORITY: Record<FollowUpRelationship, UnifiedTaskPriority> = {
  opportunity: 'HIGH',
  talent: 'NORMAL',
  partnership: 'NORMAL',
  channel: 'NORMAL',
}

const FOLLOWUP_TITLE: Record<FollowUpRelationship, (company: string) => string> = {
  opportunity: (company) => `Follow up — ${company}`,
  talent: (company) => `Keep warm — ${company} (talent)`,
  partnership: (company) => `Nurture partnership — ${company}`,
  channel: (company) => `Follow up on preferred channel — ${company}`,
}

const FOLLOWUP_GUARD: Record<FollowUpRelationship, string> = {
  opportunity: 'Possible commercial opportunity. Qualify it; do not log revenue until the client confirms.',
  talent: 'Not a confirmed sales opportunity — record the outcome and keep the relationship warm.',
  partnership: 'Not a confirmed sales opportunity — this is a referral/channel relationship; record the outcome, not revenue.',
  channel: 'Not a confirmed sales opportunity — this is a channel preference; record the outcome, not revenue.',
}

export interface OwnerFollowUpInput {
  assigneeRepId: string
  company: string
  relationship: FollowUpRelationship
  note?: string | null
  dueAt?: string | null
  leadId?: string | null
  revenueIdentityId?: string | null
  priority?: UnifiedTaskPriority
  now?: Date | string
}

export interface OwnerFollowUpTask {
  assigneeRepId: string
  kind: 'FOLLOW_UP'
  title: string
  description: string
  priority: UnifiedTaskPriority
  dueAt: string
  leadId: string | null
  revenueIdentityId: string | null
  relationship: FollowUpRelationship
}

export function isFollowUpRelationship(value: unknown): value is FollowUpRelationship {
  return typeof value === 'string' && (FOLLOWUP_RELATIONSHIPS as readonly string[]).includes(value)
}

/**
 * The default due instant. `createAssignedTask` also defaults to +24h; keeping
 * the same rule here means the builder and the canonical writer agree when the
 * owner does not pick a date.
 */
export function resolveFollowUpDueAt(dueAt?: string | null, now: Date = new Date()): string {
  if (dueAt && !Number.isNaN(Date.parse(dueAt))) return new Date(dueAt).toISOString()
  return new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString()
}

/**
 * Pure task construction. Throws on a missing assignee/company so a follow-up
 * can never be created as anonymous or empty work.
 */
export function buildOwnerFollowUpTask(input: OwnerFollowUpInput): OwnerFollowUpTask {
  const company = input.company.trim()
  if (!input.assigneeRepId) throw new Error('A follow-up needs an assignee')
  if (!company) throw new Error('A follow-up needs a company or person')
  if (!isFollowUpRelationship(input.relationship)) {
    throw new Error('Unknown follow-up relationship')
  }

  const now = input.now != null ? new Date(input.now) : new Date()
  const label = FOLLOWUP_RELATIONSHIP_LABELS[input.relationship]
  const note = input.note?.trim()

  const description = [
    `Relationship: ${label}.`,
    note,
    FOLLOWUP_GUARD[input.relationship],
    `owner-followup:${input.relationship}`,
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n')

  return {
    assigneeRepId: input.assigneeRepId,
    kind: 'FOLLOW_UP',
    title: FOLLOWUP_TITLE[input.relationship](company),
    description,
    priority: input.priority ?? FOLLOWUP_PRIORITY[input.relationship],
    dueAt: resolveFollowUpDueAt(input.dueAt, now),
    leadId: input.leadId ?? null,
    revenueIdentityId: input.revenueIdentityId ?? null,
    relationship: input.relationship,
  }
}

/** The canonical create input, so the API route never reshapes the builder. */
export function toCreateAssignedTaskInput(task: OwnerFollowUpTask): CreateAssignedTaskInput {
  return {
    assigneeRepId: task.assigneeRepId,
    kind: task.kind,
    title: task.title,
    description: task.description,
    priority: task.priority,
    dueAt: task.dueAt,
    leadId: task.leadId,
    revenueIdentityId: task.revenueIdentityId,
  }
}

/**
 * Deliver through the canonical task API. The server route re-validates scope
 * and org membership; this function only guarantees the right body and surfaces
 * the server's error message.
 */
export async function submitOwnerFollowUp(
  input: OwnerFollowUpInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; task: OwnerFollowUpTask }> {
  const task = buildOwnerFollowUpTask(input)
  const res = await fetchImpl('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(toCreateAssignedTaskInput(task)),
  })
  const json = (await res.json().catch(() => ({}))) as { task?: { id?: string }; error?: string }
  if (!res.ok) throw new Error(json.error || 'Failed to create follow-up')
  return { id: json.task?.id ?? '', task }
}
