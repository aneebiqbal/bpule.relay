import type { DbClient } from '@/lib/db/types'
import { listExecutableIdentitiesForRep } from '@/lib/coverage/access'
import { loadIdentityChains, type IdentityChain } from '@/lib/profiles/chain'
import { lanePersonalTarget } from '@/lib/execution/accountability'
import { loadDailyPlanProgress, type IdentityPlanProgress } from './load-plan-progress'

/**
 * The rep's eligible operating plan, lane by lane.
 *
 * Performance must show every requirement that applies to the rep — not a fixed
 * list of metric categories. This reads the canonical plan
 * (`loadDailyPlanProgress`), the canonical execution scope
 * (`listExecutableIdentitiesForRep`) and the canonical seat chain, then applies
 * the ONE personal-target rule (`lanePersonalTarget`): an explicit allocation
 * wins; a shared lane without an allocation carries no personal requirement; a
 * solo lane is the rep's requirement.
 *
 * Nothing here is a second target store. The numbers are the same objects Team,
 * Rep Today and Profile 360 already render.
 */

export type LaneAllocationType = 'allocated' | 'shared' | 'solo' | 'unseated'

export interface RepEligibleLane {
  identityId: string
  identityName: string
  channel: string
  /** Canonical channel reference; wins over the legacy enum for naming. */
  channelId?: string | null
  personId: string | null
  personName: string
  profileId: string | null
  activityType: string
  label: string
  /** Lane requirement (after any dated override). */
  requirement: number
  /** The rep's personal expectation of that requirement. */
  assigned: number
  completed: number
  remaining: number
  overCompleted: number
  targetable: boolean
  allocationType: LaneAllocationType
  effectiveFrom: string | null
  effectiveUntil: string | null
  overrideReason: string | null
  sourceEventIds: string[]
}

export interface RepEligibleIdentity {
  identityId: string
  identityName: string
  channel: string
  /** Canonical channel reference; wins over the legacy enum for naming. */
  channelId?: string | null
  personName: string
  profileId: string | null
  lanes: RepEligibleLane[]
  assigned: number
  completed: number
  remaining: number
}

export interface RepEligibleLanes {
  businessDate: string
  identities: RepEligibleIdentity[]
  totalAssigned: number
  totalCompleted: number
  totalRemaining: number
  totalOverCompleted: number
}

interface BuildInput {
  repId: string
  businessDate: string
  /** Canonical plan progress, already rep-scoped by the loader. */
  progress: IdentityPlanProgress[]
  /** Canonical seat chains by identity. */
  chains: Map<string, IdentityChain>
  /** Identities the rep may execute (backups excluded). */
  executableIdentityIds: readonly string[]
}

/**
 * Pure: project the canonical plan + seat chain onto one rep's personal
 * expectation. Exported for tests and for any surface that already holds the
 * canonical objects and must not re-query them.
 */
export function buildRepEligibleLanes(input: BuildInput): RepEligibleLanes {
  const executable = new Set(input.executableIdentityIds)
  const identities: RepEligibleIdentity[] = []

  for (const identity of input.progress) {
    if (!executable.has(identity.identityId)) continue
    const chain = input.chains.get(identity.identityId)
    const seats = chain
      ? [...(chain.primaryRepId ? [chain.primaryRepId] : []), ...chain.operators.map((row) => row.repId)]
      : []

    const lanes: RepEligibleLane[] = identity.lanes.map((lane) => {
      const allocation = lane.allocations.find((row) => row.repId === input.repId) ?? null
      const assigned = lanePersonalTarget(
        { targetCount: lane.targetCount, seats, allocations: lane.allocations },
        input.repId,
      )
      const completed = lane.completedCount
      const allocationType: LaneAllocationType = allocation
        ? 'allocated'
        : seats.length > 1
          ? 'shared'
          : seats.length === 1
            ? 'solo'
            : 'unseated'
      return {
        identityId: identity.identityId,
        identityName: identity.identityName,
        channel: identity.channel,
        channelId: identity.channelId ?? null,
        personId: identity.personId,
        personName: identity.personName,
        profileId: identity.personId,
        activityType: lane.activityType,
        label: lane.label ?? lane.activityType,
        requirement: lane.targetCount,
        assigned,
        completed,
        remaining: Math.max(0, assigned - completed),
        overCompleted: Math.max(0, completed - assigned),
        targetable: lane.targetable,
        allocationType,
        effectiveFrom: lane.effectiveFrom ?? null,
        effectiveUntil: lane.effectiveUntil ?? null,
        overrideReason: lane.override?.reason ?? null,
        sourceEventIds: lane.sourceEventIds ?? [],
      }
    })

    identities.push({
      identityId: identity.identityId,
      identityName: identity.identityName,
      channel: identity.channel,
      channelId: identity.channelId ?? null,
      personName: identity.personName,
      profileId: identity.personId,
      lanes,
      assigned: lanes.reduce((sum, lane) => sum + lane.assigned, 0),
      completed: lanes.reduce((sum, lane) => sum + lane.completed, 0),
      remaining: lanes.reduce((sum, lane) => sum + lane.remaining, 0),
    })
  }

  return {
    businessDate: input.businessDate,
    identities,
    totalAssigned: identities.reduce((sum, row) => sum + row.assigned, 0),
    totalCompleted: identities.reduce((sum, row) => sum + row.completed, 0),
    totalRemaining: identities.reduce((sum, row) => sum + row.remaining, 0),
    totalOverCompleted: identities.reduce(
      (sum, row) => sum + row.lanes.reduce((inner, lane) => inner + lane.overCompleted, 0),
      0,
    ),
  }
}

export async function loadRepEligibleLanes(
  client: DbClient,
  input: { orgId: string; repId: string; businessDate: string },
): Promise<RepEligibleLanes> {
  const executable = await listExecutableIdentitiesForRep(client, input.orgId, input.repId, input.businessDate)
  if (executable.length === 0) {
    return { businessDate: input.businessDate, identities: [], totalAssigned: 0, totalCompleted: 0, totalRemaining: 0, totalOverCompleted: 0 }
  }

  const identityIds = executable.map((row) => row.id)
  const [progress, chains] = await Promise.all([
    loadDailyPlanProgress(client, {
      orgId: input.orgId,
      businessDate: input.businessDate,
      repId: input.repId,
    }),
    loadIdentityChains(client, input.orgId, identityIds),
  ])

  return buildRepEligibleLanes({
    repId: input.repId,
    businessDate: input.businessDate,
    progress,
    chains,
    executableIdentityIds: identityIds,
  })
}
