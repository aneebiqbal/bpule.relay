/** Unified task presentation contract — derived + assigned. */

/**
 * The Today commercial priority order, 1 = do it first. The numbers are the
 * product contract; the labels are for humans. `COMMERCIAL_STAGES` in
 * `daily-actions/types.ts` is the single label authority.
 */
export type CommercialStage = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9

/** What the inbound work actually is, so a reply can be ranked precisely. */
export type CommercialIntent = 'interest' | 'question' | 'opportunity' | 'commitment'

export type UnifiedTaskSource = 'DERIVED' | 'ASSIGNED'

export type UnifiedTaskKind =
  | 'REPLY'
  | 'FOLLOW_UP'
  | 'RESEARCH'
  | 'CONNECT'
  | 'SEND_MESSAGE'
  | 'PROPOSAL'
  | 'MEETING'
  | 'REVIEW'
  | 'ADMIN'
  | 'CUSTOM'

export type UnifiedTaskPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'CRITICAL'

export type UnifiedTaskStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING' | 'DONE' | 'CANCELLED'

/** How a reusable template regenerates work. NONE is a one-off shape. */
export type TaskRecurrence = 'NONE' | 'DAILY' | 'WEEKDAYS'

/** What a WAITING task is blocked on. */
export type UnifiedTaskWaitingOn = 'ADMIN' | 'REP' | 'CLIENT' | 'EXTERNAL'

export interface UnifiedTask {
  id: string
  source: UnifiedTaskSource
  kind: UnifiedTaskKind
  title: string
  reason: string
  organizationId: string
  assigneeRepId: string
  leadId?: string | null
  conversationId?: string | null
  companyId?: string | null
  companyName?: string | null
  profileId?: string | null
  profileName?: string | null
  /** Linked Upwork job, when the task is job-scoped. */
  jobId?: string | null
  /** Canonical channel of the sender identity, when one is linked. */
  channel?: string | null
  priority: UnifiedTaskPriority
  dueAt?: string | null
  status: UnifiedTaskStatus
  waitingOn?: UnifiedTaskWaitingOn | null
  /** Optional note recorded with WAITING. */
  waitingNote?: string | null
  /** A rep's pending handoff request. Only a manager/admin approval reassigns. */
  transfer?: {
    toRepId: string
    toRepName: string | null
    reason: string | null
    requestedBy: string
  } | null
  /** Canonical profile context for leave handoffs — ownership never moves. */
  primaryRepName?: string | null
  executionRepName?: string | null
  /** Bounded latest internal comment — list rows never load the full thread. */
  latestComment?: { body: string; authorName: string | null; createdAt: string } | null
  /** Unread internal comments for the current viewer (notifications-backed). */
  unreadCount?: number
  createdBy?: string | null
  createdByName?: string | null
  createdAt: string
  /** Last write — status, assignment, due date, or a comment. */
  updatedAt?: string | null
  completedAt?: string | null
  note?: string | null
  action: { label: string; href: string }
  /** Today commercial stage (1..9). Derived from kind + intent; never stored. */
  stage?: CommercialStage
  commercialIntent?: CommercialIntent | null
  /** What the BD should do next, in one imperative line. */
  nextAction?: string | null
  /** The canonical evidence behind the task. */
  evidence?: string | null
  /** What must be ready before the BD acts. */
  preparation?: string | null
  /** The next commercial milestone this task moves toward. */
  nextMilestone?: string | null
  /** Measured start→completion minutes from task_events; null when unmeasured. */
  preparationMinutes?: number | null
  /** Optional quantity goal; `quantityCompleted` counts toward it. */
  quantityTarget?: number | null
  quantityCompleted?: number
  /** Follow-up reminder instant; surfaced on the task, never an external send. */
  reminderAt?: string | null
  /** Set when this task was generated from a recurring template. */
  recurrence?: TaskRecurrence | null
  recurrenceTemplateId?: string | null
}

export type AssignedTaskKind =
  | 'ADMIN'
  | 'REVIEW'
  | 'CALL'
  | 'RESEARCH'
  | 'PREPARE_PROPOSAL'
  | 'CUSTOM'
  | 'REQUEST_UPDATE'
  | 'FOLLOW_UP'

export interface AssignedTaskRow {
  id: string
  organization_id: string
  assignee_rep_id: string
  created_by_rep_id: string
  lead_id: string | null
  profile_id: string | null
  /** Channel identity (revenue_identities.id); profile_id is the person. */
  revenue_identity_id: string | null
  /** Upwork job this task came from. */
  job_id: string | null
  kind: AssignedTaskKind
  title: string
  description: string | null
  priority: UnifiedTaskPriority
  due_at: string | null
  status: UnifiedTaskStatus
  waiting_on: UnifiedTaskWaitingOn | null
  waiting_note: string | null
  transfer_requested_by: string | null
  transfer_requested_to: string | null
  transfer_reason: string | null
  created_at: string
  updated_at: string
  completed_at: string | null
  cancelled_at: string | null
  cancel_reason: string | null
  previous_assignee_rep_id: string | null
  quantity_target?: number | null
  quantity_completed?: number
  reminder_at?: string | null
  recurrence_key?: string | null
  recurrence_template_id?: string | null
}
