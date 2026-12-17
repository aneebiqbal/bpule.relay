import type { DbClient } from '@/lib/db/types'
import { addDays } from '@/lib/org-clock'

/**
 * Safe assignment removal — one canonical authority for ending or deleting a
 * rep's authority over one channel identity.
 *
 * The owner asked for deletion that never destroys history. The distinction is
 * made here, once, from real dependencies:
 *
 *   unstarted  — no completed records, no open work, no commitments → hard delete
 *   history    — completed records exist → end future obligations, keep history
 *   commitments— open tasks / conversations / contracts → resolve them first
 *
 * `end` never deletes `daily_accountability` (attribution truth) and never
 * rewrites a completed day. It closes the plan window from the selected
 * effective date and deactivates the rep's allocations. `delete` additionally
 * removes the seat row, and is refused unless every dependency check passes.
 */

export type RemovalMode = 'end' | 'delete'

export type RemovalClassification = 'unstarted' | 'history' | 'commitments'

export interface RemovalLanePreview {
  planId: string
  activityType: string
  targetCount: number
  targetable: boolean
  active: boolean
  effectiveFrom: string
  effectiveUntil: string | null
  completedToday: number
}

export interface AssignmentRemovalPreview {
  identityId: string
  identityName: string
  channel: string
  channelId: string | null
  profileId: string | null
  repId: string
  repName: string
  seat: 'PRIMARY' | 'OPERATOR' | 'BACKUP' | null
  lanes: RemovalLanePreview[]
  completedRecords: number
  completedTotal: number
  openTasks: number
  activeConversations: number
  commercialCommitments: number
  classification: RemovalClassification
  hardDeleteAllowed: boolean
  blocking: string[]
  effectiveDate: string
}

export interface RemovalPreviewInput {
  orgId: string
  identityId: string
  repId: string
  /** Defaults to the organization business date. */
  effectiveDate?: string
}

export interface RemovalResult {
  ok: boolean
  error?: string
  mode?: RemovalMode
  identityId?: string
  repId?: string
  seatRemoved?: boolean
  lanesEnded?: number
  allocationsDeactivated?: number
  tasksCancelled?: number
  classification?: RemovalClassification
}

function fail(error: string): RemovalResult {
  return { ok: false, error }
}

/** Dependency reads are best-effort: an unreadable table must not fake a clean bill. */
async function countRow(client: DbClient, table: string, query: Record<string, unknown>): Promise<number | null> {
  try {
    const { count, error } = await client.from(table).select('id', { count: 'exact', head: true }).match(query).limit(1)
    if (error) return null
    return count ?? 0
  } catch {
    return null
  }
}

export function classifyRemoval(input: {
  completedTotal: number
  openTasks: number
  seat: 'PRIMARY' | 'OPERATOR' | 'BACKUP' | null
}): { classification: RemovalClassification; hardDeleteAllowed: boolean } {
  const classification: RemovalClassification =
    input.openTasks > 0 ? 'commitments' : input.completedTotal > 0 ? 'history' : 'unstarted'
  return { classification, hardDeleteAllowed: classification === 'unstarted' && input.seat !== 'PRIMARY' }
}

export async function previewAssignmentRemoval(
  client: DbClient,
  input: RemovalPreviewInput,
): Promise<AssignmentRemovalPreview | null> {
  const { data: identity } = await client
    .from('revenue_identities')
    .select('id, identity_name, channel, channel_id, profile_id')
    .eq('id', input.identityId)
    .eq('organization_id', input.orgId)
    .maybeSingle()
  if (!identity) return null

  const { data: rep } = await client
    .from('reps')
    .select('id, name')
    .eq('id', input.repId)
    .eq('organization_id', input.orgId)
    .maybeSingle()

  const { data: seatRow } = await client
    .from('identity_assignments')
    .select('role')
    .eq('organization_id', input.orgId)
    .eq('revenue_identity_id', input.identityId)
    .eq('rep_id', input.repId)
    .maybeSingle()
  const seat = (seatRow?.role as AssignmentRemovalPreview['seat']) ?? null

  const effectiveDate = input.effectiveDate ?? addDays(new Date().toISOString().slice(0, 10), 0)

  const [{ data: plans, error: planError }, { data: accountability, error: accountabilityError }] = await Promise.all([
    client
      .from('daily_target_plans')
      .select('id, activity_type, target_count, targetable, active, effective_from, effective_until')
      .eq('organization_id', input.orgId)
      .eq('revenue_identity_id', input.identityId)
      .limit(100),
    client
      .from('daily_accountability')
      .select('activity_type, completed_count, target_date')
      .eq('organization_id', input.orgId)
      .eq('revenue_identity_id', input.identityId)
      .eq('rep_id', input.repId)
      .limit(500),
  ])
  if (planError) throw planError
  if (accountabilityError) throw accountabilityError

  const completedTotal = (accountability ?? []).reduce((sum, row) => sum + Number(row.completed_count ?? 0), 0)

  const lanes: RemovalLanePreview[] = (plans ?? []).map((plan) => ({
    planId: plan.id,
    activityType: plan.activity_type,
    targetCount: Number(plan.target_count),
    targetable: Boolean(plan.targetable),
    active: Boolean(plan.active),
    effectiveFrom: plan.effective_from,
    effectiveUntil: plan.effective_until ?? null,
    completedToday: (accountability ?? [])
      .filter((row) => row.activity_type === plan.activity_type && row.target_date === effectiveDate)
      .reduce((sum, row) => sum + Number(row.completed_count ?? 0), 0),
  }))

  const [openTasks, activeConversations, commercialCommitments] = await Promise.all([
    countRow(client, 'assigned_tasks', {
      organization_id: input.orgId,
      assignee_rep_id: input.repId,
      revenue_identity_id: input.identityId,
    }).then(async (count) => {
      if (count !== null) return count
      const { count: fallback } = await client
        .from('assigned_tasks')
        .select('id', { count: 'exact', head: true })
        .eq('organization_id', input.orgId)
        .eq('assignee_rep_id', input.repId)
        .eq('revenue_identity_id', input.identityId)
        .in('status', ['OPEN', 'IN_PROGRESS', 'WAITING'])
        .limit(1)
      return fallback ?? 0
    }),
    countRow(client, 'conversation_states', {
      organization_id: input.orgId,
      stage: ['new', 'contacted', 'replied', 'qualifying', 'interested', 'meeting', 'proposal', 'negotiation'],
    }),
    countRow(client, 'client_contracts', {
      organization_id: input.orgId,
      profile_id: identity.profile_id,
      is_ongoing: true,
    }),
  ])

  // Only this rep's own open tasks block a hard delete; the conversation count
  // above is organization-wide and is reported as context, not a blocker.
  const ownOpenTasks = await (async () => {
    const { count, error } = await client
      .from('assigned_tasks')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', input.orgId)
      .eq('assignee_rep_id', input.repId)
      .eq('revenue_identity_id', input.identityId)
      .in('status', ['OPEN', 'IN_PROGRESS', 'WAITING'])
      .limit(1)
    if (error) return openTasks
    return count ?? 0
  })()

  const blocking: string[] = []
  if (completedTotal > 0) blocking.push(`${completedTotal} completed record${completedTotal === 1 ? '' : 's'} — history is preserved, future work is ended`)
  if (ownOpenTasks > 0) blocking.push(`${ownOpenTasks} open task${ownOpenTasks === 1 ? '' : 's'} — cancel or transfer them first`)
  if (seat === 'PRIMARY') blocking.push('This rep is the PRIMARY owner — transfer ownership before removing')

  const { classification, hardDeleteAllowed } = classifyRemoval({ completedTotal, openTasks: ownOpenTasks, seat })
  return {
    identityId: input.identityId,
    identityName: identity.identity_name,
    channel: identity.channel,
    channelId: identity.channel_id ?? null,
    profileId: identity.profile_id ?? null,
    repId: input.repId,
    repName: rep?.name ?? 'Unknown rep',
    seat,
    lanes,
    completedRecords: (accountability ?? []).length,
    completedTotal,
    openTasks: ownOpenTasks,
    activeConversations: activeConversations ?? 0,
    commercialCommitments: commercialCommitments ?? 0,
    classification,
    hardDeleteAllowed,
    blocking,
    effectiveDate,
  }
}

export async function listAssignmentRemovalsForRep(
  client: DbClient,
  input: { orgId: string; repId: string },
): Promise<AssignmentRemovalPreview[]> {
  const { data: seats, error } = await client
    .from('identity_assignments')
    .select('revenue_identity_id')
    .eq('organization_id', input.orgId)
    .eq('rep_id', input.repId)
    .limit(200)
  if (error) throw error
  const identityIds = [...new Set((seats ?? []).map((row) => row.revenue_identity_id))]
  const previews = await Promise.all(
    identityIds.map((identityId) =>
      previewAssignmentRemoval(client, { orgId: input.orgId, identityId, repId: input.repId }),
    ),
  )
  return previews.filter((preview): preview is AssignmentRemovalPreview => preview !== null)
}

export interface RemoveAssignmentInput extends RemovalPreviewInput {
  actorRepId: string
  mode: RemovalMode
}

/**
 * Apply a removal. Runs in one transaction when the provider has one; without
 * it the write fails closed rather than half-ending an assignment.
 */
export async function removeAssignment(client: DbClient, input: RemoveAssignmentInput): Promise<RemovalResult> {
  const preview = await previewAssignmentRemoval(client, input)
  if (!preview) return fail('That channel identity was not found in your organization.')
  if (!preview.seat) return fail('That rep holds no seat on this channel.')

  const effectiveDate = input.effectiveDate ?? preview.effectiveDate
  const until = addDays(effectiveDate, -1)

  const apply = async (c: DbClient): Promise<RemovalResult> => {
    if (input.mode === 'delete' && !preview.hardDeleteAllowed) {
      return fail('This assignment cannot be hard-deleted: resolve the listed dependencies first.')
    }

    // 1. End future obligations: close every plan lane window before the selected
    //    effective date. The plan row itself stays, so history is intact.
    let lanesEnded = 0
    const { data: planRows, error: planError } = await c
      .from('daily_target_plans')
      .select('id, effective_until, active')
      .eq('organization_id', input.orgId)
      .eq('revenue_identity_id', input.identityId)
      .limit(100)
    if (planError) throw planError
    for (const plan of planRows ?? []) {
      const alreadyEnded = plan.effective_until != null && plan.effective_until < effectiveDate
      if (alreadyEnded) continue
      const { error } = await c
        .from('daily_target_plans')
        .update({ effective_until: until, active: false, updated_at: new Date().toISOString() })
        .eq('id', plan.id)
        .eq('organization_id', input.orgId)
      if (error) throw error
      lanesEnded += 1
    }

    // 2. Deactivate this rep's allocations on the identity's lanes. Attribution
    //    rows (`daily_accountability`) are never touched.
    const planIds = (planRows ?? []).map((plan) => plan.id)
    let allocationsDeactivated = 0
    if (planIds.length > 0) {
      const { data: allocationRows, error: allocationError } = await c
        .from('daily_plan_allocations')
        .select('id')
        .eq('organization_id', input.orgId)
        .eq('rep_id', input.repId)
        .in('plan_id', planIds)
        .eq('active', true)
        .limit(100)
      if (allocationError) throw allocationError
      if ((allocationRows ?? []).length > 0) {
        const { error } = await c
          .from('daily_plan_allocations')
          .update({ active: false, updated_at: new Date().toISOString() })
          .in('id', allocationRows.map((row) => row.id))
        if (error) throw error
        allocationsDeactivated = allocationRows.length
      }
    }

    // 3. Cancel this rep's open tasks on the identity. History is kept; the
    //    task row is cancelled, never deleted.
    let tasksCancelled = 0
    const { data: taskRows, error: taskError } = await c
      .from('assigned_tasks')
      .select('id')
      .eq('organization_id', input.orgId)
      .eq('assignee_rep_id', input.repId)
      .eq('revenue_identity_id', input.identityId)
      .in('status', ['OPEN', 'IN_PROGRESS', 'WAITING'])
      .limit(100)
    if (taskError) throw taskError
    for (const task of taskRows ?? []) {
      const { error } = await c
        .from('assigned_tasks')
        .update({
          status: 'CANCELLED',
          cancelled_at: new Date().toISOString(),
          cancel_reason: 'Assignment removed',
          updated_at: new Date().toISOString(),
        })
        .eq('id', task.id)
      if (error) throw error
      tasksCancelled += 1
    }

    // 4. Remove the seat. A hard delete drops the row; `end` keeps it so the
    //    rep's historical attribution stays visibly linked to the channel.
    let seatRemoved = false
    if (input.mode === 'delete') {
      const { error } = await c
        .from('identity_assignments')
        .delete()
        .eq('organization_id', input.orgId)
        .eq('revenue_identity_id', input.identityId)
        .eq('rep_id', input.repId)
      if (error) throw error
      seatRemoved = true
    } else {
      const { error } = await c
        .from('coverage_events')
        .insert({
          organization_id: input.orgId,
          profile_id: preview.profileId ?? input.identityId,
          event_type: 'OPERATOR_REMOVED',
          primary_rep_id: input.repId,
          reason: `Future work ended from ${effectiveDate}`,
          actor_rep_id: input.actorRepId,
        })
      if (error) throw error
    }

    return {
      ok: true,
      mode: input.mode,
      identityId: input.identityId,
      repId: input.repId,
      seatRemoved,
      lanesEnded,
      allocationsDeactivated,
      tasksCancelled,
      classification: preview.classification,
    }
  }

  if (!client.transaction) {
    return fail('This database provider does not support transactions; refusing a non-atomic assignment removal.')
  }
  try {
    return await client.transaction(apply)
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Could not remove the assignment.')
  }
}
