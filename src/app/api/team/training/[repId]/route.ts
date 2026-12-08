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
  const [repResult, published, progress] = await Promise.all([
    client
      .from('reps')
      .select('id, name')
      .eq('id', repId)
      .eq('organization_id', auth.orgId)
      .maybeSingle(),
    getPublishedCurriculum(client, auth.orgId),
    listTrainingProgress(client, auth.orgId, repId),
  ])
  if (!repResult.data) return NextResponse.json({ error: 'Rep not found.' }, { status: 404 })
  const repRow = repResult.data

  const days = published ? toTrainingDays(published) : TRAINING_CURRICULUM
  return NextResponse.json({
    repId,
    name: repRow.name as string,
    key: TRAINING_CURRICULUM_KEY,
    version: published
      ? trainingCurriculumStamp(published.key, published.version)
      : TRAINING_CURRICULUM_VERSION,
    curriculumVersion: published?.version ?? null,
    readiness: projectRepReadiness(progress, days),
    days: days.map((day) => ({
      id: day.id,
      day: day.day,
      title: day.title,
      skills: day.skills,
      exercises: day.exercises,
    })),
    progress: curriculumWithProgress(progress, days),
  })
}
