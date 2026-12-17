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
import { resolveTaskAssigneeScope } from '@/lib/tasks/assigned-tasks'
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
  /** Open-REVIEW conflicts the move would hit; surfaced before confirmation. */
  conflicts: TransferConflict[]
}

export interface TransferConflict {
  id: string
  title: string
  reason: 'open_review_exists'
}

export interface TransferInput {
  client: DbClient
  auth: AuthContext
  fromRepId: string | null
  toRepId: string
  /** Optional "as of" boundary: tasks due after this date stay put. */
  businessDate?: string
  /** Optional explicit subset, still narrowed by `businessDate`. */
  taskIds?: string[]
  /**
   * Conflict policy for open REVIEWs whose title already exists at the target.
   * `ABORT` (default) leaves every original record unchanged; `SKIP` moves the
   * remaining work and reports the skipped rows.
   */
  conflictPolicy?: 'ABORT' | 'SKIP'
}

export interface TransferResult {
  preview: TransferPreview
  transferred: number
  status: 'applied' | 'conflict' | 'invalid_target' | 'invalid_request'
  conflicts: TransferConflict[]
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
  fromRepId: string | null,
  toRepId: string,
): Promise<void> {
  if (!auth.isManager && !auth.isAdmin && !auth.isOwner) {
    throw new Error('Only managers and admins can transfer tasks')
  }
  if (fromRepId !== null && fromRepId === toRepId) throw new Error('Choose a different rep to transfer to')

  const ids = fromRepId === null ? [toRepId] : [fromRepId, toRepId]
  const { data: reps, error } = await client
    .from('reps')
    .select('id, active')
    .eq('organization_id', auth.orgId)
    .in('id', ids)
    .limit(2)
  if (error) throw error
  const from = fromRepId === null ? null : (reps ?? []).find((row) => row.id === fromRepId)
  const to = (reps ?? []).find((row) => row.id === toRepId)
  if (fromRepId !== null && !from) throw new Error('Source rep not found in organization')
  if (!to || !isActiveRep(to)) {
    throw new Error('Target rep not found in organization or inactive')
  }

  const scope = await resolveTaskAssigneeScope(client, auth)
  if (scope.assigneeIds) {
    if (fromRepId !== null && !scope.assigneeIds.includes(fromRepId)) {
      throw new Error('Transfer outside your team scope')
    }
    if (!scope.assigneeIds.includes(toRepId)) {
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
    .in('status', [...TRANSFERABLE_TASK_STATUSES])
  if (input.fromRepId !== null) query = query.eq('assignee_rep_id', input.fromRepId)
  if (input.taskIds && input.taskIds.length > 0) {
    query = query.in('id', input.taskIds.slice(0, 500))
  }
  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as AssignedTaskRow[]
}

interface AtomicTransferResult {
  status: 'applied' | 'preview' | 'conflict' | 'invalid_target' | 'invalid_request'
  tasks?: Array<Record<string, unknown>>
  conflicts?: Array<{ id?: unknown; title?: unknown; reason?: unknown }>
  count?: number
  transferred?: number
}

/**
 * The canonical transfer writer. One database procedure performs the whole
 * move in a single transaction, so a failure anywhere rolls every row back.
 * `dryRun` only plans and reports conflicts.
 */
async function runAtomicTransfer(
  client: DbClient,
  args: {
    p_org: string
    p_from?: string | null
    p_to: string
    p_actor: string
    p_task_ids?: string[]
    p_business_date?: string
    p_profile_id?: string
    p_dry_run: boolean
    p_conflict_policy: 'ABORT' | 'SKIP'
  },
): Promise<AtomicTransferResult> {
  const { data, error } = await client.rpc('transfer_assigned_tasks', args)
  if (error) throw new Error(error.message)
  const payload = Array.isArray(data) ? data[0] : data
  // The Postgres adapter returns the SELECT * FROM fn(...) row, whose single
  // column is named after the function; PostgREST returns the jsonb directly.
  const unwrapped = payload && typeof payload === 'object' && 'transfer_assigned_tasks' in payload
    ? (payload as Record<string, unknown>).transfer_assigned_tasks
    : payload
  return (unwrapped ?? { status: 'invalid_request', transferred: 0 }) as AtomicTransferResult
}

function toTransferTasks(rows: Array<Record<string, unknown>> | undefined): TransferTask[] {
  return (rows ?? []).map((row) => ({
    id: String(row.id),
    title: String(row.title ?? ''),
    status: String(row.status) as TransferTask['status'],
    kind: String(row.kind) as TransferTask['kind'],
    assigneeRepId: String(row.assignee_rep_id ?? ''),
    dueAt: (row.due_at as string | null) ?? null,
    profileId: (row.profile_id as string | null) ?? null,
    revenueIdentityId: (row.revenue_identity_id as string | null) ?? null,
    leadId: (row.lead_id as string | null) ?? null,
  }))
}

function toConflicts(rows: AtomicTransferResult['conflicts']): TransferConflict[] {
  return (rows ?? []).map((row) => ({
    id: String(row.id ?? ''),
    title: String(row.title ?? ''),
    reason: 'open_review_exists',
  }))
}

/** Read-only preview of the outstanding work a transfer would move. */
export async function previewTransfer(input: TransferInput): Promise<TransferPreview> {
  await assertTransferAllowed(input.client, input.auth, input.fromRepId, input.toRepId)
  const result = await runAtomicTransfer(input.client, {
    p_org: input.auth.orgId,
    p_from: input.fromRepId,
    p_to: input.toRepId,
    p_actor: input.auth.repId,
    p_task_ids: input.taskIds,
    p_business_date: input.businessDate,
    p_dry_run: true,
    p_conflict_policy: input.conflictPolicy ?? 'ABORT',
  })
  const tasks = toTransferTasks(result.tasks)
  return { tasks, count: result.count ?? tasks.length, conflicts: toConflicts(result.conflicts) }
}

/**
 * Move every eligible task in one action. Idempotent: a second run selects no
 * rows (they are no longer assigned to the source), and the conditional update
 * means a concurrent run cannot double-move or double-audit a task.
 */
export async function applyTransfer(input: TransferInput): Promise<TransferResult> {
  const { client, auth } = input
  await assertTransferAllowed(client, auth, input.fromRepId, input.toRepId)
  const result = await runAtomicTransfer(client, {
    p_org: auth.orgId,
    p_from: input.fromRepId,
    p_to: input.toRepId,
    p_actor: auth.repId,
    p_task_ids: input.taskIds,
    p_business_date: input.businessDate,
    p_dry_run: false,
    p_conflict_policy: input.conflictPolicy ?? 'ABORT',
  })
  const tasks = toTransferTasks(result.tasks)
  return {
    preview: { tasks, count: result.count ?? tasks.length, conflicts: toConflicts(result.conflicts) },
    transferred: result.transferred ?? 0,
    status: result.status === 'applied' || result.status === 'conflict' || result.status === 'invalid_target' || result.status === 'invalid_request'
      ? result.status
      : 'applied',
    conflicts: toConflicts(result.conflicts),
  }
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
  /** `ABORT` (default) or `SKIP`; see TransferInput.conflictPolicy. */
  conflictPolicy?: 'ABORT' | 'SKIP'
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
  const result = await runAtomicTransfer(input.client, {
    p_org: input.auth.orgId,
    p_to: input.toRepId,
    p_actor: input.auth.repId,
    p_business_date: input.businessDate,
    p_profile_id: input.profileId,
    p_dry_run: true,
    p_conflict_policy: input.conflictPolicy ?? 'ABORT',
  })
  const tasks = toTransferTasks(result.tasks)
  return { tasks, count: result.count ?? tasks.length, conflicts: toConflicts(result.conflicts) }
}

/** Move the profile's open work to one active rep in one atomic transaction. */
export async function applyProfileTransfer(
  input: ProfileTransferInput,
): Promise<TransferResult> {
  const { client, auth } = input
  await assertProfileTransferAllowed(client, auth, input.toRepId)
  const result = await runAtomicTransfer(client, {
    p_org: auth.orgId,
    p_to: input.toRepId,
    p_actor: auth.repId,
    p_business_date: input.businessDate,
    p_profile_id: input.profileId,
    p_dry_run: false,
    p_conflict_policy: input.conflictPolicy ?? 'ABORT',
  })
  const tasks = toTransferTasks(result.tasks)
  return {
    preview: { tasks, count: result.count ?? tasks.length, conflicts: toConflicts(result.conflicts) },
    transferred: result.transferred ?? 0,
    status: result.status === 'applied' || result.status === 'conflict' || result.status === 'invalid_target' || result.status === 'invalid_request'
      ? result.status
      : 'applied',
    conflicts: toConflicts(result.conflicts),
  }
}
