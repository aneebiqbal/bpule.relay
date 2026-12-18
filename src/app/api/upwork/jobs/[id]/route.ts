import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { canTransition, type UpworkJobStatus } from '@/lib/upwork/lifecycle'
import { canActOnUpworkJob } from '@/lib/upwork/scope'
import { cancelAssignedTask } from '@/lib/tasks/assigned-tasks'
import { notifyForEvent } from '@/lib/notifications/deliver'
import { emitAction } from '@/lib/action-ledger'
import { alreadyRecorded, upworkOutcomeRecording } from '@/lib/upwork/outcomes'
import type { UpworkApplication } from '@/lib/domain/types'

const VALID_STATUSES: UpworkJobStatus[] = [
  'SAVED', 'DRAFT_READY', 'APPLIED', 'CLIENT_REPLIED', 'INTERVIEW', 'WON', 'LOST', 'ARCHIVED',
]

/** Statuses the PATCH route may set. APPLIED is only set by the apply route. */
const PATCHABLE_STATUSES: UpworkJobStatus[] = [
  'DRAFT_READY', 'CLIENT_REPLIED', 'INTERVIEW', 'WON', 'LOST', 'ARCHIVED', 'SAVED',
]

async function cancelPendingFollowUpTasks(
  store: Awaited<ReturnType<typeof createScoutStore>>,
  authCtx: NonNullable<Awaited<ReturnType<typeof getAuthContext>>>,
  jobId: string,
  reason: string,
): Promise<void> {
  const client = store.getSupabaseClient()
  const { data: tasks } = await client
    .from('assigned_tasks')
    .select('id')
    .eq('job_id', jobId)
    .eq('kind', 'FOLLOW_UP')
    .in('status', ['OPEN', 'IN_PROGRESS'])
  for (const task of tasks ?? []) {
    try {
      await cancelAssignedTask(client, authCtx, task.id as string, reason)
    } catch {
      // A task that cannot be cancelled must not block the lifecycle change.
    }
  }
}

/**
 * PATCH /api/upwork/jobs/[id]
 * Body: { status?, decision?: 'apply'|'skip', reason? }
 *
 * One canonical transition per call. Client replies, interviews and outcomes
 * persist their timestamps on the application and emit exactly one event.
 * A decision may accompany a transition or stand alone; a skip requires a reason.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  let body: { status?: string; decision?: string; reason?: string; screeningQuestions?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 })
  }

  // Exact client questions may be recorded from the real application form when
  // the paste never showed them. They are always a list of non-empty strings.
  const screeningQuestions = body.screeningQuestions === undefined
    ? undefined
    : Array.isArray(body.screeningQuestions) && body.screeningQuestions.every((q) => typeof q === 'string')
      ? (body.screeningQuestions as string[])
      : null
  if (screeningQuestions === null) {
    return NextResponse.json({ error: 'screeningQuestions must be an array of strings.' }, { status: 400 })
  }

  const decision = body.decision === 'apply' || body.decision === 'skip' ? body.decision : null
  if (body.decision != null && !decision) {
    return NextResponse.json({ error: "Decision must be 'apply' or 'skip'." }, { status: 400 })
  }
  const decisionReason = typeof body.reason === 'string' ? body.reason.trim() : null
  // A skip without a reason is an archive, not a decision: the whole point is
  // that the queue can explain why a job was not pursued.
  if (decision === 'skip' && !decisionReason) {
    return NextResponse.json({ error: 'A skip requires a reason.' }, { status: 400 })
  }

  if (body.status && !VALID_STATUSES.includes(body.status as UpworkJobStatus)) {
    return NextResponse.json(
      { error: `Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}` },
      { status: 400 },
    )
  }
  if (body.status === 'APPLIED') {
    return NextResponse.json(
      { error: 'Use the apply confirmation to submit an application.' },
      { status: 400 },
    )
  }
  if (body.status && !PATCHABLE_STATUSES.includes(body.status as UpworkJobStatus)) {
    return NextResponse.json({ error: 'That status cannot be set here.' }, { status: 400 })
  }

  const store = await createScoutStore()
  const authCtx = await getAuthContext()
  if (!authCtx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const job = await store.getUpworkJob(id)
  if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
  if (job.organizationId !== authCtx.orgId) {
    return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
  }
  const repScope = await store.resolveUpworkRepScope()
  if (!canActOnUpworkJob(repScope, job.ownerRepId)) {
    return NextResponse.json({ error: 'You do not have access to this job.' }, { status: 403 })
  }

  const next = body.status as UpworkJobStatus | undefined
  if (next && !canTransition(job.status, next)) {
    return NextResponse.json(
      { error: `Cannot move from ${job.status} to ${next}.` },
      { status: 400 },
    )
  }

  const application: UpworkApplication | null = await store.getUpworkApplication(id)
  const now = new Date().toISOString()
  const outcome = next ? upworkOutcomeRecording(next) : null

  // Lifecycle timestamps live on the application, never on message rows, and
  // are first-write-wins so a repeated PATCH cannot move the recorded time.
  if (outcome && application && !alreadyRecorded(application, outcome)) {
    if (outcome.timestampField === 'firstReplyAt') {
      await store.updateUpworkApplication(application.id, {
        firstReplyAt: application.firstReplyAt ?? now,
        latestReplyAt: now,
      })
    } else {
      await store.updateUpworkApplication(application.id, { [outcome.timestampField]: application[outcome.timestampField] ?? now })
    }
  }
  if (next === 'ARCHIVED' && application) {
    await store.updateUpworkApplication(application.id, { status: 'archived', archivedAt: now })
  }

  // One write carries the status transition and, when present, the rep's
  // apply/skip reasoning. Both are scoped to the caller's Upwork ownership.
  await store.updateUpworkJob(id, {
    status: next,
    // Omitted keys must not clear an earlier decision on a plain status move.
    decision: decision ?? undefined,
    decisionReason: decision ? decisionReason : undefined,
    decidedBy: decision ? authCtx.repId : undefined,
    screeningQuestions,
  }, repScope)
  if (next === 'SAVED') {
    // BUG-44: the save itself is an action, counted immediately and once.
    await store.creditUpworkJobSaved(id, authCtx.repId)
  }

  if (next) {
    const eventFor: Partial<Record<UpworkJobStatus,
      | 'UPWORK_CLIENT_REPLIED'
      | 'UPWORK_INTERVIEW'
      | 'UPWORK_WON'
      | 'UPWORK_LOST'
      | 'UPWORK_ARCHIVED'
      | 'UPWORK_PROPOSAL_PREPARED'
      | 'UPWORK_JOB_SAVED'>> = {
      ARCHIVED: 'UPWORK_ARCHIVED',
      DRAFT_READY: 'UPWORK_PROPOSAL_PREPARED',
      SAVED: 'UPWORK_JOB_SAVED',
    }
    const actionType = outcome?.eventType ?? eventFor[next]
    if (actionType) {
      try {
        await emitAction({
          orgId: authCtx.orgId,
          actionType,
          actorType: 'rep',
          actorId: authCtx.repId,
          jobId: id,
          senderProfileId: application?.personProfileId ?? null,
          channel: 'upwork',
          idempotencyKey: `upwork_${next.toLowerCase()}:${id}`,
        })
      } catch { /* ledger must never break domain operations */ }
    }

    // The client replied or the job closed: no follow-up is owed.
    if (outcome?.cancelFollowUps) {
      await cancelPendingFollowUpTasks(store, authCtx, id, `Job moved to ${next}`)
    }

    try {
      if (next === 'CLIENT_REPLIED') {
        await notifyForEvent(store.getSupabaseClient(), authCtx.orgId, {
          kind: 'UPWORK_CLIENT_REPLIED',
          jobId: id,
          ownerRepId: job.ownerRepId,
          actorRepId: authCtx.repId,
          title: job.title,
        })
      } else if (next === 'INTERVIEW') {
        await notifyForEvent(store.getSupabaseClient(), authCtx.orgId, {
          kind: 'UPWORK_INTERVIEW',
          jobId: id,
          ownerRepId: job.ownerRepId,
          actorRepId: authCtx.repId,
          title: job.title,
        })
      }
    } catch { /* notifications must never block the lifecycle */ }
  }

  return NextResponse.json({ ok: true })
}

/**
 * DELETE /api/upwork/jobs/[id]
 * Safe delete only: untouched saved/draft jobs with no application, reply or
 * follow-up history. Applied jobs archive; they never delete.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const store = await createScoutStore()
  const authCtx = await getAuthContext()
  if (!authCtx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const job = await store.getUpworkJob(id)
  if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
  if (job.organizationId !== authCtx.orgId) {
    return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
  }
  const repScope = await store.resolveUpworkRepScope()
  if (!canActOnUpworkJob(repScope, job.ownerRepId)) {
    return NextResponse.json({ error: 'You do not have access to this job.' }, { status: 403 })
  }

  try {
    await store.deleteUpworkJob(id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not delete this job.' },
      { status: 400 },
    )
  }
}
