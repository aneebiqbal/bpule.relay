/**
 * BD onboarding progress service.
 *
 * The curriculum is editable, versioned content (`curriculum-service.ts`) with
 * the static eight-day program as its v1 seed; this module reads and writes
 * per-rep progress. A score is never self-assigned: it is null until a manager
 * reviews, so a trainee cannot mark themselves ready.
 */
import type { DbClient } from '@/lib/db/types'
import {
  TRAINING_CURRICULUM,
  trainingExercise,
  type TrainingDay,
} from './curriculum'
import { getPublishedCurriculum, toTrainingDays } from './curriculum-service'

export type TrainingStatus = 'not_started' | 'in_progress' | 'submitted' | 'passed' | 'needs_coaching'

export interface TrainingProgressRow {
  exerciseId: string
  status: TrainingStatus
  score: number | null
  answer: string | null
  feedback: string | null
  reviewedBy: string | null
  completedAt: string | null
  /** Curriculum version the row was written against; null for legacy rows. */
  curriculumVersion?: string | null
}

export interface ProgressPatch {
  status?: TrainingStatus
  answer?: string | null
  score?: number | null
  feedback?: string | null
}

/**
 * Write context for a progress row. `exerciseIds` is the published set when a
 * DB curriculum is live, so a trainee can submit an exercise a manager added
 * after the static file shipped.
 */
export interface TrainingProgressScope {
  curriculumVersion?: string | null
  exerciseIds?: ReadonlySet<string>
}

const VALID_STATUS: ReadonlySet<string> = new Set([
  'not_started',
  'in_progress',
  'submitted',
  'passed',
  'needs_coaching',
])

export async function listTrainingProgress(
  client: DbClient,
  orgId: string,
  repId: string,
): Promise<TrainingProgressRow[]> {
  const { data, error } = await client
    .from('training_progress')
    .select('exercise_id, status, score, answer, feedback, reviewed_by, completed_at, curriculum_version')
    .eq('organization_id', orgId)
    .eq('rep_id', repId)
    .limit(500)
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    exerciseId: row.exercise_id as string,
    status: row.status as TrainingStatus,
    score: (row.score as number | null) ?? null,
    answer: (row.answer as string | null) ?? null,
    feedback: (row.feedback as string | null) ?? null,
    reviewedBy: (row.reviewed_by as string | null) ?? null,
    completedAt: (row.completed_at as string | null) ?? null,
    curriculumVersion: (row.curriculum_version as string | null) ?? null,
  }))
}

/** A trainee updates their own exercise. `score`/`feedback` are ignored here. */
export async function upsertTrainingProgress(
  client: DbClient,
  orgId: string,
  repId: string,
  exerciseId: string,
  patch: ProgressPatch,
  scope?: TrainingProgressScope,
): Promise<void> {
  const allowed = scope?.exerciseIds
  if (allowed ? !allowed.has(exerciseId) : !trainingExercise(exerciseId)) {
    throw new Error('UNKNOWN_EXERCISE')
  }
  const status = patch.status ?? 'in_progress'
  if (!VALID_STATUS.has(status)) throw new Error('INVALID_STATUS')

  const payload: Record<string, unknown> = {
    organization_id: orgId,
    rep_id: repId,
    exercise_id: exerciseId,
    curriculum_exercise_id: exerciseId,
    status,
    updated_at: new Date().toISOString(),
  }
  if (scope?.curriculumVersion !== undefined) payload.curriculum_version = scope.curriculumVersion
  if (patch.answer !== undefined) payload.answer = patch.answer
  if (status === 'submitted' || status === 'passed') payload.completed_at = new Date().toISOString()

  const { error } = await client
    .from('training_progress')
    .upsert(payload, { onConflict: 'organization_id,rep_id,exercise_id' })
  if (error) throw error
}

/** Manager review: score, feedback and coaching status. */
export async function reviewTrainingProgress(
  client: DbClient,
  orgId: string,
  repId: string,
  exerciseId: string,
  reviewerRepId: string,
  patch: { score?: number | null; feedback?: string | null; status?: TrainingStatus },
  scope?: TrainingProgressScope,
): Promise<void> {
  const allowed = scope?.exerciseIds
  if (allowed ? !allowed.has(exerciseId) : !trainingExercise(exerciseId)) {
    throw new Error('UNKNOWN_EXERCISE')
  }
  if (patch.score !== undefined && patch.score !== null && (patch.score < 0 || patch.score > 100)) {
    throw new Error('INVALID_SCORE')
  }
  if (patch.status && !VALID_STATUS.has(patch.status)) throw new Error('INVALID_STATUS')

  const payload: Record<string, unknown> = {
    reviewed_by: reviewerRepId,
    curriculum_exercise_id: exerciseId,
    updated_at: new Date().toISOString(),
  }
  if (scope?.curriculumVersion !== undefined) payload.curriculum_version = scope.curriculumVersion
  if (patch.score !== undefined) payload.score = patch.score
  if (patch.feedback !== undefined) payload.feedback = patch.feedback
  if (patch.status) payload.status = patch.status
  if ((patch.status === 'passed' || patch.status === 'needs_coaching') && patch.score !== undefined) {
    payload.completed_at = new Date().toISOString()
  }

  const { error } = await client
    .from('training_progress')
    .upsert(
      {
        organization_id: orgId,
        rep_id: repId,
        exercise_id: exerciseId,
        status: payload.status ?? 'submitted',
        ...payload,
      },
      { onConflict: 'organization_id,rep_id,exercise_id' },
    )
  if (error) throw error
}

export interface RepReadiness {
  repId: string
  name: string
  total: number
  started: number
  submitted: number
  passed: number
  needsCoaching: number
  pct: number
  weakDays: number[]
}

/**
 * Pure projection: where is this rep, and which days still need work?
 * Rows match by stable exercise id only, never by version, so progress survives a new published version.
 */
export function projectRepReadiness(
  rows: ReadonlyArray<TrainingProgressRow>,
  curriculum: readonly TrainingDay[] = TRAINING_CURRICULUM,
): Omit<RepReadiness, 'repId' | 'name'> {
  const byExercise = new Map(rows.map((row) => [row.exerciseId, row]))
  const weakDays: number[] = []
  let started = 0
  let submitted = 0
  let passed = 0
  let needsCoaching = 0
  const total = curriculum.reduce((count, day) => count + day.exercises.length, 0)

  for (const day of curriculum) {
    let dayStarted = false
    let dayPassed = true
    for (const exercise of day.exercises) {
      const row = byExercise.get(exercise.id)
      if (row && row.status !== 'not_started') {
        dayStarted = true
        started += 1
      }
      if (row?.status === 'submitted') submitted += 1
      if (row?.status === 'passed') passed += 1
      if (row?.status === 'needs_coaching') needsCoaching += 1
      if (!row || row.status !== 'passed') dayPassed = false
    }
    // A day is clear only when every exercise is passed; submitted work is
    // awaiting review, so it stays visible as a weak day.
    if (!dayStarted || !dayPassed) weakDays.push(day.day)
  }

  return {
    total,
    started,
    submitted,
    passed,
    needsCoaching,
    pct: total === 0 ? 0 : Math.round((passed / total) * 100),
    weakDays,
  }
}

export interface TeamTrainingRow {
  repId: string
  name: string
  readiness: Omit<RepReadiness, 'repId' | 'name'>
}

/** Manager view across the team. Scope is the caller's organization. */
export async function listTeamTraining(client: DbClient, orgId: string): Promise<TeamTrainingRow[]> {
  const [repRows, progressRows, published] = await Promise.all([
    client.from('reps').select('id, name').eq('organization_id', orgId).limit(200),
    client
      .from('training_progress')
      .select('rep_id, exercise_id, status, score, completed_at')
      .eq('organization_id', orgId)
      .limit(5000),
    getPublishedCurriculum(client, orgId),
  ])
  if (repRows.error) throw repRows.error
  if (progressRows.error) throw progressRows.error

  // Readiness follows the published curriculum, so progress survives a new version.
  const curriculum = published ? toTrainingDays(published) : TRAINING_CURRICULUM
  const byRep = new Map<string, TrainingProgressRow[]>()
  for (const row of (progressRows.data ?? []) as Array<Record<string, unknown>>) {
    const repId = row.rep_id as string
    const list = byRep.get(repId) ?? []
    list.push({
      exerciseId: row.exercise_id as string,
      status: row.status as TrainingStatus,
      score: (row.score as number | null) ?? null,
      answer: null,
      feedback: null,
      reviewedBy: null,
      completedAt: (row.completed_at as string | null) ?? null,
    })
    byRep.set(repId, list)
  }

  return ((repRows.data ?? []) as Array<{ id: string; name: string }>).map((rep) => ({
    repId: rep.id,
    name: rep.name,
    readiness: projectRepReadiness(byRep.get(rep.id) ?? [], curriculum),
  }))
}

/** Curriculum with a rep's progress merged in, for the training workspace. */
export function curriculumWithProgress(
  rows: ReadonlyArray<TrainingProgressRow>,
  curriculum: readonly TrainingDay[] = TRAINING_CURRICULUM,
): Array<{ day: TrainingDay; exercises: Array<{ id: string; status: TrainingStatus; score: number | null; answer: string | null }> }> {
  const byExercise = new Map(rows.map((row) => [row.exerciseId, row]))
  return curriculum.map((day) => ({
    day,
    exercises: day.exercises.map((exercise) => {
      const row = byExercise.get(exercise.id)
      return {
        id: exercise.id,
        status: row?.status ?? 'not_started',
        score: row?.score ?? null,
        answer: row?.answer ?? null,
      }
    }),
  }))
}
