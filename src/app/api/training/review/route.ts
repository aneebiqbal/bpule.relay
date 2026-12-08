import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { getPublishedTrainingScope } from '@/lib/training/curriculum-service'
import { maybeOpenCoachingFromReview } from '@/lib/training/coaching'
import { reviewTrainingProgress, type TrainingStatus } from '@/lib/training/service'

export const dynamic = 'force-dynamic'

const STATUSES: readonly TrainingStatus[] = ['not_started', 'in_progress', 'submitted', 'passed', 'needs_coaching']

/** POST /api/training/review — manager scoring, feedback and coaching status. */
export async function POST(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Manager review only.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as {
    repId?: string
    exerciseId?: string
    status?: string
    score?: number | null
    feedback?: string
  } | null
  if (!body?.repId || !body.exerciseId) {
    return NextResponse.json({ error: 'repId and exerciseId are required.' }, { status: 400 })
  }
  const status = body.status && STATUSES.includes(body.status as TrainingStatus)
    ? (body.status as TrainingStatus)
    : undefined
  const score = typeof body.score === 'number' && Number.isFinite(body.score) ? Math.round(body.score) : null

  const client = await createServerSupabase()
  try {
    const scope = await getPublishedTrainingScope(client, auth.orgId)
    await reviewTrainingProgress(
      client,
      auth.orgId,
      body.repId,
      body.exerciseId,
      auth.repId,
      {
        status,
        score,
        feedback: typeof body.feedback === 'string' ? body.feedback.slice(0, 4000) : undefined,
      },
      scope ?? undefined,
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    const status = message === 'UNKNOWN_EXERCISE' ? 404 : 400
    return NextResponse.json({ error: message }, { status })
  }

  // Coaching is a consequence of the review, never a second write that can
  // fail the review. A coaching failure is logged and the review still stands.
  let coaching = null
  try {
    coaching = await maybeOpenCoachingFromReview(
      client,
      auth.orgId,
      body.repId,
      body.exerciseId,
      status,
      auth.repId,
    )
  } catch (error) {
    console.error(
      '[training/review] coaching trigger failed',
      error instanceof Error ? error.message : error,
    )
  }
  return NextResponse.json({ ok: true, coaching })
}
