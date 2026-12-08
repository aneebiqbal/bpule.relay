/**
 * BD onboarding program.
 *
 * The curriculum is approved static content; progress is the only stored state.
 * A trainee can never pass themselves, so readiness is driven by manager-reviewed
 * `passed` rows, and weak days surface where work is missing or needs coaching.
 */
import { describe, expect, it } from 'vitest'
import {
  TRAINING_CURRICULUM,
  TRAINING_EXERCISE_COUNT,
  trainingDay,
  trainingExercise,
} from '@/lib/training/curriculum'
import { projectRepReadiness, type TrainingProgressRow } from '@/lib/training/service'

describe('BD onboarding curriculum', () => {
  it('defines eight consecutive days with at least two exercises each', () => {
    expect(TRAINING_CURRICULUM).toHaveLength(8)
    expect(TRAINING_CURRICULUM.map((day) => day.day)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    for (const day of TRAINING_CURRICULUM) {
      expect(day.exercises.length).toBeGreaterThanOrEqual(2)
      expect(day.title.trim().length).toBeGreaterThan(0)
      expect(day.summary.trim().length).toBeGreaterThan(0)
    }
  })

  it('has unique exercise ids and a stable count', () => {
    const ids = TRAINING_CURRICULUM.flatMap((day) => day.exercises.map((exercise) => exercise.id))
    expect(new Set(ids).size).toBe(ids.length)
    expect(TRAINING_EXERCISE_COUNT).toBe(ids.length)
    expect(trainingDay(1)?.title).toContain('Company')
    expect(trainingExercise('d8-e1')?.kind).toBe('assessment')
    expect(trainingExercise('does-not-exist')).toBeNull()
  })
})

describe('projectRepReadiness', () => {
  const row = (exerciseId: string, status: TrainingProgressRow['status']): TrainingProgressRow => ({
    exerciseId,
    status,
    score: status === 'passed' ? 90 : null,
    answer: null,
    feedback: null,
    reviewedBy: null,
    completedAt: null,
  })

  it('reports a rep with no progress as zero with every day weak', () => {
    const readiness = projectRepReadiness([])
    expect(readiness.pct).toBe(0)
    expect(readiness.started).toBe(0)
    expect(readiness.weakDays).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('counts passed work and clears a day once every exercise is passed', () => {
    const day1 = TRAINING_CURRICULUM[0]
    const rows = day1.exercises.map((exercise) => row(exercise.id, 'passed'))
    const readiness = projectRepReadiness(rows)
    expect(readiness.passed).toBe(day1.exercises.length)
    expect(readiness.pct).toBe(Math.round((day1.exercises.length / TRAINING_EXERCISE_COUNT) * 100))
    expect(readiness.weakDays).not.toContain(1)
  })

  it('flags a submitted-but-unreviewed exercise as still weak', () => {
    const day1 = TRAINING_CURRICULUM[0]
    const rows = day1.exercises.map((exercise, index) =>
      row(exercise.id, index === 0 ? 'submitted' : 'passed'),
    )
    const readiness = projectRepReadiness(rows)
    expect(readiness.submitted).toBe(1)
    expect(readiness.weakDays).toContain(1)
  })

  it('surfaces needs_coaching as a weak day and a coaching count', () => {
    const day2 = TRAINING_CURRICULUM[1]
    const rows = day2.exercises.map((exercise, index) =>
      row(exercise.id, index === 0 ? 'needs_coaching' : 'passed'),
    )
    const readiness = projectRepReadiness(rows)
    expect(readiness.needsCoaching).toBe(1)
    expect(readiness.weakDays).toContain(2)
  })
})
