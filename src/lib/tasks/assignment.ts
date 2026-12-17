/**
 * Unified task assignment — the V15 write paths over the canonical
 * `assigned_tasks` store.
 *
 * Everything here reuses the existing task authorities (`createAssignedTask`,
 * `reassignAssignedTask`, `emitTaskEvent`): templates and recurrence are shapes
 * that materialize real assigned rows, never a parallel store. Historical rows
 * are never rewritten — target edits only ever emit an audit event.
 */
import type { AuthContext } from '@/lib/auth/organization'
import type { DbClient } from '@/lib/db/types'
import {
  addDays,
  isOrgWorkingDay,
  orgToday,
  weekdayOfDate,
  zonedWallClockToUtc,
  type OperatingPolicy,
} from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { isActiveRep } from '@/lib/coverage/access'
import { notifyForEvent } from '@/lib/notifications/deliver'
import {
  canOperateOnTask,
  createAssignedTask,
  emitTaskEvent,
  notifyTaskAssignee,
  reassignAssignedTask,
  resolveTaskAssigneeScope,
  type TaskEventType,
  type TaskWaitingOn,
} from '@/lib/tasks/assigned-tasks'
import type {
  AssignedTaskKind,
  AssignedTaskRow,
  TaskRecurrence,
  UnifiedTaskPriority,
  UnifiedTaskStatus,
} from '@/lib/tasks/types'

export interface TaskTemplateRow {
  id: string
  organization_id: string
  name: string
  kind: AssignedTaskKind
  title: string
  description: string | null
  priority: UnifiedTaskPriority
  quantity_target: number | null
  recurrence: TaskRecurrence
  assignee_rep_ids: string[]
  profile_id: string | null
  revenue_identity_id: string | null
  lead_id: string | null
  due_offset_days: number
  active: boolean
  created_by_rep_id: string | null
  created_at: string
  updated_at: string
}

export interface TaskTemplateInput {
  name: string
  kind: AssignedTaskKind
  title: string
  description?: string | null
  priority?: UnifiedTaskPriority
  quantityTarget?: number | null
  recurrence?: TaskRecurrence
  assigneeRepIds: string[]
  profileId?: string | null
  revenueIdentityId?: string | null
  leadId?: string | null
  dueOffsetDays?: number
}

export interface TaskEditPatch {
  assigneeRepId?: string
  dueAt?: string | null
  priority?: UnifiedTaskPriority
  status?: UnifiedTaskStatus
  waitingOn?: TaskWaitingOn | null
  waitingNote?: string | null
  quantityTarget?: number | null
  quantityCompleted?: number | null
  title?: string
  description?: string | null
  reminderAt?: string | null
  /** Reassignment reason, recorded on TASK_REASSIGNED. */
  reason?: string | null
}

export interface TaskEditActor {
  repId: string
  isManager: boolean
  isAdmin: boolean
  isOwner: boolean
}

export interface PlannedTaskEvent {
  eventType: TaskEventType
  metadata: Record<string, unknown>
}

export interface PlannedTaskEdit {
  update: Partial<AssignedTaskRow>
  events: PlannedTaskEvent[]
  assigneeChanged?: { from: string; to: string }
}

// ── Pure helpers ────────────────────────────────────────────────────────────

/** Stable recurrence identity: one row per template, business date and rep. */
export function recurrenceTaskKey(templateId: string, businessDate: string, repId: string): string {
  return `${templateId}:${businessDate}:${repId}`
}

/**
 * WEEKDAYS skips Saturday/Sunday; DAILY never skips. When the organization's
 * operating policy is supplied, a day outside its `working_days` is never a
 * generation day either — the schedule is the authority, not the pattern alone.
 */
export function shouldGenerateTemplateForDate(
  recurrence: TaskRecurrence,
  businessDate: string,
  policy?: OperatingPolicy | null,
): boolean {
  if (recurrence === 'NONE') return false
  if (policy && !isOrgWorkingDay(policy, businessDate)) return false
  if (recurrence === 'DAILY') return true
  const weekday = weekdayOfDate(businessDate)
  return weekday !== 0 && weekday !== 6
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function validInstant(value: string): boolean {
  return !Number.isNaN(Date.parse(value))
}

/**
 * Compute the row update and audit events for an edit without touching the
 * database. Pure so recurrence/bulk/audit behaviour is testable and every
 * write path (single PATCH, bulk, duplicate) shares one permission model.
 *
 * A quantity-target change never touches `quantity_completed` / `completed_at`:
 * historical completed work stays exactly as it was.
 */
export function planTaskEdit(
  current: AssignedTaskRow,
  patch: TaskEditPatch,
  actor: TaskEditActor,
  now = new Date(),
): PlannedTaskEdit {
  const isAdminOwner = actor.isAdmin || actor.isOwner
  const isCreator = current.created_by_rep_id === actor.repId
  const isAssignee = current.assignee_rep_id === actor.repId
  const canManage = isAdminOwner || actor.isManager || isCreator
  const canOperate = canManage || isAssignee
  if (!canOperate) throw new Error('Not allowed to update this task')

  const update: Partial<AssignedTaskRow> = {}
  const events: PlannedTaskEvent[] = []
  const edited: Record<string, unknown> = {}
  let assigneeChanged: PlannedTaskEdit['assigneeChanged']

  if (patch.assigneeRepId !== undefined && patch.assigneeRepId !== current.assignee_rep_id) {
    if (!actor.isManager && !actor.isAdmin && !actor.isOwner) {
      throw new Error('Only managers and admins can reassign tasks')
    }
    update.assignee_rep_id = patch.assigneeRepId
    update.previous_assignee_rep_id = current.assignee_rep_id
    update.transfer_requested_by = null
    update.transfer_requested_to = null
    update.transfer_reason = null
    assigneeChanged = { from: current.assignee_rep_id, to: patch.assigneeRepId }
    events.push({
      eventType: 'TASK_REASSIGNED',
      metadata: {
        previous_assignee_rep_id: current.assignee_rep_id,
        new_assignee_rep_id: patch.assigneeRepId,
        reason: patch.reason ?? null,
      },
    })
  }

  if (patch.dueAt !== undefined && patch.dueAt !== current.due_at) {
    if (patch.dueAt !== null && !validInstant(patch.dueAt)) throw new Error('Invalid due date')
    if (!canManage) throw new Error('Not allowed to reschedule this task')
    update.due_at = patch.dueAt
    events.push({
      eventType: 'TASK_RESCHEDULED',
      metadata: { previous_due_at: current.due_at ?? null, new_due_at: patch.dueAt },
    })
  }

  if (patch.status !== undefined && patch.status !== current.status) {
    const closed = current.status === 'DONE' || current.status === 'CANCELLED'
    const target = patch.status
    if (target === current.status) throw new Error('Invalid status')
    if (!['OPEN', 'IN_PROGRESS', 'WAITING', 'DONE', 'CANCELLED'].includes(target)) {
      throw new Error('Invalid status')
    }
    update.status = target
    if (closed) {
      // Reopening clears the closed timestamps; the reopen is audited.
      update.completed_at = null
      update.cancelled_at = null
      update.cancel_reason = null
      events.push({ eventType: 'TASK_REOPENED', metadata: { reopened_from: current.status } })
    }
    if (target === 'DONE') {
      update.completed_at = now.toISOString()
      events.push({ eventType: 'TASK_COMPLETED', metadata: { via: 'edit' } })
    } else if (target === 'CANCELLED') {
      update.cancelled_at = now.toISOString()
      events.push({ eventType: 'TASK_CANCELLED', metadata: { via: 'edit' } })
    } else if (target === 'WAITING') {
      update.waiting_on = patch.waitingOn ?? current.waiting_on ?? null
      update.waiting_note = patch.waitingNote?.trim() ? patch.waitingNote.trim() : null
      events.push({
        eventType: 'TASK_WAITING',
        metadata: { waiting_on: update.waiting_on ?? null, status: target },
      })
    } else {
      edited.status = target
    }
  } else if (patch.waitingOn !== undefined || patch.waitingNote !== undefined) {
    if (!canOperate) throw new Error('Not allowed to update this task')
    update.waiting_on = patch.waitingOn ?? current.waiting_on ?? null
    update.waiting_note = patch.waitingNote?.trim() ? patch.waitingNote.trim() : null
    events.push({
      eventType: 'TASK_WAITING',
      metadata: { waiting_on: update.waiting_on ?? null, status: current.status },
    })
  }

  if (patch.quantityTarget !== undefined && patch.quantityTarget !== (current.quantity_target ?? null)) {
    if (!isPositiveInteger(patch.quantityTarget) && patch.quantityTarget !== null) {
      throw new Error('Invalid quantity target')
    }
    if (!canManage) throw new Error('Not allowed to change the target')
    update.quantity_target = patch.quantityTarget
    // Deliberately no quantity_completed / completed_at write: a target change
    // must never rewrite historical completed work.
    events.push({
      eventType: 'TASK_TARGET_CHANGED',
      metadata: { previous_target: current.quantity_target ?? null, new_target: patch.quantityTarget },
    })
  }

  if (patch.quantityCompleted !== undefined && patch.quantityCompleted !== (current.quantity_completed ?? 0)) {
    if (!isPositiveInteger(patch.quantityCompleted)) throw new Error('Invalid quantity')
    const target = patch.quantityTarget !== undefined
      ? patch.quantityTarget
      : (current.quantity_target ?? null)
    if (target !== null && patch.quantityCompleted > target) {
      throw new Error('Quantity cannot exceed the target')
    }
    update.quantity_completed = patch.quantityCompleted
    events.push({
      eventType: 'TASK_PROGRESS_CHANGED',
      metadata: { quantity_completed: patch.quantityCompleted, quantity_target: target },
    })
  }

  if (patch.title !== undefined && patch.title.trim() && patch.title.trim() !== current.title) {
    if (!canManage) throw new Error('Not allowed to edit this task')
    update.title = patch.title.trim()
    edited.title = update.title
  }
  if (patch.description !== undefined && patch.description !== current.description) {
    if (!canManage) throw new Error('Not allowed to edit this task')
    update.description = patch.description
    edited.description = patch.description
  }
  if (patch.priority !== undefined && patch.priority !== current.priority) {
    update.priority = patch.priority
    edited.priority = patch.priority
  }
  if (patch.reminderAt !== undefined && patch.reminderAt !== (current.reminder_at ?? null)) {
    if (patch.reminderAt !== null && !validInstant(patch.reminderAt)) throw new Error('Invalid reminder')
    update.reminder_at = patch.reminderAt
    edited.reminder_at = patch.reminderAt
  }

  if (Object.keys(edited).length > 0) {
    events.push({ eventType: 'TASK_EDITED', metadata: edited })
  }

  return { update, events, assigneeChanged }
}

// ── Templates ───────────────────────────────────────────────────────────────

async function requireTemplateManager(auth: AuthContext): Promise<void> {
  if (!auth.isManager && !auth.isAdmin && !auth.isOwner) {
    throw new Error('Only managers and admins can manage templates')
  }
}

async function assertAssigneesInScope(
  client: DbClient,
  auth: AuthContext,
  assigneeRepIds: string[],
): Promise<void> {
  if (assigneeRepIds.length === 0) throw new Error('Choose at least one assignee')
  const { data: reps } = await client
    .from('reps')
    .select('id, organization_id')
    .eq('organization_id', auth.orgId)
    .in('id', assigneeRepIds)
    .limit(200)
  const ids = new Set((reps ?? []).map((row) => row.id as string))
  const missing = assigneeRepIds.find((id) => !ids.has(id))
  if (missing) throw new Error('Assignee not found in organization')
  const scope = await resolveTaskAssigneeScope(client, auth)
  if (scope.assigneeIds) {
    const outside = assigneeRepIds.find((id) => !scope.assigneeIds!.includes(id))
    if (outside) throw new Error('Assignee outside your team scope')
  }
}

export async function createTaskTemplate(
  client: DbClient,
  auth: AuthContext,
  input: TaskTemplateInput,
): Promise<TaskTemplateRow> {
  await requireTemplateManager(auth)
  if (!input.name.trim()) throw new Error('Template name is required')
  if (!input.title.trim()) throw new Error('Title is required')
  await assertAssigneesInScope(client, auth, input.assigneeRepIds)
  const { data, error } = await client
    .from('task_templates')
    .insert({
      organization_id: auth.orgId,
      name: input.name.trim(),
      kind: input.kind,
      title: input.title.trim(),
      description: input.description ?? null,
      priority: input.priority ?? 'NORMAL',
      quantity_target: input.quantityTarget ?? null,
      recurrence: input.recurrence ?? 'NONE',
      assignee_rep_ids: input.assigneeRepIds,
      profile_id: input.profileId ?? null,
      revenue_identity_id: input.revenueIdentityId ?? null,
      lead_id: input.leadId ?? null,
      due_offset_days: input.dueOffsetDays ?? 1,
      active: true,
      created_by_rep_id: auth.repId,
    })
    .select('*')
    .single()
  if (error) throw error
  return data as TaskTemplateRow
}

export async function listTaskTemplates(
  client: DbClient,
  auth: AuthContext,
): Promise<TaskTemplateRow[]> {
  const { data, error } = await client
    .from('task_templates')
    .select('*')
    .eq('organization_id', auth.orgId)
    .order('name')
    .limit(200)
  if (error) {
    if (error.code === '42P01') return []
    throw error
  }
  return (data ?? []) as TaskTemplateRow[]
}

export async function updateTaskTemplate(
  client: DbClient,
  auth: AuthContext,
  templateId: string,
  patch: Partial<TaskTemplateInput> & { active?: boolean },
): Promise<TaskTemplateRow> {
  await requireTemplateManager(auth)
  const { data: current, error: loadError } = await client
    .from('task_templates')
    .select('*')
    .eq('id', templateId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (loadError || !current) throw new Error('Template not found')
  if (patch.assigneeRepIds) await assertAssigneesInScope(client, auth, patch.assigneeRepIds)
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.name !== undefined) {
    if (!patch.name.trim()) throw new Error('Template name is required')
    update.name = patch.name.trim()
  }
  if (patch.kind !== undefined) update.kind = patch.kind
  if (patch.title !== undefined) {
    if (!patch.title.trim()) throw new Error('Title is required')
    update.title = patch.title.trim()
  }
  if (patch.description !== undefined) update.description = patch.description
  if (patch.priority !== undefined) update.priority = patch.priority
  if (patch.quantityTarget !== undefined) update.quantity_target = patch.quantityTarget
  if (patch.recurrence !== undefined) update.recurrence = patch.recurrence
  if (patch.assigneeRepIds) update.assignee_rep_ids = patch.assigneeRepIds
  if (patch.profileId !== undefined) update.profile_id = patch.profileId
  if (patch.revenueIdentityId !== undefined) update.revenue_identity_id = patch.revenueIdentityId
  if (patch.leadId !== undefined) update.lead_id = patch.leadId
  if (patch.dueOffsetDays !== undefined) update.due_offset_days = patch.dueOffsetDays
  if (patch.active !== undefined) update.active = patch.active
  const { data, error } = await client
    .from('task_templates')
    .update(update)
    .eq('id', templateId)
    .eq('organization_id', auth.orgId)
    .select('*')
    .single()
  if (error) throw error
  return data as TaskTemplateRow
}

// ── Recurrence ──────────────────────────────────────────────────────────────

/**
 * Materialize today's recurring occurrences. Idempotent by construction: the
 * stable key is checked first and enforced by a unique partial index, so a
 * concurrent or repeated run can never duplicate a day's work.
 */
export async function materializeRecurringTasks(
  client: DbClient,
  auth: AuthContext,
  businessDate?: string,
): Promise<{ businessDate: string; created: number; skipped: number }> {
  const policy = await loadOperatingPolicy(auth.orgId, client)
  const date = businessDate ?? orgToday(policy)
  const templates = (await listTaskTemplates(client, auth)).filter(
    (row) => row.active && shouldGenerateTemplateForDate(row.recurrence, date, policy),
  )
  if (templates.length === 0) return { businessDate: date, created: 0, skipped: 0 }

  // A deactivated assignee is skipped, never deleted. The stable recurrence key
  // means reactivating them materializes the day's occurrence exactly once.
  const allAssigneeIds = [
    ...new Set(templates.flatMap((template) => template.assignee_rep_ids)),
  ]
  const activeRepIds = new Set<string>()
  if (allAssigneeIds.length > 0) {
    const { data: repRows, error: repError } = await client
      .from('reps')
      .select('id, active')
      .eq('organization_id', auth.orgId)
      .in('id', allAssigneeIds)
      .limit(500)
    if (repError) throw repError
    for (const row of (repRows ?? []) as Array<{ id: string; active?: boolean | null }>) {
      if (isActiveRep(row)) activeRepIds.add(row.id)
    }
  }
  const pairs = templates.flatMap((template) =>
    template.assignee_rep_ids
      .filter((repId) => activeRepIds.has(repId))
      .map((repId) => ({ template, repId })),
  )
  if (pairs.length === 0) return { businessDate: date, created: 0, skipped: 0 }
  const keys = pairs.map(({ template, repId }) => recurrenceTaskKey(template.id, date, repId))

  const { data: existingRows, error: existingError } = await client
    .from('assigned_tasks')
    .select('recurrence_key')
    .eq('organization_id', auth.orgId)
    .in('recurrence_key', keys)
    .limit(keys.length)
  if (existingError) {
    if (existingError.code === '42P01') return { businessDate: date, created: 0, skipped: 0 }
    throw existingError
  }
  const existing = new Set(
    ((existingRows ?? []) as Array<{ recurrence_key: string | null }>)
      .map((row) => row.recurrence_key)
      .filter(Boolean),
  )

  let created = 0
  let skipped = existing.size
  for (const { template, repId } of pairs) {
    const key = recurrenceTaskKey(template.id, date, repId)
    if (existing.has(key)) continue
    const due = zonedWallClockToUtc(
      ...dueDateParts(date, template.due_offset_days),
      policy.timezone,
    )
    const { data, error } = await client
      .from('assigned_tasks')
      .insert({
        organization_id: auth.orgId,
        assignee_rep_id: repId,
        // RLS pins created_by to the running user; the template records the
        // manager who designed the recurring work.
        created_by_rep_id: auth.repId,
        lead_id: template.lead_id,
        profile_id: template.profile_id,
        revenue_identity_id: template.revenue_identity_id,
        kind: template.kind,
        title: template.title,
        description: template.description,
        priority: template.priority,
        due_at: due.toISOString(),
        status: 'OPEN',
        quantity_target: template.quantity_target,
        quantity_completed: 0,
        recurrence_key: key,
        recurrence_template_id: template.id,
      })
      .select('*')
      .single()
    if (error) {
      // Lost an insert race against another run: the unique key already exists.
      if (error.code === '23505') {
        skipped += 1
        continue
      }
      throw error
    }
    created += 1
    const row = data as AssignedTaskRow
    await emitTaskEvent(client, {
      organizationId: auth.orgId,
      taskId: row.id,
      eventType: 'TASK_CREATED',
      actorRepId: auth.repId,
      metadata: {
        kind: row.kind,
        assignee_rep_id: row.assignee_rep_id,
        recurrence_key: key,
        template_created_by: template.created_by_rep_id,
      },
    })
    await emitTaskEvent(client, {
      organizationId: auth.orgId,
      taskId: row.id,
      eventType: 'TASK_ASSIGNED',
      actorRepId: auth.repId,
      metadata: { assignee_rep_id: row.assignee_rep_id },
    })
    await emitTaskEvent(client, {
      organizationId: auth.orgId,
      taskId: row.id,
      eventType: 'TASK_RECURRENCE_GENERATED',
      actorRepId: auth.repId,
      metadata: { template_id: template.id, business_date: date, recurrence_key: key },
    })
    await notifyForEvent(client, auth.orgId, {
      kind: 'TASK_ASSIGNED',
      taskId: row.id,
      assigneeRepId: row.assignee_rep_id,
      actorRepId: auth.repId,
      actorName: null,
      title: row.title,
    })
  }
  return { businessDate: date, created, skipped }
}

function dueDateParts(
  businessDate: string,
  offsetDays: number,
): [number, number, number, number, number] {
  const [year, month, day] = addDays(businessDate, offsetDays).split('-').map(Number)
  return [year, month, day, 17, 0]
}

// ── Instantiation / duplication ─────────────────────────────────────────────

/** Use a template now: recurring templates materialize; one-offs create rows. */
export async function instantiateTemplate(
  client: DbClient,
  auth: AuthContext,
  templateId: string,
  opts?: { assigneeRepIds?: string[]; businessDate?: string },
): Promise<AssignedTaskRow[]> {
  const { data: template, error } = await client
    .from('task_templates')
    .select('*')
    .eq('id', templateId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (error || !template) throw new Error('Template not found')
  const row = template as TaskTemplateRow
  const policy = await loadOperatingPolicy(auth.orgId, client)
  const businessDate = opts?.businessDate ?? orgToday(policy)

  if (row.recurrence !== 'NONE') {
    await materializeRecurringTasks(client, auth, businessDate)
    const keys = (opts?.assigneeRepIds ?? row.assignee_rep_ids).map((repId) =>
      recurrenceTaskKey(row.id, businessDate, repId),
    )
    const { data: generated } = await client
      .from('assigned_tasks')
      .select('*')
      .eq('organization_id', auth.orgId)
      .in('recurrence_key', keys)
      .limit(keys.length)
    return (generated ?? []) as AssignedTaskRow[]
  }

  const assigneeRepIds = opts?.assigneeRepIds ?? row.assignee_rep_ids
  await assertAssigneesInScope(client, auth, assigneeRepIds)
  const dueAt = zonedWallClockToUtc(
    ...dueDateParts(businessDate, row.due_offset_days),
    policy.timezone,
  ).toISOString()
  const created: AssignedTaskRow[] = []
  for (const assigneeRepId of assigneeRepIds) {
    created.push(
      await createAssignedTask(client, auth, {
        assigneeRepId,
        kind: row.kind,
        title: row.title,
        description: row.description,
        priority: row.priority,
        dueAt,
        leadId: row.lead_id,
        profileId: row.profile_id,
        revenueIdentityId: row.revenue_identity_id,
        quantityTarget: row.quantity_target,
      }),
    )
  }
  return created
}

/** Copy a task into a fresh open task. Never copies recurrence identity. */
export async function duplicateAssignedTask(
  client: DbClient,
  auth: AuthContext,
  taskId: string,
): Promise<AssignedTaskRow> {
  const { data: current, error } = await client
    .from('assigned_tasks')
    .select('*')
    .eq('id', taskId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (error || !current) throw new Error('Task not found')
  const task = current as AssignedTaskRow
  if (!(await canOperateOnTask(client, auth, task))) {
    throw new Error('Not allowed to duplicate this task')
  }
  const { data: assignee } = await client
    .from('reps')
    .select('id, active')
    .eq('id', task.assignee_rep_id)
    .maybeSingle()
  if (!assignee || !isActiveRep(assignee)) {
    throw new Error('Assignee not found in organization or inactive')
  }
  const { data, error: insertError } = await client
    .from('assigned_tasks')
    .insert({
      organization_id: task.organization_id,
      assignee_rep_id: task.assignee_rep_id,
      created_by_rep_id: auth.repId,
      lead_id: task.lead_id,
      profile_id: task.profile_id,
      job_id: task.job_id ?? null,
      revenue_identity_id: task.revenue_identity_id,
      kind: task.kind,
      title: task.title,
      description: task.description,
      priority: task.priority,
      due_at: task.due_at,
      status: 'OPEN',
      quantity_target: task.quantity_target ?? null,
      quantity_completed: 0,
      reminder_at: null,
      recurrence_key: null,
      recurrence_template_id: task.recurrence_template_id ?? null,
    })
    .select('*')
    .single()
  if (insertError) throw insertError
  const row = data as AssignedTaskRow
  await emitTaskEvent(client, {
    organizationId: auth.orgId,
    taskId: row.id,
    eventType: 'TASK_CREATED',
    actorRepId: auth.repId,
    metadata: { kind: row.kind, assignee_rep_id: row.assignee_rep_id, duplicated_from: taskId },
  })
  await emitTaskEvent(client, {
    organizationId: auth.orgId,
    taskId: row.id,
    eventType: 'TASK_ASSIGNED',
    actorRepId: auth.repId,
    metadata: { assignee_rep_id: row.assignee_rep_id },
  })
  await emitTaskEvent(client, {
    organizationId: auth.orgId,
    taskId: row.id,
    eventType: 'TASK_DUPLICATED',
    actorRepId: auth.repId,
    metadata: { duplicated_from: taskId },
  })
  await notifyForEvent(client, auth.orgId, {
    kind: 'TASK_ASSIGNED',
    taskId: row.id,
    assigneeRepId: row.assignee_rep_id,
    actorRepId: auth.repId,
    actorName: null,
    title: row.title,
  })
  return row
}

// ── Edit / bulk ─────────────────────────────────────────────────────────────

/** Apply a patch through `planTaskEdit`, audit every change, notify a new assignee. */
export async function editAssignedTask(
  client: DbClient,
  auth: AuthContext,
  taskId: string,
  patch: TaskEditPatch,
): Promise<AssignedTaskRow> {
  const { data: current, error } = await client
    .from('assigned_tasks')
    .select('*')
    .eq('id', taskId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (error || !current) throw new Error('Task not found')
  const task = current as AssignedTaskRow

  if (patch.assigneeRepId && patch.assigneeRepId !== task.assignee_rep_id) {
    const scope = await resolveTaskAssigneeScope(client, auth)
    if (scope.assigneeIds) {
      if (!scope.assigneeIds.includes(task.assignee_rep_id) || !scope.assigneeIds.includes(patch.assigneeRepId)) {
        throw new Error('Reassignment outside your team scope')
      }
    }
    const { data: target } = await client
      .from('reps')
      .select('id, active')
      .eq('id', patch.assigneeRepId)
      .eq('organization_id', auth.orgId)
      .maybeSingle()
    if (!target || !isActiveRep(target)) {
      throw new Error('New assignee not found in organization or inactive')
    }
  }
  // A manager's authority is their team; admins/owners are org-wide.
  if (!auth.isAdmin && !auth.isOwner && auth.isManager) {
    const scope = await resolveTaskAssigneeScope(client, auth)
    if (scope.assigneeIds && !scope.assigneeIds.includes(task.assignee_rep_id)) {
      throw new Error('Outside your team scope')
    }
  }

  const planned = planTaskEdit(task, patch, auth)
  if (Object.keys(planned.update).length === 0) return task

  const { data, error: updateError } = await client
    .from('assigned_tasks')
    .update({ ...planned.update, updated_at: new Date().toISOString() })
    .eq('id', taskId)
    .eq('organization_id', auth.orgId)
    .select('*')
    .single()
  if (updateError) throw updateError
  const row = data as AssignedTaskRow

  for (const event of planned.events) {
    await emitTaskEvent(client, {
      organizationId: auth.orgId,
      taskId: row.id,
      eventType: event.eventType,
      actorRepId: auth.repId,
      metadata: event.metadata,
    })
  }

  if (planned.assigneeChanged) {
    await notifyForEvent(client, auth.orgId, {
      kind: 'TASK_REASSIGNED',
      taskId: row.id,
      assigneeRepId: planned.assigneeChanged.to,
      actorRepId: auth.repId,
      actorName: null,
      title: row.title,
    })
    if (planned.assigneeChanged.from !== auth.repId && planned.assigneeChanged.from !== planned.assigneeChanged.to) {
      await notifyTaskAssignee(client, {
        organizationId: auth.orgId,
        recipientId: planned.assigneeChanged.from,
        type: 'task_transferred_away',
        title: 'Task transferred away',
        body: row.title,
        link: `/tasks?task=assigned:${row.id}`,
        dedupeKey: `task_transferred_away:${row.id}:${planned.assigneeChanged.from}`,
      })
    }
  }

  return row
}

export interface BulkTaskResult {
  taskId: string
  ok: boolean
  error: string | null
}

/**
 * Bulk assign or edit. One bad row never blocks the rest; every change goes
 * through the canonical single-task path, so audit and notifications match.
 */
export async function bulkEditAssignedTasks(
  client: DbClient,
  auth: AuthContext,
  taskIds: string[],
  patch: TaskEditPatch,
): Promise<BulkTaskResult[]> {
  if (!auth.isManager && !auth.isAdmin && !auth.isOwner) {
    throw new Error('Only managers and admins can edit tasks')
  }
  const ids = [...new Set(taskIds)].filter(Boolean).slice(0, 100)
  const results: BulkTaskResult[] = []
  const onlyAssignee = patch.assigneeRepId !== undefined && Object.keys(patch).length === 1

  // Fail closed before any write. A per-task loop reports partial success when
  // one id is unknown, which reads as a completed bulk action that silently
  // skipped half the selection.
  if (ids.length > 0) {
    const { data: rows, error } = await client
      .from('assigned_tasks')
      .select('id')
      .eq('organization_id', auth.orgId)
      .in('id', ids)
      .limit(200)
    if (error) throw error
    const found = new Set(((rows ?? []) as Array<{ id: string }>).map((row) => row.id))
    const missing = ids.filter((id) => !found.has(id))
    if (missing.length > 0) {
      return ids.map((id) => ({
        taskId: id,
        ok: false,
        error: found.has(id) ? 'Bulk edit aborted: an unknown task was selected' : 'Task not found',
      }))
    }
  }
  for (const taskId of ids) {
    try {
      if (onlyAssignee) {
        await reassignAssignedTask(client, auth, taskId, patch.assigneeRepId!, patch.reason ?? null)
      } else {
        await editAssignedTask(client, auth, taskId, patch)
      }
      results.push({ taskId, ok: true, error: null })
    } catch (err) {
      results.push({ taskId, ok: false, error: err instanceof Error ? err.message : 'Failed' })
    }
  }
  return results
}
