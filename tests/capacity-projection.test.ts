import { describe, expect, it } from 'vitest'
import {
  capacityActivitiesForRep,
  projectRepCapacity,
  type CapacityLaneInput,
} from '@/lib/execution/capacity-projection'
import type { AccountabilityLane } from '@/lib/execution/accountability'
import type { OrganizationDailySummary } from '@/lib/execution/accountability'

/**
 * One capacity service, identical figures everywhere.
 *
 * Work Setup and the Admin Command Center both build their lane inputs from
 * the same canonical ledger; this test asserts that the shared projection
 * produces the same planned minutes, utilization and status for both.
 */

const effort = (lane: { activityType: string }) =>
  ({ connection_request: 1, dm: 2, application: 20 })[lane.activityType] ?? 0

function workSetupLane(overrides: Partial<CapacityLaneInput>): CapacityLaneInput {
  return {
    identityId: 'id-1',
    planId: 'plan-1',
    activityType: 'connection_request',
    targetCount: 10,
    targetable: true,
    completed: 4,
    allocations: [],
    seats: ['r1'],
    ...overrides,
  }
}

function ledgerLane(overrides: Partial<AccountabilityLane>): AccountabilityLane {
  return {
    planId: 'plan-1',
    identityId: 'id-1',
    identityName: 'Aneeb · LinkedIn',
    channel: 'linkedin',
    profileId: 'p1',
    activityType: 'connection_request',
    targetCount: 10,
    targetable: true,
    effectiveFrom: '2026-11-01',
    effectiveUntil: null,
    seats: ['r1'],
    allocations: [],
    contributions: [{ repId: 'r1', completedCount: 4 }],
    completed: 4,
    remaining: 6,
    shared: false,
    allocated: false,
    ...overrides,
  }
}

describe('projectRepCapacity', () => {
  it('never invents available minutes', () => {
    const projection = projectRepCapacity({
      repId: 'r1',
      availableMinutes: null,
      activities: capacityActivitiesForRep([workSetupLane({})], 'r1', effort),
    })
    expect(projection.configured).toBe(false)
    expect(projection.status).toBe('not_configured')
    expect(projection.availableMinutes).toBeNull()
    expect(projection.utilizationPct).toBeNull()
    expect(projection.plannedMinutes).toBe(10)
  })

  it('counts a solo lane owner who has no allocation row', () => {
    const projection = projectRepCapacity({
      repId: 'r1',
      availableMinutes: 60,
      activities: capacityActivitiesForRep([workSetupLane({ targetCount: 20, activityType: 'application' })], 'r1', effort),
    })
    expect(projection.plannedMinutes).toBe(400)
    expect(projection.status).toBe('overloaded')
    expect(projection.overloadMinutes).toBe(340)
  })

  it('uses an explicit allocation, never the whole shared lane', () => {
    const lanes = [
      workSetupLane({
        targetCount: 20,
        seats: ['r1', 'r2'],
        allocations: [{ repId: 'r1', repName: 'Ahmad', targetCount: 6 }],
      }),
    ]
    const projection = projectRepCapacity({
      repId: 'r1',
      availableMinutes: 60,
      activities: capacityActivitiesForRep(lanes, 'r1', effort),
    })
    expect(projection.expectedUnits).toBe(6)
    expect(projection.plannedMinutes).toBe(6)
  })

  it('produces identical figures for Work Setup lanes and ledger lanes', () => {
    const workSetupLanes = [
      workSetupLane({ identityId: 'id-1', activityType: 'connection_request', targetCount: 10, seats: ['r1'] }),
      workSetupLane({
        identityId: 'id-2',
        planId: 'plan-2',
        activityType: 'dm',
        targetCount: 8,
        seats: ['r1', 'r2'],
        allocations: [{ repId: 'r1', repName: 'Ahmad', targetCount: 3 }],
      }),
    ]
    const ledgerLanes = [
      ledgerLane({ identityId: 'id-1', activityType: 'connection_request', targetCount: 10, seats: ['r1'] }),
      ledgerLane({
        planId: 'plan-2',
        identityId: 'id-2',
        activityType: 'dm',
        targetCount: 8,
        seats: ['r1', 'r2'],
        allocations: [{ repId: 'r1', targetCount: 3 }],
      }),
    ]
    const accountability = { lanes: ledgerLanes } as OrganizationDailySummary
    const fromWorkSetup = projectRepCapacity({
      repId: 'r1',
      availableMinutes: 90,
      activities: capacityActivitiesForRep(workSetupLanes, 'r1', effort),
    })
    const fromLedger = projectRepCapacity({
      repId: 'r1',
      availableMinutes: 90,
      activities: capacityActivitiesForRep(accountability.lanes, 'r1', effort),
    })
    expect(fromWorkSetup.plannedMinutes).toBe(fromLedger.plannedMinutes)
    expect(fromWorkSetup.utilizationPct).toBe(fromLedger.utilizationPct)
    expect(fromWorkSetup.status).toBe(fromLedger.status)
    // 10 × 1 (solo) + 3 × 2 (allocated dm) = 16 minutes.
    expect(fromWorkSetup.plannedMinutes).toBe(16)
    expect(fromWorkSetup.status).toBe('available')
  })
})
