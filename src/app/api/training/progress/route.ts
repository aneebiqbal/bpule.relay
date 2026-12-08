import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { getPublishedTrainingScope } from '@/lib/training/curriculum-service'
import { upsertTrainingProgress, type TrainingStatus } from '@/lib/training/service'

export const dynamic = 'force-dynamic'

const STATUSES: readonly TrainingStatus[] = ['not_started', 'in_progress', 'submitted', 'passed', 'needs_coaching']

/** POST /api/training/progress — a trainee updates their own exercise. */
export async function POST(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const body = (await request.json().catch(() => null)) as {
    exerciseId?: string
    status?: string
    answer?: string
  } | null
  if (!body?.exerciseId) return NextResponse.json({ error: 'exerciseId is required.' }, { status: 400 })
  const status = STATUSES.includes(body.status as TrainingStatus) ? (body.status as TrainingStatus) : 'in_progress'
  if (status === 'passed' || status === 'needs_coaching') {
    // A trainee never passes or coaches themselves — that is a manager review.
    return NextResponse.json({ error: 'Only a manager can set that status.' }, { status: 403 })
  }
  const answer = typeof body.answer === 'string' ? body.answer.slice(0, 8000) : undefined

  const client = await createServerSupabase()
  try {
    const scope = await getPublishedTrainingScope(client, auth.orgId)
    await upsertTrainingProgress(
      client,
      auth.orgId,
      auth.repId,
      body.exerciseId,
      { status, answer },
      scope ?? undefined,
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    const status = message === 'UNKNOWN_EXERCISE' ? 404 : 400
    return NextResponse.json({ error: message }, { status })
  }
  return NextResponse.json({ ok: true })
}
