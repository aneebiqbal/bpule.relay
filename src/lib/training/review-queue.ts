/**
 * Manager review queue for the BD onboarding program.
 *
 * A score is never self-assigned, so every `submitted` exercise is work a
 * manager owes. This module reads that work, oldest first, with the rep name
 * attached. Tenant isolation comes from the organization filter on both reads.
 */
import type { DbClient } from '@/lib/db/types'

const DAY_MS = 86_400_000

export interface ReviewQueueItem {
  repId: string
  repName: string
  exerciseId: string
  /** When the trainee submitted; null when the row has no timestamps. */
  submittedAt: string | null
  daysWaiting: number
}

export interface ReviewQueueInputRow {
  rep_id: string
  rep_name?: string | null
  exercise_id: string
  status: string
  completed_at?: string | null
  updated_at?: string | null
}

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

/**
 * Pure projection: keep only submitted work, oldest submission first, with
 * deterministic tie-breaks so the order is stable across renders and tests.
 * Rows without any timestamp sort last rather than being dropped.
 */
export function projectReviewQueue(
  rows: ReadonlyArray<ReviewQueueInputRow>,
  now: number = Date.now(),
): ReviewQueueItem[] {
  const entries = rows
    .filter((row) => row.status === 'submitted')
    .map((row) => {
      const submitted = parseTime(row.completed_at) ?? parseTime(row.updated_at)
      return {
        item: {
          repId: row.rep_id,
          repName: row.rep_name?.trim() || 'Unknown rep',
          exerciseId: row.exercise_id,
          submittedAt: submitted === null ? null : new Date(submitted).toISOString(),
          daysWaiting: submitted === null ? 0 : Math.max(0, Math.floor((now - submitted) / DAY_MS)),
        },
        sortKey: submitted ?? Number.POSITIVE_INFINITY,
      }
    })

  entries.sort(
    (a, b) =>
      a.sortKey - b.sortKey ||
      a.item.repName.localeCompare(b.item.repName) ||
      a.item.exerciseId.localeCompare(b.item.exerciseId),
  )
  return entries.map((entry) => entry.item)
}

/**
 * List submitted work across the team. Two reads rather than a PostgREST
 * embed: the Neon adapter cannot translate `reps!inner`, and the house pattern
 * (`listTeamTraining`) batches the same way.
 */
export async function listReviewQueue(client: DbClient, orgId: string): Promise<ReviewQueueItem[]> {
  const [repRows, progressRows] = await Promise.all([
    client.from('reps').select('id, name').eq('organization_id', orgId).limit(200),
    client
      .from('training_progress')
      .select('rep_id, exercise_id, status, completed_at, updated_at')
      .eq('organization_id', orgId)
      .eq('status', 'submitted')
      .limit(5000),
  ])
  if (repRows.error) throw repRows.error
  if (progressRows.error) throw progressRows.error

  const nameById = new Map(
    ((repRows.data ?? []) as Array<{ id: string; name: string }>).map((rep) => [rep.id, rep.name]),
  )
  const rows: ReviewQueueInputRow[] = ((progressRows.data ?? []) as Array<Record<string, unknown>>).map(
    (row) => ({
      rep_id: row.rep_id as string,
      rep_name: nameById.get(row.rep_id as string) ?? null,
      exercise_id: row.exercise_id as string,
      status: row.status as string,
      completed_at: (row.completed_at as string | null) ?? null,
      updated_at: (row.updated_at as string | null) ?? null,
    }),
  )
  return projectReviewQueue(rows)
}
