/**
 * V9 Today-queue actions: opportunity dossiers and BD onboarding.
 *
 * These are appended to the canonical daily projection (`projectDailyActions`)
 * rather than living in a second queue. Dossiers enter by their deterministic
 * urgency; training enters only as the first day with no progress at all, so a
 * manager-review wait is never shown as rep work.
 */
import type { DbClient } from '@/lib/db/types'
import { TRAINING_CURRICULUM } from '@/lib/training/curriculum'
import { listTrainingProgress } from '@/lib/training/service'
import { listDossiers, type OpportunityDossierRow } from '@/lib/opportunities/service'
import { URGENCY_RANK, compareDailyActions, type DailyAction } from './types'

export interface V9TodayDossier {
  id: string
  companyName: string | null
  title: string | null
  urgency: OpportunityDossierRow['urgency']
  recommendedAction: string | null
}

export interface V9TodayQueue {
  dossiers: V9TodayDossier[]
  /** First day with no progress of any kind; null when the program is done. */
  trainingDay: number | null
}

export const EMPTY_V9_QUEUE: V9TodayQueue = { dossiers: [], trainingDay: null }

/** Load the V9 slice for one rep. Any read failure degrades to empty. */
export async function loadV9TodayQueue(
  client: DbClient,
  orgId: string,
  repId: string,
): Promise<V9TodayQueue> {
  const [dossiers, progress] = await Promise.all([
    listDossiers(client, orgId, { limit: 50 }).catch(() => []),
    listTrainingProgress(client, orgId, repId).catch(() => []),
  ])

  const open = dossiers
    .filter((row) => (row.status === 'OPEN' || row.status === 'QUALIFIED') && !row.converted_lead_id)
    .slice(0, 3)
    .map((row) => ({
      id: row.id,
      companyName: row.company_name,
      title: row.title,
      urgency: row.urgency,
      recommendedAction: row.recommended_action,
    }))

  const started = new Set(
    progress.filter((row) => row.status !== 'not_started').map((row) => row.exerciseId),
  )
  const trainingDay =
    TRAINING_CURRICULUM.find((day) => day.exercises.some((exercise) => !started.has(exercise.id)))
      ?.day ?? null

  return { dossiers: open, trainingDay }
}

/** Pure projection: dossiers by urgency, then the rep's first untouched day. */
export function v9DailyActions(queue: V9TodayQueue): DailyAction[] {
  const actions: DailyAction[] = []

  for (const dossier of queue.dossiers) {
    const hot = dossier.urgency === 'URGENT' || dossier.urgency === 'CURRENT'
    const urgency = hot ? 'P2' : 'P3'
    actions.push({
      id: `dossier:${dossier.id}`,
      type: 'OPPORTUNITY',
      urgency,
      urgencyRank: URGENCY_RANK[urgency],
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
    })
  }

  if (queue.trainingDay != null) {
    actions.push({
      id: `training:day-${queue.trainingDay}`,
      type: 'TASK',
      urgency: 'P5',
      urgencyRank: URGENCY_RANK.P5,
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
    })
  }

  return actions.sort(compareDailyActions)
}
