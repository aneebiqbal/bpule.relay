/**
 * V9 Today-queue projection — pure, no database imports.
 *
 * Kept free of server modules so the client-side Today projection
 * (`projectDailyActions`) can call it without pulling `next/headers` or `pg`
 * into the browser bundle. The DB loader lives in `v9-load.ts`.
 */
import { TRAINING_CURRICULUM } from '@/lib/training/curriculum'
import { URGENCY_RANK, compareDailyActions, type DailyAction } from './types'
import { presentationForStage } from '@/lib/tasks/task-priority-policy'

export interface V9TodayDossier {
  id: string
  companyName: string | null
  title: string | null
  urgency: 'URGENT' | 'CURRENT' | 'WEAK' | 'NONE' | 'UNKNOWN'
  recommendedAction: string | null
}

export interface V9TodayQueue {
  dossiers: V9TodayDossier[]
  /** First day with no progress of any kind; null when the program is done. */
  trainingDay: number | null
}

export const EMPTY_V9_QUEUE: V9TodayQueue = { dossiers: [], trainingDay: null }

/** First day with no progress at all; a partially-started day is not rep work. */
export function firstUntouchedTrainingDay(
  startedExerciseIds: ReadonlySet<string>,
): number | null {
  return TRAINING_CURRICULUM.find((day) =>
    day.exercises.every((exercise) => !startedExerciseIds.has(exercise.id)),
  )?.day ?? null
}

/** Pure projection: dossiers by urgency, then the rep's first untouched day. */
export function v9DailyActions(queue: V9TodayQueue): DailyAction[] {
  const actions: DailyAction[] = []

  // One opportunity per rep: the queue stays a priority list, not an org-wide
  // pipeline dump that drowns replies, coverage and onboarding.
  const [dossier] = [...queue.dossiers].sort(
    (a, b) =>
      (a.urgency === 'URGENT' || a.urgency === 'CURRENT' ? 0 : 1)
      - (b.urgency === 'URGENT' || b.urgency === 'CURRENT' ? 0 : 1)
      || a.id.localeCompare(b.id),
  )
  if (dossier) {
    const urgency = dossier.urgency === 'URGENT' || dossier.urgency === 'CURRENT' ? 'P2' : 'P3'
    const stagePresentation = presentationForStage(5)
    actions.push({
      id: `dossier:${dossier.id}`,
      type: 'OPPORTUNITY',
      urgency,
      urgencyRank: URGENCY_RANK[urgency],
      stage: 5,
      source: 'Opportunities',
      profile: dossier.companyName || 'Opportunity',
      channel: 'Discovery',
      subject: dossier.title || 'Qualified opportunity',
      reason: dossier.recommendedAction || 'Review the evidence and choose a next action',
      age: 'Open',
      dueAt: null,
      destination: `/opportunities/${dossier.id}`,
      blocking: false,
      owner: 'You',
      nextAction: stagePresentation.nextAction,
      evidence: dossier.recommendedAction || 'Qualified dossier evidence',
      preparation: stagePresentation.preparation,
      nextMilestone: stagePresentation.nextMilestone,
      preparationMinutes: null,
    })
  }

  if (queue.trainingDay != null) {
    const stagePresentation = presentationForStage(9)
    actions.push({
      id: `training:day-${queue.trainingDay}`,
      type: 'TASK',
      urgency: 'P5',
      urgencyRank: URGENCY_RANK.P5,
      stage: 9,
      source: 'Tasks',
      profile: 'BD onboarding',
      channel: 'Training',
      subject: `Start training day ${queue.trainingDay}`,
      reason: 'Onboarding day has no progress yet',
      age: 'Open',
      dueAt: null,
      destination: '/training',
      blocking: false,
      owner: 'You',
      nextAction: stagePresentation.nextAction,
      evidence: 'Training progress shows no activity on this day',
      preparation: stagePresentation.preparation,
      nextMilestone: stagePresentation.nextMilestone,
      preparationMinutes: null,
    })
  }

  return actions.sort(compareDailyActions)
}
