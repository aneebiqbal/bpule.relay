import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { createAssignedTask, resolveTaskAssigneeScope } from '@/lib/tasks/assigned-tasks'
import { canPerformTeamAction, parseTaskDraft } from '@/lib/team/command-center'
import type { AssignedTaskKind, UnifiedTaskPriority } from '@/lib/tasks/types'
import type { DbClient } from '@/lib/db/types'

export const dynamic = 'force-dynamic'

/** A duplicate click / retry within this window must not create a second task. */
const DUPLICATE_WINDOW_MS = 5 * 60 * 1000

/**
 * Team → Work quick create. One canonical writer (`createAssignedTask`) for
 * every assignee, so multi-assign work shares the same validation, audit and
 * notification path as a single assignment.
 */
async function findRecentDuplicate(
  client: DbClient,
  auth: { orgId: string; repId: string },
  title: string,
  assigneeRepId: string,
): Promise<string | null> {
  const since = new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString()
  const { data } = await client
    .from('assigned_tasks')
    .select('id')
    .eq('organization_id', auth.orgId)
    .eq('assignee_rep_id', assigneeRepId)
    .eq('title', title)
    .eq('created_by_rep_id', auth.repId)
    .gte('created_at', since)
    .limit(1)
  return (data?.[0] as { id: string } | undefined)?.id ?? null
}

export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (
    !canPerformTeamAction(
      { isOwner: auth.isOwner, isAdmin: auth.isAdmin, isManager: auth.isManager, capabilities: auth.capabilities },
      'task.create',
    )
  ) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const draft = parseTaskDraft(body)
  if (!draft.ok) return NextResponse.json({ error: draft.errors.join(' ') }, { status: 400 })
  const value = draft.value

  const store = await createScoutStore()
  const client = store.getSupabaseClient()
  const scope = await resolveTaskAssigneeScope(client, auth)
  if (scope.assigneeIds) {
    const outside = value.assigneeRepIds.find((repId) => !scope.assigneeIds!.includes(repId))
    if (outside) return NextResponse.json({ error: 'An assignee is outside your team scope.' }, { status: 403 })
  }

  // Duplicate: copy the source task's canonical fields, then create one row per
  // assignee. A repeat submission inside the window is a no-op, never a clone.
  let fields: {
    title: string
    description: string | null
    kind: AssignedTaskKind
    priority: UnifiedTaskPriority
    dueAt: string | null
    leadId: string | null
    jobId: string | null
    profileId: string | null
    revenueIdentityId: string | null
    quantityTarget: number | null
  } = {
    title: value.title,
    description: value.description,
    kind: value.kind as AssignedTaskKind,
    priority: value.priority as UnifiedTaskPriority,
    dueAt: value.dueAt,
    leadId: null,
    jobId: null,
    profileId: value.profileId,
    revenueIdentityId: value.revenueIdentityId,
    quantityTarget: null,
  }
  if (typeof body.duplicateOf === 'string' && body.duplicateOf) {
    const { data: source } = await client
      .from('assigned_tasks')
      .select('id, title, description, kind, priority, due_at, lead_id, job_id, profile_id, revenue_identity_id, quantity_target')
      .eq('id', body.duplicateOf)
      .eq('organization_id', auth.orgId)
      .maybeSingle()
    if (!source) return NextResponse.json({ error: 'Source task not found.' }, { status: 404 })
    fields = {
      title: source.title,
      description: source.description,
      kind: source.kind as AssignedTaskKind,
      priority: source.priority as UnifiedTaskPriority,
      dueAt: source.due_at,
      leadId: source.lead_id,
      jobId: source.job_id,
      profileId: source.profile_id,
      revenueIdentityId: source.revenue_identity_id,
      quantityTarget: source.quantity_target,
    }
  }

  const results: Array<{ assigneeRepId: string; taskId: string | null; duplicate: boolean; error: string | null }> = []
  for (const assigneeRepId of value.assigneeRepIds) {
    const duplicateId = await findRecentDuplicate(client, auth, fields.title, assigneeRepId)
    if (duplicateId) {
      results.push({ assigneeRepId, taskId: duplicateId, duplicate: true, error: null })
      continue
    }
    try {
      const row = await createAssignedTask(client, auth, {
        assigneeRepId,
        kind: fields.kind,
        title: fields.title,
        description: fields.description,
        priority: fields.priority,
        dueAt: fields.dueAt,
        leadId: fields.leadId,
        jobId: fields.jobId,
        profileId: fields.profileId,
        revenueIdentityId: fields.revenueIdentityId,
        quantityTarget: fields.quantityTarget,
      })
      results.push({ assigneeRepId, taskId: row.id, duplicate: false, error: null })
    } catch (error) {
      results.push({
        assigneeRepId,
        taskId: null,
        duplicate: false,
        error: error instanceof Error ? error.message : 'Could not create the task.',
      })
    }
  }

  return NextResponse.json({ ok: true, results }, { status: 201 })
}
