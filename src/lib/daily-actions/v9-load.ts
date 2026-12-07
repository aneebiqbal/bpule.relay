/**
 * V9 Today-queue loader — server-only.
 *
 * Reads the canonical dossier and training tables for one rep. Kept out of the
 * client bundle deliberately; any failure degrades to an empty queue so Today
 * never goes down because an intelligence table is unavailable.
 */
import type { DbClient } from '@/lib/db/types'
import { TRAINING_CURRICULUM } from '@/lib/training/curriculum'
import { listTrainingProgress } from '@/lib/training/service'
import { listDossiers } from '@/lib/opportunities/service'
import { EMPTY_V9_QUEUE, type V9TodayQueue } from './v9-queue'

export async function loadV9TodayQueue(
  client: DbClient,
  orgId: string,
  repId: string,
): Promise<V9TodayQueue> {
  const [dossiers, progress] = await Promise.all([
    listDossiers(client, orgId, { limit: 50 }).catch(() => []),
    listTrainingProgress(client, orgId, repId).catch(() => []),
  ])
  if (dossiers.length === 0 && progress.length === 0) return EMPTY_V9_QUEUE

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
