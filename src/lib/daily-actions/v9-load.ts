/**
 * V9 Today-queue loader — server-only.
 *
 * Reads the canonical dossier and training tables for one rep. Kept out of the
 * client bundle deliberately; any failure degrades to an empty queue so Today
 * never goes down because an intelligence table is unavailable.
 */
import type { DbClient } from '@/lib/db/types'
import { listTrainingProgress } from '@/lib/training/service'
import { listDossiers } from '@/lib/opportunities/service'
import { getDefaultIcpProfile } from '@/lib/opportunities/icp'
import { loadSourceHealth } from '@/lib/opportunities/sources'
import { rankDossiers } from '@/lib/opportunities/shortlist'
import { EMPTY_V9_QUEUE, firstUntouchedTrainingDay, type V9TodayQueue } from './v9-queue'

export async function loadV9TodayQueue(
  client: DbClient,
  orgId: string,
  repId: string,
): Promise<V9TodayQueue> {
  const [dossiers, progress, icp, sourceHealth] = await Promise.all([
    listDossiers(client, orgId, { limit: 50 }).catch(() => []),
    listTrainingProgress(client, orgId, repId).catch(() => []),
    getDefaultIcpProfile(client, orgId).catch(() => null),
    loadSourceHealth(client, orgId).catch(() => []),
  ])
  if (dossiers.length === 0 && progress.length === 0) return EMPTY_V9_QUEUE

  // Today shows the same qualified rank as the manager shortlist, not raw
  // insertion order: converted/archived, rejected, ICP-floor and stale rows are
  // excluded by rankDossiers.
  const open = (icp ? rankDossiers(dossiers, icp, new Date(), { sourceHealth, limit: 3 }) : [])
    .map((row) => ({
      id: row.dossier.id,
      companyName: row.dossier.company_name,
      title: row.dossier.title,
      urgency: row.dossier.urgency,
      recommendedAction: row.dossier.recommended_action,
    }))

  const started = new Set(
    progress.filter((row) => row.status !== 'not_started').map((row) => row.exerciseId),
  )
  const trainingDay = firstUntouchedTrainingDay(started)

  return { dossiers: open, trainingDay }
}
