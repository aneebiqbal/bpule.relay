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
import { curriculumWithProgress, listTrainingProgress, listTrainingProgressEvents } from '@/lib/training/service'

export const dynamic = 'force-dynamic'

/** GET /api/training — the published curriculum with the caller's progress. */
export async function GET() {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const client = await createServerSupabase()
  const [published, progress, events] = await Promise.all([
    getPublishedCurriculum(client, auth.orgId),
    listTrainingProgress(client, auth.orgId, auth.repId),
    listTrainingProgressEvents(client, auth.orgId, auth.repId).catch(() => []),
  ])
  // No published row yet (fresh org before the seed) falls back to static v1.
  const days = published ? toTrainingDays(published) : TRAINING_CURRICULUM
  return NextResponse.json({
    key: TRAINING_CURRICULUM_KEY,
    version: published
      ? trainingCurriculumStamp(published.key, published.version)
      : TRAINING_CURRICULUM_VERSION,
    curriculumVersion: published?.version ?? null,
    totalExercises: days.reduce((count, day) => count + day.exercises.length, 0),
    days: days.map((day) => ({
      id: day.id,
      day: day.day,
      title: day.title,
      summary: day.summary,
      skills: day.skills,
      durationMinutes: day.durationMinutes,
      exercises: day.exercises,
    })),
    progress: curriculumWithProgress(progress, days, events),
  })
}
