/**
 * Authorized backup transfer — one consolidated, previewable move of a rep's
 * outstanding assigned work to an active backup.
 *
 * Only OPEN / IN_PROGRESS / WAITING rows are eligible. DONE and CANCELLED are
 * historical and never touched. The writer updates the assignee and appends a
 * TASK_REASSIGNED audit event; it never rewrites `task_events` or completed
 * rows. Re-running is a no-op: the planner only selects rows still assigned to
 * the source rep, and every update is conditional on that same assignee, so a
 * repeated or concurrent run cannot move (or audit) a task twice.
 */
import type { AuthContext } from '@/lib/auth/organization'
import type { DbClient } from '@/lib/db/types'
import { isActiveRep } from '@/lib/coverage/access'
import { emitTaskEvent, resolveTaskAssigneeScope } from '@/lib/tasks/assigned-tasks'
import type { AssignedTaskKind, AssignedTaskRow, UnifiedTaskStatus } from '@/lib/tasks/types'

/** Open work only. DONE/CANCELLED are never transferable. */
export const TRANSFERABLE_TASK_STATUSES: readonly UnifiedTaskStatus[] = ['OPEN', 'IN_PROGRESS', 'WAITING']

const TRANSFERABLE_SET: ReadonlySet<string> = new Set(TRANSFERABLE_TASK_STATUSES)

export function isTransferableStatus(status: string): boolean {
  return TRANSFERABLE_SET.has(status)
}

export interface TransferTask {
  id: string
  title: string
  status: UnifiedTaskStatus
  kind: AssignedTaskKind
  assigneeRepId: string
  dueAt: string | null
  profileId: string | null
  revenueIdentityId: string | null
  leadId: string | null
}

export interface TransferPreview {
  tasks: TransferTask[]
  count: number
}

export interface TransferInput {
  client: DbClient
  auth: AuthContext
  fromRepId: string
  toRepId: string
  /** Optional "as of" boundary: tasks due after this date stay put. */
  businessDate?: string
  /** Optional explicit subset, still narrowed by `businessDate`. */
  taskIds?: string[]
}

export interface TransferResult {
  preview: TransferPreview
  transferred: number
}

/**
 * Pure planner: which of these rows would move. Exported so the eligibility
 * contract is testable without a database.
 */
export function planTransfer(
  rows: AssignedTaskRow[],
  fromRepId: string,
  businessDate?: string | null,
): TransferTask[] {
  const dueBefore = businessDate ? `${businessDate}T23:59:59.999Z` : null
  const seen = new Set<string>()
  const out: TransferTask[] = []
  for (const row of rows) {
    if (row.assignee_rep_id !== fromRepId) continue
    if (!isTransferableStatus(row.status)) continue
    // A task with no due date is outstanding by definition; a dated task after
    // the boundary is not yet due as of that business day.
    if (dueBefore && row.due_at != null && row.due_at > dueBefore) continue
    if (seen.has(row.id)) continue
    seen.add(row.id)
    out.push({
      id: row.id,
      title: row.title,
      status: row.status,
      kind: row.kind,
      assigneeRepId: row.assignee_rep_id,
      dueAt: row.due_at ?? null,
      profileId: row.profile_id ?? null,
      revenueIdentityId: row.revenue_identity_id ?? null,
      leadId: row.lead_id ?? null,
    })
  }
  return out
}

/**
 * The actor must be a manager/admin/owner, both reps must belong to the
 * organization, the target must be active, and a manager's team scope must
 * cover both sides. Admins/owners are organization-wide.
 */
async function assertTransferAllowed(
  client: DbClient,
  auth: AuthContext,
  fromRepId: string,
  toRepId: string,
): Promise<void> {
  if (!auth.isManager && !auth.isAdmin && !auth.isOwner) {
    throw new Error('Only managers and admins can transfer tasks')
  }
  if (fromRepId === toRepId) throw new Error('Choose a different rep to transfer to')

  const { data: reps, error } = await client
    .from('reps')
    .select('id, active')
    .eq('organization_id', auth.orgId)
    .in('id', [fromRepId, toRepId])
    .limit(2)
  if (error) throw error
  const from = (reps ?? []).find((row) => row.id === fromRepId)
  const to = (reps ?? []).find((row) => row.id === toRepId)
  if (!from) throw new Error('Source rep not found in organization')
  if (!to || !isActiveRep(to)) {
    throw new Error('Target rep not found in organization or inactive')
  }

  const scope = await resolveTaskAssigneeScope(client, auth)
  if (scope.assigneeIds) {
    if (!scope.assigneeIds.includes(fromRepId) || !scope.assigneeIds.includes(toRepId)) {
      throw new Error('Transfer outside your team scope')
    }
  }
}

async function loadTransferTasks(
  client: DbClient,
  orgId: string,
  input: TransferInput,
): Promise<AssignedTaskRow[]> {
  let query = client
    .from('assigned_tasks')
    .select('*')
    .eq('organization_id', orgId)
    .eq('assignee_rep_id', input.fromRepId)
    .in('status', [...TRANSFERABLE_TASK_STATUSES])
    .limit(500)
  if (input.taskIds && input.taskIds.length > 0) {
    query = query.in('id', input.taskIds.slice(0, 500))
  }
  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as AssignedTaskRow[]
}

/** Read-only preview of the outstanding work a transfer would move. */
export async function previewTransfer(input: TransferInput): Promise<TransferPreview> {
  await assertTransferAllowed(input.client, input.auth, input.fromRepId, input.toRepId)
  const rows = await loadTransferTasks(input.client, input.auth.orgId, input)
  const tasks = planTransfer(rows, input.fromRepId, input.businessDate)
  return { tasks, count: tasks.length }
}

/**
 * Move every eligible task in one action. Idempotent: a second run selects no
 * rows (they are no longer assigned to the source), and the conditional update
 * means a concurrent run cannot double-move or double-audit a task.
 */
export async function applyTransfer(input: TransferInput): Promise<TransferResult> {
  const { client, auth } = input
  await assertTransferAllowed(client, auth, input.fromRepId, input.toRepId)
  const rows = await loadTransferTasks(client, auth.orgId, input)
  const tasks = planTransfer(rows, input.fromRepId, input.businessDate)

  const now = new Date().toISOString()
  let transferred = 0
  for (const task of tasks) {
    const { data, error } = await client
      .from('assigned_tasks')
      .update({
        assignee_rep_id: input.toRepId,
        previous_assignee_rep_id: input.fromRepId,
        transfer_requested_by: null,
        transfer_requested_to: null,
        transfer_reason: null,
        updated_at: now,
      })
      .eq('id', task.id)
      .eq('organization_id', auth.orgId)
      .eq('assignee_rep_id', input.fromRepId)
      .in('status', [...TRANSFERABLE_TASK_STATUSES])
      .select('*')
      .maybeSingle()
    if (error) throw error
    if (!data) continue

    transferred += 1
    await emitTaskEvent(client, {
      organizationId: auth.orgId,
      taskId: task.id,
      eventType: 'TASK_REASSIGNED',
      actorRepId: auth.repId,
      metadata: {
        previous_assignee_rep_id: input.fromRepId,
        new_assignee_rep_id: input.toRepId,
        reason: 'Authorized backup transfer',
        business_date: input.businessDate ?? null,
        transfer: true,
      },
    })
  }

  return { preview: { tasks, count: tasks.length }, transferred }
}

/* ------------------------------------------------------------------ *
 * Profile-scoped transfer
 * ------------------------------------------------------------------ */

export interface ProfileTransferInput {
  client: DbClient
  auth: AuthContext
  /** Every open task bound to this profile moves, regardless of assignee. */
  profileId: string
  toRepId: string
  businessDate?: string
}

/**
 * A profile transfer is authorized for managers/admins/owners, targets an
 * active rep inside the actor's scope, and only moves OPEN / IN_PROGRESS /
 * WAITING rows. Historical attribution stays in `previous_assignee_rep_id`
 * and the appended `TASK_REASSIGNED` event.
 */
async function assertProfileTransferAllowed(client: DbClient, auth: AuthContext, toRepId: string): Promise<void> {
  if (!auth.isManager && !auth.isAdmin && !auth.isOwner) {
    throw new Error('Only managers and admins can transfer tasks')
  }
  const { data: reps, error } = await client
    .from('reps')
    .select('id, active')
    .eq('organization_id', auth.orgId)
    .in('id', [toRepId])
    .limit(1)
  if (error) throw error
  const to = (reps ?? [])[0]
  if (!to || !isActiveRep(to)) throw new Error('Target rep not found in organization or inactive')

  const scope = await resolveTaskAssigneeScope(client, auth)
  if (scope.assigneeIds && !scope.assigneeIds.includes(toRepId)) {
    throw new Error('Transfer outside your team scope')
  }
}

export async function loadProfileTransferTasks(
  client: DbClient,
  orgId: string,
  input: ProfileTransferInput,
): Promise<AssignedTaskRow[]> {
  const { data, error } = await client
    .from('assigned_tasks')
    .select('*')
    .eq('organization_id', orgId)
    .eq('profile_id', input.profileId)
    .in('status', [...TRANSFERABLE_TASK_STATUSES])
    .limit(500)
  if (error) throw error
  return (data ?? []) as AssignedTaskRow[]
}

/** Read-only preview of the profile's open work a transfer would move. */
export async function previewProfileTransfer(input: ProfileTransferInput): Promise<TransferPreview> {
  await assertProfileTransferAllowed(input.client, input.auth, input.toRepId)
  const rows = await loadProfileTransferTasks(input.client, input.auth.orgId, input)
  const tasks = rows.map((row) => ({
    id: row.id,
    title: row.title,
    status: row.status,
    kind: row.kind,
    assigneeRepId: row.assignee_rep_id,
    dueAt: row.due_at ?? null,
    profileId: row.profile_id ?? null,
    revenueIdentityId: row.revenue_identity_id ?? null,
    leadId: row.lead_id ?? null,
  }))
  return { tasks, count: tasks.length }
}

/** Move the profile's open work to one active rep. Idempotent per task. */
export async function applyProfileTransfer(
  input: ProfileTransferInput,
): Promise<TransferResult> {
  const { client, auth } = input
  await assertProfileTransferAllowed(client, auth, input.toRepId)
  const rows = await loadProfileTransferTasks(client, auth.orgId, input)

  const now = new Date().toISOString()
  let transferred = 0
  const moved: TransferTask[] = []
  for (const task of rows) {
    const { data, error } = await client
      .from('assigned_tasks')
      .update({
        assignee_rep_id: input.toRepId,
        previous_assignee_rep_id: task.assignee_rep_id,
        transfer_requested_by: null,
        transfer_requested_to: null,
        transfer_reason: null,
        updated_at: now,
      })
      .eq('id', task.id)
      .eq('organization_id', auth.orgId)
      .eq('assignee_rep_id', task.assignee_rep_id)
      .in('status', [...TRANSFERABLE_TASK_STATUSES])
      .select('*')
      .maybeSingle()
    if (error) throw error
    if (!data) continue
    transferred += 1
    moved.push({
      id: task.id,
      title: task.title,
      status: task.status,
      kind: task.kind,
      assigneeRepId: task.assignee_rep_id,
      dueAt: task.due_at ?? null,
      profileId: task.profile_id ?? null,
      revenueIdentityId: task.revenue_identity_id ?? null,
      leadId: task.lead_id ?? null,
    })
    await emitTaskEvent(client, {
      organizationId: auth.orgId,
      taskId: task.id,
      eventType: 'TASK_REASSIGNED',
      actorRepId: auth.repId,
      metadata: {
        previous_assignee_rep_id: task.assignee_rep_id,
        new_assignee_rep_id: input.toRepId,
        reason: 'Profile responsibility transfer',
        profile_id: input.profileId,
        transfer: true,
      },
    })
  }

  return { preview: { tasks: moved, count: moved.length }, transferred }
}
