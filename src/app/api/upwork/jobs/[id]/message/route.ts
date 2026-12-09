import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { canActOnUpworkJob } from '@/lib/upwork/scope'
import { cancelAssignedTask } from '@/lib/tasks/assigned-tasks'
import { notifyForEvent } from '@/lib/notifications/deliver'
import { emitAction } from '@/lib/action-ledger'

/**
 * POST /api/upwork/jobs/[id]/message
 * Body: { text, direction?: 'inbound' | 'outbound' }
 *
 * Inbound client messages are stored as inbound communication — never as a
 * proposal draft — and move an applied job to CLIENT_REPLIED with real
 * first/last reply timestamps. Outbound messages are history only.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  let body: { text?: string; direction?: 'inbound' | 'outbound'; type?: 'followup' | 'reply'; repId?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 })
  }

  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!text) return NextResponse.json({ error: 'text is required.' }, { status: 400 })

  const store = await createScoutStore()
  const job = await store.getUpworkJob(id)
  if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 })

  const authCtx = await getAuthContext()
  if (!authCtx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (job.organizationId !== authCtx.orgId) {
    return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
  }
  // Same operational scope as reply/followup: manager in scope, rep self.
  const repScope = await store.resolveUpworkRepScope()
  if (!canActOnUpworkJob(repScope, job.ownerRepId)) {
    return NextResponse.json({ error: 'You do not have access to this job.' }, { status: 403 })
  }
  const requestedRepId = typeof body.repId === 'string' ? body.repId : null
  const isAdmin = Boolean(authCtx.isAdmin || authCtx.isOwner)
  let actingRepId = authCtx.repId
  if (requestedRepId && requestedRepId !== authCtx.repId) {
    const managerInScope = Boolean(authCtx.isManager) && canActOnUpworkJob(repScope, requestedRepId)
    if (!isAdmin && !managerInScope) {
      return NextResponse.json({ error: 'Not authorized to act for another rep.' }, { status: 403 })
    }
    if (isAdmin) {
      const { data: repRow } = await store
        .getSupabaseClient()
        .from('reps').select('id').eq('id', requestedRepId).eq('organization_id', authCtx.orgId).maybeSingle()
      if (!repRow) return NextResponse.json({ error: 'That rep is not in your organization.' }, { status: 404 })
      actingRepId = repRow.id as string
    } else {
      actingRepId = requestedRepId
    }
  }

  const direction = body.direction === 'inbound' ? 'inbound' : 'outbound'
  const type: 'followup' | 'reply' =
    body.type === 'followup' || body.type === 'reply'
      ? body.type
      : direction === 'inbound' ? 'reply' : 'followup'

  // A client cannot reply before an application exists.
  if (direction === 'inbound' && (job.status === 'SAVED' || job.status === 'DRAFT_READY')) {
    return NextResponse.json({ error: 'An application must be submitted before a client can reply.' }, { status: 400 })
  }
  const message = await store.logUpworkMessage({
    jobId: id,
    repId: actingRepId,
    type,
    direction,
    body: text,
    senderProfileId: null,
  })

  if (direction === 'inbound' && job.status === 'APPLIED') {
    const now = new Date().toISOString()
    const application = await store.getUpworkApplication(id)
    if (application) {
      await store.updateUpworkApplication(application.id, {
        firstReplyAt: application.firstReplyAt ?? now,
        latestReplyAt: now,
      })
    }
    await store.updateUpworkJob(id, { status: 'CLIENT_REPLIED' })

    try {
      await emitAction({
        orgId: authCtx.orgId,
        actionType: 'UPWORK_CLIENT_REPLIED',
        actorType: 'rep',
        actorId: actingRepId,
        jobId: id,
        senderProfileId: application?.personProfileId ?? null,
        channel: 'upwork',
        idempotencyKey: `upwork_client_replied:${id}:${message.id}`,
      })
    } catch { /* ledger must never break domain operations */ }

    const client = store.getSupabaseClient()
    const { data: tasks } = await client
      .from('assigned_tasks')
      .select('id')
      .eq('job_id', id)
      .eq('kind', 'FOLLOW_UP')
      .in('status', ['OPEN', 'IN_PROGRESS'])
    for (const task of tasks ?? []) {
      try {
        await cancelAssignedTask(client, authCtx, task.id as string, 'Client replied')
      } catch { /* a stuck task must not block the reply */ }
    }

    try {
      await notifyForEvent(client, authCtx.orgId, {
        kind: 'UPWORK_CLIENT_REPLIED',
        jobId: id,
        messageId: message.id,
        ownerRepId: job.ownerRepId,
        actorRepId: actingRepId,
        title: job.title,
      })
    } catch { /* notifications must never block the reply */ }
  }

  return NextResponse.json({ ok: true, message })
}
