import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  addExercise,
  removeExercise,
  updateDay,
  updateExercise,
} from '@/lib/training/curriculum-service'

export const dynamic = 'force-dynamic'

function errorStatus(message: string): number {
  if (message === 'TRAINING_CURRICULUM_NOT_FOUND') return 404
  if (
    /^INVALID_/.test(message) ||
    message === 'TRAINING_CURRICULUM_NOT_DRAFT' ||
    message === 'TRAINING_CURRICULUM_DAY_NOT_FOUND' ||
    message === 'TRAINING_CURRICULUM_EXERCISE_NOT_FOUND'
  ) {
    return 400
  }
  return 500
}

/**
 * PATCH /api/team/training/curriculum/[id] — edit a draft. The route id is the
 * owning curriculum, which keeps stable exercise ids unambiguous across
 * versions of the same program.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
  }
  const { id } = await params

  const body = (await request.json().catch(() => null)) as {
    action?: string
    dayId?: string
    exerciseId?: string
    patch?: Record<string, unknown>
    input?: Record<string, unknown>
  } | null
  if (!body?.action) return NextResponse.json({ error: 'action is required.' }, { status: 400 })

  const client = await createServerSupabase()
  try {
    if (body.action === 'day') {
      if (!body.dayId) return NextResponse.json({ error: 'dayId is required.' }, { status: 400 })
      const day = await updateDay(client, auth.orgId, body.dayId, body.patch ?? {})
      return NextResponse.json({ day })
    }
    if (body.action === 'exercise') {
      if (!body.exerciseId) {
        return NextResponse.json({ error: 'exerciseId is required.' }, { status: 400 })
      }
      const exercise = await updateExercise(
        client,
        auth.orgId,
        id,
        body.exerciseId,
        body.patch ?? {},
      )
      return NextResponse.json({ exercise })
    }
    if (body.action === 'addExercise') {
      if (!body.dayId) return NextResponse.json({ error: 'dayId is required.' }, { status: 400 })
      const input = body.input ?? {}
      const exercise = await addExercise(client, auth.orgId, body.dayId, {
        id: typeof input.id === 'string' ? input.id : undefined,
        kind: input.kind as never,
        prompt: typeof input.prompt === 'string' ? input.prompt : '',
        expectedPoints: Array.isArray(input.expectedPoints) ? (input.expectedPoints as string[]) : [],
        rubric: Array.isArray(input.rubric) ? (input.rubric as string[]) : [],
        position: typeof input.position === 'number' ? input.position : undefined,
        status: input.status === 'draft' ? 'draft' : 'published',
      })
      return NextResponse.json({ exercise })
    }
    if (body.action === 'removeExercise') {
      if (!body.exerciseId) {
        return NextResponse.json({ error: 'exerciseId is required.' }, { status: 400 })
      }
      await removeExercise(client, auth.orgId, id, body.exerciseId)
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: errorStatus(message) })
  }
}
