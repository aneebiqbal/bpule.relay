import { describe, expect, it } from 'vitest'
import { buildRepEligibleLanes } from '@/lib/targets/rep-eligible-lanes'
import type { IdentityPlanProgress } from '@/lib/targets/load-plan-progress'
import type { IdentityChain } from '@/lib/profiles/chain'

/**
 * Performance must expose every eligible lane with the same numbers Team, Rep
 * Today and Profile 360 show. These pins cover the allocation rule and the
 * over-completion / shared / tracked cases the fixed metric list used to hide.
 */

const REP = 'aaaaaaaa-0000-0000-0000-000000000003'

function lane(overrides: Partial<IdentityPlanProgress['lanes'][number]>) {
  return {
    activityType: 'email',
    targetCount: 30,
    completedCount: 12,
    remaining: 18,
    targetable: true,
    override: null,
    allocations: [],
    label: 'Emails sent',
    sourceEventIds: ['e1', 'e2'],
    ...overrides,
  }
}

function identity(overrides: Partial<IdentityPlanProgress>): IdentityPlanProgress {
  return {
    identityId: '22222222-0000-4000-8000-000000002103',
    target: 30,
    completed: 12,
    remaining: 18,
    lanes: [],
    contributions: [{ repId: REP, completedCount: 12, sourceEventIds: ['e1', 'e2'] }],
    allocations: [],
    allocated: false,
    hasPlan: true,
    identityName: 'Aneeb · Email',
    channel: 'email',
    personId: '22222222-0000-4000-8000-000000000002',
    personName: 'Aneeb',
    shared: false,
    pace: 'on_track',
    expectedByNow: 15,
    ...overrides,
  }
}

function chain(overrides: Partial<IdentityChain>): IdentityChain {
  return {
    identityId: '22222222-0000-4000-8000-000000002103',
    profileId: '22222222-0000-4000-8000-000000000002',
    channel: 'email',
    primaryRepId: null,
    operators: [{ repId: REP, priority: 1 }],
    backups: [],
    ...overrides,
  }
}

describe('buildRepEligibleLanes', () => {
  it('shows the verified 12/30 email lane with 18 remaining', () => {
    const result = buildRepEligibleLanes({
      repId: REP,
      businessDate: '2026-12-17',
      executableIdentityIds: ['22222222-0000-4000-8000-000000002103'],
      chains: new Map([['22222222-0000-4000-8000-000000002103', chain({})]]),
      progress: [
        identity({
          lanes: [lane({ allocations: [{ repId: REP, targetCount: 30 }] })],
          allocations: [{ repId: REP, targetCount: 30 }],
          allocated: true,
        }),
      ],
    })
    const row = result.identities[0].lanes[0]
    expect(row.label).toBe('Emails sent')
    expect(row.assigned).toBe(30)
    expect(row.completed).toBe(12)
    expect(row.remaining).toBe(18)
    expect(row.allocationType).toBe('allocated')
    expect(row.sourceEventIds).toEqual(['e1', 'e2'])
    expect(result.totalAssigned).toBe(30)
    expect(result.totalRemaining).toBe(18)
  })

  it('adds a solo LinkedIn lane so the totals read 12/34 with 22 remaining', () => {
    const result = buildRepEligibleLanes({
      repId: REP,
      businessDate: '2026-12-17',
      executableIdentityIds: [
        '22222222-0000-4000-8000-000000002103',
        '38467943-6cae-447e-a4d6-f2dc613bf797',
      ],
      chains: new Map([
        ['22222222-0000-4000-8000-000000002103', chain({})],
        ['38467943-6cae-447e-a4d6-f2dc613bf797', chain({
          identityId: '38467943-6cae-447e-a4d6-f2dc613bf797',
          channel: 'linkedin',
          operators: [{ repId: REP, priority: 1 }],
        })],
      ]),
      progress: [
        identity({
          lanes: [lane({ allocations: [{ repId: REP, targetCount: 30 }] })],
          allocations: [{ repId: REP, targetCount: 30 }],
          allocated: true,
        }),
        identity({
          identityId: '38467943-6cae-447e-a4d6-f2dc613bf797',
          identityName: 'V7 Seed LinkedIn',
          channel: 'linkedin',
          target: 4,
          completed: 0,
          remaining: 4,
          lanes: [lane({ activityType: 'connection_request', targetCount: 4, completedCount: 0, remaining: 4, label: 'Connection invitations' })],
          contributions: [],
          hasPlan: true,
        }),
      ],
    })
    expect(result.totalAssigned).toBe(34)
    expect(result.totalCompleted).toBe(12)
    expect(result.totalRemaining).toBe(22)
    const linkedin = result.identities.find((row) => row.channel === 'linkedin')!.lanes[0]
    expect(linkedin.assigned).toBe(4)
    expect(linkedin.remaining).toBe(4)
    expect(linkedin.allocationType).toBe('solo')
  })

  it('never claims a shared unallocated lane as personal work', () => {
    const result = buildRepEligibleLanes({
      repId: REP,
      businessDate: '2026-12-17',
      executableIdentityIds: ['22222222-0000-4000-8000-000000002103'],
      chains: new Map([['22222222-0000-4000-8000-000000002103', chain({
        operators: [
          { repId: REP, priority: 1 },
          { repId: 'bbbbbbbb-0000-0000-0000-000000000009', priority: 2 },
        ],
      })]]),
      progress: [identity({ lanes: [lane({})] })],
    })
    const row = result.identities[0].lanes[0]
    expect(row.assigned).toBe(0)
    expect(row.allocationType).toBe('shared')
    expect(result.totalAssigned).toBe(0)
  })

  it('surfaces over-completion without clamping', () => {
    const result = buildRepEligibleLanes({
      repId: REP,
      businessDate: '2026-12-17',
      executableIdentityIds: ['38467943-6cae-447e-a4d6-f2dc613bf797'],
      chains: new Map([['38467943-6cae-447e-a4d6-f2dc613bf797', chain({
        identityId: '38467943-6cae-447e-a4d6-f2dc613bf797',
        channel: 'linkedin',
        operators: [{ repId: REP, priority: 1 }],
      })]]),
      progress: [
        identity({
          identityId: '38467943-6cae-447e-a4d6-f2dc613bf797',
          identityName: 'V7 Seed LinkedIn',
          channel: 'linkedin',
          target: 20,
          completed: 25,
          remaining: 0,
          lanes: [lane({ activityType: 'connection_request', targetCount: 20, completedCount: 25, remaining: 0 })],
          contributions: [{ repId: REP, completedCount: 25 }],
        }),
      ],
    })
    const row = result.identities[0].lanes[0]
    expect(row.assigned).toBe(20)
    expect(row.completed).toBe(25)
    expect(row.remaining).toBe(0)
    expect(row.overCompleted).toBe(5)
    expect(result.totalOverCompleted).toBe(5)
  })

  it('excludes identities the rep cannot execute (backup / removed)', () => {
    const result = buildRepEligibleLanes({
      repId: REP,
      businessDate: '2026-12-17',
      executableIdentityIds: [],
      chains: new Map(),
      progress: [identity({ lanes: [lane({})] })],
    })
    expect(result.identities).toHaveLength(0)
    expect(result.totalAssigned).toBe(0)
  })
})
