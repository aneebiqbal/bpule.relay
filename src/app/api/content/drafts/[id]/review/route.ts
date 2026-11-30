import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/current'
import { getAuthContext } from '@/lib/auth/organization'
import { getDbClient } from '@/lib/db/provider'
import { notifyOnce } from '@/lib/notifications/deliver'
import {
  getAssignmentStore,
  ReviewAction,
  ReviewConflictError,
  ReviewForbiddenError,
  ReviewNotFoundError,
  ReviewValidationError,
  type DraftReviewState,
  type ReviewActor,
} from '@/lib/content/collaboration/store'

export const dynamic = 'force-dynamic'

const ACTIONS: readonly ReviewAction[] = ['assign', 'submit', 'approve', 'request_changes']

interface ResolvedActor {
  actor: ReviewActor
  authUserId: string
}

/**
 * The route authorizes by the draft's persona organization and the caller's
 * organization role. Cross-organization drafts are rejected inside the store;
 * this only turns the result into the right HTTP status.
 */
async function resolveActor(): Promise<ResolvedActor | null> {
  const user = await getCurrentUser()
  if (!user) return null
  // Canonical org role. A failed lookup propagates: degrading to a weaker role
  // here would silently turn a forbidden action into a permitted one.
  const authCtx = await getAuthContext()
  const role = authCtx?.organizationRole ?? (user.rep.role === 'admin' ? 'ADMIN' : 'MEMBER')
  return {
    actor: { repId: user.rep.id, organizationId: user.organization.id, role },
    authUserId: user.authUserId,
  }
}

function errorResponse(err: unknown): NextResponse {
  if (err instanceof ReviewNotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 })
  }
  if (err instanceof ReviewForbiddenError) {
    return NextResponse.json({ error: err.message }, { status: 403 })
  }
  if (err instanceof ReviewValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 })
  }
  if (err instanceof ReviewConflictError) {
    return NextResponse.json(
      { error: err.message, currentUpdatedAt: err.currentUpdatedAt },
      { status: 409 },
    )
  }
  console.error('[content/drafts/review] failed:', err instanceof Error ? err.message : String(err))
  return NextResponse.json({ error: 'Failed to update review' }, { status: 500 })
}

/**
 * Reuses the one notification writer (`notifyOnce`) — no second system. The
 * custom `draft_*` types currently classify as `system`; add them to
 * `categoryForType` when a dedicated category is wanted.
 *
 * Notifications are best-effort: a delivery failure must never roll back an
 * accepted review decision.
 */
async function notifyTransition(
  state: DraftReviewState,
  actor: ReviewActor,
  action: ReviewAction,
  authUserId: string,
): Promise<void> {
  let recipientId: string | null = null
  let type: string | null = null
  let title = ''

  switch (action) {
    case 'assign':
      recipientId = state.reviewerId
      type = 'draft_reviewer_assigned'
      title = 'Assigned to review a Studio draft'
      break
    case 'submit':
      recipientId = state.reviewerId
      type = 'draft_review_requested'
      title = 'Studio draft submitted for review'
      break
    case 'approve':
      recipientId = state.ownerRepId
      type = 'draft_approved'
      title = 'Your Studio draft was approved'
      break
    case 'request_changes':
      recipientId = state.ownerRepId
      type = 'draft_changes_requested'
      title = 'Changes requested on your Studio draft'
      break
  }

  if (!recipientId || !type || recipientId === actor.repId) return

  const stamp = state.reviewedAt ?? state.submittedForReviewAt ?? new Date().toISOString()
  try {
    const client = await getDbClient(authUserId)
    const suffix = action === 'assign' ? `${stamp}:${recipientId}` : stamp
    await notifyOnce(client, {
      organizationId: state.organizationId,
      recipientId,
      type,
      title,
      body: 'Open the Studio draft to see the details.',
      link: `/studio/drafts/${state.draftId}`,
      dedupeKey: `draft_review:${state.draftId}:${action}:${suffix}`,
    })
  } catch (err) {
    console.warn('[content/drafts/review] notification failed:', err instanceof Error ? err.message : String(err))
  }
}

/** GET /api/content/drafts/[id]/review — review state, history and reviewers. */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const resolved = await resolveActor()
  if (!resolved) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const { id } = await params
  try {
    const store = getAssignmentStore()
    const state = await store.getReviewState(id, resolved.actor)
    if (!state) return NextResponse.json({ error: 'Draft not found' }, { status: 404 })
    const [events, reviewers] = await Promise.all([
      store.listEvents(id, resolved.actor),
      store.getReviewersForOrg(state.organizationId),
    ])
    return NextResponse.json({ state, events, reviewers })
  } catch (err) {
    return errorResponse(err)
  }
}

/**
 * POST /api/content/drafts/[id]/review
 * Body: { action: 'assign'|'submit'|'approve'|'request_changes',
 *         reviewerId?, note?, expectedUpdatedAt? }
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const resolved = await resolveActor()
  if (!resolved) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const body = (await req.json().catch(() => null)) as {
    action?: unknown
    reviewerId?: unknown
    note?: unknown
    expectedUpdatedAt?: unknown
  } | null

  const action = body?.action
  if (typeof action !== 'string' || !ACTIONS.includes(action as ReviewAction)) {
    return NextResponse.json({ error: 'action must be assign, submit, approve or request_changes' }, { status: 400 })
  }
  const reviewAction = action as ReviewAction

  const rawReviewerId = body?.reviewerId
  if (rawReviewerId !== undefined && rawReviewerId !== null && typeof rawReviewerId !== 'string') {
    return NextResponse.json({ error: 'reviewerId must be a string or null' }, { status: 400 })
  }
  const rawNote = body?.note
  if (rawNote !== undefined && rawNote !== null && typeof rawNote !== 'string') {
    return NextResponse.json({ error: 'note must be a string or null' }, { status: 400 })
  }
  const rawExpected = body?.expectedUpdatedAt
  if (rawExpected !== undefined && rawExpected !== null && typeof rawExpected !== 'string') {
    return NextResponse.json({ error: 'expectedUpdatedAt must be a string or null' }, { status: 400 })
  }

  const { id } = await params
  const store = getAssignmentStore()

  try {
    let state: DraftReviewState
    if (reviewAction === 'assign') {
      state = await store.setReviewer({
        draftId: id,
        actor: resolved.actor,
        reviewerId: rawReviewerId ?? null,
      })
    } else if (reviewAction === 'submit') {
      state = await store.submitForReview({ draftId: id, actor: resolved.actor })
    } else {
      state = await store.review({
        draftId: id,
        actor: resolved.actor,
        decision: reviewAction,
        note: rawNote ?? null,
        expectedUpdatedAt: rawExpected ?? undefined,
      })
    }

    await notifyTransition(state, resolved.actor, reviewAction, resolved.authUserId)
    return NextResponse.json({ state })
  } catch (err) {
    return errorResponse(err)
  }
}
