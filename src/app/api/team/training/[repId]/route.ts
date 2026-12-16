import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  TRAINING_CURRICULUM,
  TRAINING_CURRICULUM_KEY,
  TRAINING_CURRICULUM_VERSION,
} from '@/lib/training/curriculum'
import {
  getPublishedCurriculum,
  toTrainingDays,
  trainingCurriculumStamp,
} from '@/lib/training/curriculum-service'
import {
  curriculumWithProgress,
  listTrainingProgress,
  listTrainingProgressEvents,
  projectRepReadiness,
} from '@/lib/training/service'

export const dynamic = 'force-dynamic'

/** GET /api/team/training/[repId] — one rep's curriculum and progress (manager). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ repId: string }> },
) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
  }
  const { repId } = await params

  const client = await createServerSupabase()
  const [repResult, published, progress, events] = await Promise.all([
    client
      .from('reps')
      .select('id, name')
      .eq('id', repId)
      .eq('organization_id', auth.orgId)
      .maybeSingle(),
    getPublishedCurriculum(client, auth.orgId),
    listTrainingProgress(client, auth.orgId, repId),
    listTrainingProgressEvents(client, auth.orgId, repId).catch(() => []),
  ])
  if (!repResult.data) return NextResponse.json({ error: 'Rep not found.' }, { status: 404 })
  const repRow = repResult.data

  const days = published ? toTrainingDays(published) : TRAINING_CURRICULUM
  const withProgress = curriculumWithProgress(progress, days, events)
  return NextResponse.json({
    repId,
    name: repRow.name as string,
    key: TRAINING_CURRICULUM_KEY,
    version: published
      ? trainingCurriculumStamp(published.key, published.version)
      : TRAINING_CURRICULUM_VERSION,
    curriculumVersion: published?.version ?? null,
    readiness: projectRepReadiness(progress, days),
    // The manager review reads status/score/answer from `days`, so the progress
    // projection is merged in: curriculum rows alone carry none of them and the
    // review would default every exercise to "submitted".
    days: withProgress.map((entry) => ({
      id: entry.day.id,
      day: entry.day.day,
      title: entry.day.title,
      skills: entry.day.skills,
      exercises: entry.day.exercises.map((exercise) => {
        const row = entry.exercises.find((item) => item.id === exercise.id)
        return {
          id: exercise.id,
          kind: exercise.kind,
          prompt: exercise.prompt,
          status: row?.status ?? 'not_started',
          score: row?.score ?? null,
          answer: row?.answer ?? null,
          feedback: row?.feedback ?? null,
          reviewedBy: row?.reviewedBy ?? null,
          submissions: row?.submissions ?? 0,
          verifiedAt: row?.verifiedAt ?? null,
          hasCoaching: (row?.history ?? []).some((event) => event.eventType === 'needs_coaching'),
        }
      }),
    })),
    progress: withProgress,
  })
}
