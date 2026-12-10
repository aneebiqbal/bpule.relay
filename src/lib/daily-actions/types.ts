/**
 * DailyAction — one ordered thing a person should do next.
 *
 * Pure projection over canonical facts. It reads the existing authorities
 * (Inbox, Tasks, Targets, Coverage, Readiness, Upwork) and never writes, never
 * counts independently and never asks a model for priority.
 */

import type { CommercialStage } from '@/lib/tasks/types'

export type DailyActionType =
  | 'INBOX_REPLY'
  | 'TASK'
  | 'FOLLOW_UP'
  | 'TARGET'
  | 'COVERAGE'
  | 'READINESS'
  | 'UPWORK'
  | 'OPPORTUNITY'

/** Deterministic urgency classes. Lower number = more urgent. */
export type DailyActionUrgency =
  | 'P0' // operational blocker
  | 'P1' // urgent conversation
  | 'P2' // overdue assigned work
  | 'P3' // due follow-up
  | 'P4' // coverage / readiness exception
  | 'P5' // target shortfall
  | 'P6' // optional opportunity

export type DailyActionSource =
  | 'Inbox'
  | 'Tasks'
  | 'Follow-ups'
  | 'Targets'
  | 'Coverage'
  | 'Readiness'
  | 'Upwork'
  | 'Opportunities'

/**
 * The Today commercial command-center order. Index + 1 is the stage; stage 1 is
 * the most valuable commercial work. This is the product contract, not a tuning
 * exercise. Raw outreach volume is never a stage.
 */
export const COMMERCIAL_STAGES = [
  'Direct meeting coordination',
  'Outstanding commitments',
  'Genuine commercial interest',
  'Unanswered actionable questions',
  'Active qualified opportunities',
  'Relevant Upwork opportunities',
  'Appropriate follow-ups',
  'Research / prospecting',
  'Coaching',
] as const

export interface DailyAction {
  /** Stable, deterministic id — the last sort key. */
  id: string
  type: DailyActionType
  urgency: DailyActionUrgency
  urgencyRank: number
  /**
   * Commercial value inside one urgency class (1..9, lower = first). Optional so
   * a hand-built action keeps the urgency/due/blocking/id contract; the Today
   * projection always sets it. See `commercialStageForTask`.
   */
  stage?: CommercialStage
  source: DailyActionSource
  /** Profile label, never a bare person name when it could be ambiguous. */
  profile: string
  channel: string
  subject: string
  /** Why it matters — the commercial reason, never a bare "Assigned by X". */
  reason: string
  /** What the BD should do next. */
  nextAction?: string
  /** The canonical evidence behind the task. */
  evidence?: string
  /** What must be ready before the BD acts. */
  preparation?: string
  /** The next commercial milestone this task moves toward. */
  nextMilestone?: string
  /** Measured start→completion minutes; null when the tooling has no measure. */
  preparationMinutes?: number | null
  /** Lead this task acts on, when one is linked — powers Record outcome. */
  leadId?: string | null
  /** Human age/remaining text, e.g. "22m ago" or "12 remaining". */
  age: string
  dueAt: string | null
  destination: string
  blocking: boolean
  owner: string
}

/**
 * Explicit ordering contract. The numbers are the contract; the labels are for
 * humans. Changing the order is a product decision, not a tuning exercise.
 */
export const URGENCY_RANK: Record<DailyActionUrgency, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
  P4: 4,
  P5: 5,
  P6: 6,
}

export function compareDailyActions(a: DailyAction, b: DailyAction): number {
  const byRank = a.urgencyRank - b.urgencyRank
  if (byRank !== 0) return byRank
  // Within one urgency class, commercial value decides: a meeting outranks a
  // routine task even when both are "normal". Actions without a stage
  // (hand-built fixtures) fall through to the original due/blocking/id order.
  const byStage = (a.stage ?? 99) - (b.stage ?? 99)
  if (byStage !== 0) return byStage
  // Soonest due first; undated after dated.
  const at = a.dueAt ? Date.parse(a.dueAt) : Number.POSITIVE_INFINITY
  const bt = b.dueAt ? Date.parse(b.dueAt) : Number.POSITIVE_INFINITY
  if (at !== bt) return at - bt
  // Blocking work before non-blocking work inside the same class.
  if (a.blocking !== b.blocking) return a.blocking ? -1 : 1
  // Deterministic tiebreak so the order never depends on input order.
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}
