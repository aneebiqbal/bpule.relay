import type { DbClient } from '@/lib/db/types'
import {
  computeCapacity,
  type CapacityActivityUnit,
  type CapacityThresholds,
} from '@/lib/execution/capacity'
import { getAccountabilityLedger, lanePersonalTarget } from '@/lib/execution/accountability'
import { CanonicalActivityResolver, catalogKeyLabels, loadActivityCatalog } from '@/lib/execution/activity-catalog'

/**
 * The ONE capacity projection.
 *
 * Every screen that shows workload — Admin Command Center, Work Setup, People,
 * Team overview, Rep Today — must ask this module. It resolves:
 *   activities = canonical personal expectation (solo lane or allocation)
 *               × the catalog's effective effort minutes
 *   available  = rep_capacity_settings.available_minutes (never an invented 8h)
 *   taskMinutes = 0 unless a real task estimate exists (none does today)
 *
 * `computeCapacity` stays the pure arithmetic; this module owns the canonical
 * inputs so two screens cannot disagree about the same rep and business day.
 */

export type RepCapacityStatus = 'available' | 'near_capacity' | 'overloaded' | 'not_configured'

export interface RepCapacityProjection {
  repId: string
  /** Null when the rep has no configured available minutes. */
  availableMinutes: number | null
  /** False means "Not configured" — never an invented workday. */
  configured: boolean
  expectedUnits: number
  activityMinutes: number
  /** Always 0 until a real task-effort estimate exists; never guessed. */
  taskMinutes: number
  plannedMinutes: number
  utilizationPct: number | null
  overloadMinutes: number
  status: RepCapacityStatus
}

/** The lane facts capacity needs; satisfies both the ledger and Work Setup. */
export interface CapacityLaneInput {
  activityType: string
  targetCount: number
  /** Explicit canonical channel; effort is resolved per channel. */
  channelId?: string | null
  seats?: string[]
  allocations?: Array<{ repId: string; targetCount: number }>
}

/** Personal expectation per lane for one rep, with channel-resolved effort. */
export function capacityActivitiesForRep(
  lanes: CapacityLaneInput[],
  repId: string,
  effortFor: (lane: CapacityLaneInput) => number,
): CapacityActivityUnit[] {
  return lanes
    .filter((lane) => (lane.seats ?? []).includes(repId))
    .map((lane) => ({
      key: lane.activityType,
      units: lanePersonalTarget(
        { targetCount: lane.targetCount, seats: lane.seats ?? [], allocations: lane.allocations ?? [] },
        repId,
      ),
      effortMinutes: effortFor(lane),
    }))
    .filter((activity) => activity.units > 0)
}

/** Pure projection from already-loaded inputs. */
export function projectRepCapacity(input: {
  repId: string
  availableMinutes: number | null
  activities: CapacityActivityUnit[]
  taskMinutes?: number
  thresholds?: CapacityThresholds
}): RepCapacityProjection {
  const configured = input.availableMinutes != null && input.availableMinutes > 0
  const plan = computeCapacity({
    availableMinutes: configured ? (input.availableMinutes as number) : 0,
    activities: input.activities,
    taskMinutes: input.taskMinutes ?? 0,
    thresholds: input.thresholds,
  })
  return {
    repId: input.repId,
    availableMinutes: input.availableMinutes,
    configured,
    expectedUnits: plan.expectedUnits,
    activityMinutes: plan.activityMinutes,
    taskMinutes: plan.taskMinutes,
    plannedMinutes: plan.plannedMinutes,
    utilizationPct: configured && plan.availableMinutes > 0 ? Math.round(plan.utilization * 100) : null,
    overloadMinutes: configured ? plan.overloadMinutes : 0,
    status: configured ? (plan.band === 'no_capacity' ? 'not_configured' : plan.band) : 'not_configured',
  }
}

interface CapacityLoadInput {
  orgId: string
  businessDate: string
  repId?: string
}

/** Load the canonical projection for one rep, or every rep when repId is omitted. */
export async function loadRepCapacity(
  client: DbClient,
  input: CapacityLoadInput,
): Promise<RepCapacityProjection | Record<string, RepCapacityProjection>> {
  const [ledger, catalog, capacityRows, repRows] = await Promise.all([
    getAccountabilityLedger(client, { orgId: input.orgId, businessDate: input.businessDate }).catch(() => null),
    loadActivityCatalog(client).catch(() => ({ channels: [], definitions: [], aliases: [] })),
    client
      .from('rep_capacity_settings')
      .select('rep_id, available_minutes')
      .eq('organization_id', input.orgId)
      .limit(500),
    client.from('reps').select('id').eq('organization_id', input.orgId).limit(2000),
  ])

  const resolver = new CanonicalActivityResolver(catalog)
  const effortFor = (lane: CapacityLaneInput) =>
    resolver.resolveActivityEffort(lane.activityType, lane.channelId ?? undefined)
  const availableByRep = new Map<string, number | null>(
    (capacityRows.data ?? []).map((row) => [String(row.rep_id), (row.available_minutes as number | null) ?? null]),
  )
  const lanes = ledger?.rows ?? []
  const repIds = input.repId
    ? [input.repId]
    : (repRows.data ?? []).map((row) => String(row.id))

  const project = (repId: string) =>
    projectRepCapacity({
      repId,
      availableMinutes: availableByRep.get(repId) ?? null,
      activities: capacityActivitiesForRep(lanes, repId, effortFor),
    })

  if (input.repId) return project(input.repId)
  return Object.fromEntries(repIds.map((repId) => [repId, project(repId)]))
}
