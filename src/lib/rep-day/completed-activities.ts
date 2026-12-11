/**
 * Completed activities for the Rep surface — canonical events only.
 *
 * Two origins, honestly separated:
 *   system — `action_events` / `task_events`, via the canonical operational
 *            timeline (`loadTimeline`). Relay recorded these.
 *   manual — `daily_accountability` rows whose source ids are not system
 *            credits (`activity:` / `canonical:`). The rep logged these.
 *
 * One loader, one shape. Agent 7 wires it into `loadRepWorkspaceData` as
 * `completedActivities`; without it the surface falls back to the system
 * timeline and still renders.
 */
import type { DbClient } from '@/lib/db/types'
import { loadTimeline } from '@/lib/operations/activity'
import { activityLabel } from '@/lib/accountability/default-targets'
import type { ActivityType } from '@/lib/domain/types'
import type { RepSurfaceCompleted } from './surface'

/**
 * Source ids the canonical store writes for real sends / captures / applies.
 * `reply:` and `prospect_capture:` are system credits too; treating them as
 * manual made the Rep surface over-report rep-logged work.
 */
const SYSTEM_SOURCE_PREFIXES = ['activity:', 'canonical:', 'reply:', 'prospect_capture:']

/** A credit is manual when at least one source id is not a system credit. */
export function isManualCredit(sourceIds: readonly string[] | null | undefined): boolean {
  if (!sourceIds || sourceIds.length === 0) return true
  return sourceIds.some((id) => !SYSTEM_SOURCE_PREFIXES.some((prefix) => id.startsWith(prefix)))
}

function toCompleted(row: {
  id: string
  label: string
  detail: string | null
  at: string
  origin: 'manual' | 'system'
  href: string | null
}): RepSurfaceCompleted {
  return row
}

export async function loadRepCompletedActivities(
  client: DbClient,
  input: {
    orgId: string
    repId: string
    businessDate: string
    start: string
    end: string
    limit?: number
  },
): Promise<RepSurfaceCompleted[]> {
  const limit = input.limit ?? 8

  const [timeline, accountability] = await Promise.all([
    loadTimeline(client, {
      orgId: input.orgId,
      repIds: [input.repId],
      start: input.start,
      end: input.end,
      limit: 200,
    }).catch(() => []),
    (async () => {
      try {
        const { data, error } = await client
          .from('daily_accountability')
          .select('activity_type, completed_count, updated_at, source_event_ids')
          .eq('organization_id', input.orgId)
          .eq('rep_id', input.repId)
          .eq('target_date', input.businessDate)
          .limit(200)
        return error ? [] : data
      } catch {
        return []
      }
    })(),
  ])

  const system: RepSurfaceCompleted[] = timeline.map((row) =>
    toCompleted({
      id: row.id,
      label: row.event,
      detail: row.result ?? row.leadLabel ?? null,
      at: row.at,
      origin: 'system',
      href: row.href,
    }),
  )

  const manual: RepSurfaceCompleted[] = ((accountability ?? []) as Array<{
    activity_type: string
    completed_count: number
    updated_at: string
    source_event_ids: string[] | null
  }>)
    .filter((row) => isManualCredit(row.source_event_ids))
    .map((row) =>
      toCompleted({
        id: `manual:${row.activity_type}`,
        label: activityLabel(row.activity_type as ActivityType),
        detail: `${row.completed_count} logged by you`,
        at: row.updated_at,
        origin: 'manual',
        href: null,
      }),
    )

  return [...manual, ...system]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, limit)
}
