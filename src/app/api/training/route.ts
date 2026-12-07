import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  TRAINING_CURRICULUM,
  TRAINING_CURRICULUM_VERSION,
  TRAINING_EXERCISE_COUNT,
} from '@/lib/training/curriculum'
import { curriculumWithProgress, listTrainingProgress } from '@/lib/training/service'

export const dynamic = 'force-dynamic'

/** GET /api/training — the eight-day curriculum with the caller's progress. */
export async function GET() {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const client = await createServerSupabase()
  const progress = await listTrainingProgress(client, auth.orgId, auth.repId)
  return NextResponse.json({
    version: TRAINING_CURRICULUM_VERSION,
    totalExercises: TRAINING_EXERCISE_COUNT,
    days: TRAINING_CURRICULUM.map((day) => ({
      id: day.id,
      day: day.day,
      title: day.title,
      summary: day.summary,
      skills: day.skills,
      durationMinutes: day.durationMinutes,
      exercises: day.exercises,
    })),
    progress: curriculumWithProgress(progress),
  })
}
