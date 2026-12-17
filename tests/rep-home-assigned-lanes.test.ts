/**
 * Rep Today — assigned-work lanes (V20 P0 / acceptance scenario A).
 *
 * One representative operates four channel identities across two people. The
 * default dashboard must expose every lane with its exact numerator, and the
 * profile/channel filters must be optional views over that same population.
 */
import { describe, expect, it } from 'vitest'
import {
  buildAssignedLanes,
  NO_ASSIGNED_LANE_FILTER,
  type AssignedLaneRow,
} from '@/lib/rep-home/assigned-lanes'

const LABELS: Record<string, string> = {
  connection_request: 'Qualified connections',
  application: 'Confirmed applications',
  email: 'Personalized email preparations',
}

function laneRow(overrides: Partial<AssignedLaneRow> & Pick<AssignedLaneRow, 'revenueIdentityId' | 'identityName' | 'channel'>): AssignedLaneRow {
  return {
    personId: null,
    personName: null,
    targets: [],
    ...overrides,
  }
}

const SCENARIO_A: AssignedLaneRow[] = [
  laneRow({
    revenueIdentityId: 'id-aneeb-linkedin',
    identityName: 'Muhammad Aneeb · LinkedIn',
    channel: 'linkedin',
    personId: 'person-aneeb',
    personName: 'Muhammad Aneeb',
    targets: [
      { activityType: 'connection_request', targetCount: 30, personalTargetCount: 30, completedCount: 18, remaining: 12, status: 'on_track' },
    ],
  }),
  laneRow({
    revenueIdentityId: 'id-hassan-upwork',
    identityName: 'Hassan Saulat · Upwork',
    channel: 'upwork',
    personId: 'person-hassan',
    personName: 'Hassan Saulat',
    targets: [
      { activityType: 'application', targetCount: 10, personalTargetCount: 10, completedCount: 6, remaining: 4, status: 'on_track' },
    ],
  }),
  laneRow({
    revenueIdentityId: 'id-aneeb-email',
    identityName: 'Muhammad Aneeb · Email',
    channel: 'email',
    personId: 'person-aneeb',
    personName: 'Muhammad Aneeb',
    targets: [
      { activityType: 'email', targetCount: 30, personalTargetCount: 30, completedCount: 12, remaining: 18, status: 'on_track' },
    ],
  }),
  laneRow({
    revenueIdentityId: 'id-hassan-direct-apply',
    identityName: 'Hassan Saulat · Direct Apply',
    channel: 'direct_apply',
    personId: 'person-hassan',
    personName: 'Hassan Saulat',
    targets: [
      { activityType: 'application', targetCount: 20, personalTargetCount: 20, completedCount: 5, remaining: 15, status: 'on_track' },
    ],
  }),
]

describe('REP_ASSIGNED_LANES — full authorized population', () => {
  it('shows all four assigned channel lanes without any filter', () => {
    const result = buildAssignedLanes(SCENARIO_A, LABELS)
    expect(result.lanes).toHaveLength(4)
    expect(result.lanes.map((lane) => `${lane.channel}:${lane.activityType}`).sort()).toEqual([
      'direct_apply:application',
      'email:email',
      'linkedin:connection_request',
      'upwork:application',
    ])
    expect(result.totals.channelCount).toBe(4)
    expect(result.totals.profileCount).toBe(2)
  })

  it('reports the exact per-lane numerators and denominators', () => {
    const result = buildAssignedLanes(SCENARIO_A, LABELS)
    const byKey = new Map(result.lanes.map((lane) => [`${lane.channel}:${lane.activityType}`, lane]))
    expect(byKey.get('linkedin:connection_request')).toMatchObject({ completed: 18, assigned: 30, remaining: 12 })
    expect(byKey.get('upwork:application')).toMatchObject({ completed: 6, assigned: 10, remaining: 4 })
    expect(byKey.get('email:email')).toMatchObject({ completed: 12, assigned: 30, remaining: 18 })
    expect(byKey.get('direct_apply:application')).toMatchObject({ completed: 5, assigned: 20, remaining: 15 })
    expect(result.totals).toMatchObject({ assigned: 90, completed: 41, remaining: 49 })
  })

  it('reconciles with the canonical headline required-activities total', () => {
    const result = buildAssignedLanes(SCENARIO_A, LABELS)
    const headline = SCENARIO_A.reduce(
      (sum, row) => sum + row.targets.reduce((inner, target) => inner + target.personalTargetCount, 0),
      0,
    )
    expect(result.totals.assigned).toBe(headline)
  })

  it('filters by professional profile without losing the other profile until reset', () => {
    const aneeb = buildAssignedLanes(SCENARIO_A, LABELS, { profileId: 'person-aneeb', channel: null })
    expect(aneeb.lanes.map((lane) => lane.channel).sort()).toEqual(['email', 'linkedin'])
    expect(aneeb.totals.assigned).toBe(60)

    const hassan = buildAssignedLanes(SCENARIO_A, LABELS, { profileId: 'person-hassan', channel: null })
    expect(hassan.lanes.map((lane) => lane.channel).sort()).toEqual(['direct_apply', 'upwork'])

    const all = buildAssignedLanes(SCENARIO_A, LABELS, NO_ASSIGNED_LANE_FILTER)
    expect(all.lanes).toHaveLength(4)
  })

  it('filters by channel', () => {
    const email = buildAssignedLanes(SCENARIO_A, LABELS, { profileId: null, channel: 'email' })
    expect(email.lanes).toHaveLength(1)
    expect(email.lanes[0]).toMatchObject({ channel: 'email', completed: 12, assigned: 30 })
  })

  it('groups by channel and by profile', () => {
    const byChannel = buildAssignedLanes(SCENARIO_A, LABELS, NO_ASSIGNED_LANE_FILTER, 'channel')
    expect(byChannel.groups).toHaveLength(4)
    expect(byChannel.groups.map((group) => group.title).sort()).toEqual([
      'Direct Apply',
      'Email',
      'LinkedIn',
      'Upwork',
    ])

    const byProfile = buildAssignedLanes(SCENARIO_A, LABELS, NO_ASSIGNED_LANE_FILTER, 'profile')
    expect(byProfile.groups).toHaveLength(2)
    expect(byProfile.groups.map((group) => group.title).sort()).toEqual(['Hassan Saulat', 'Muhammad Aneeb'])
  })
})

describe('REP_ASSIGNED_LANES — canonical personal-expectation rule', () => {
  it('never presents a shared, unallocated lane as personal assigned work', () => {
    const rows: AssignedLaneRow[] = [
      laneRow({
        revenueIdentityId: 'id-shared',
        identityName: 'Shared · Upwork',
        channel: 'upwork',
        targets: [
          { activityType: 'application', targetCount: 10, personalTargetCount: 0, completedCount: 4, remaining: 6, status: 'on_track' },
        ],
      }),
    ]
    const result = buildAssignedLanes(rows, LABELS)
    expect(result.lanes).toHaveLength(0)
    expect(result.totals.assigned).toBe(0)
  })

  it('shows over-completion separately instead of clamping it away', () => {
    const rows: AssignedLaneRow[] = [
      laneRow({
        revenueIdentityId: 'id-over',
        identityName: 'Aneeb · LinkedIn',
        channel: 'linkedin',
        targets: [
          { activityType: 'connection_request', targetCount: 30, personalTargetCount: 30, completedCount: 34, remaining: 0, status: 'completed' },
        ],
      }),
    ]
    const result = buildAssignedLanes(rows, LABELS)
    expect(result.lanes[0]).toMatchObject({ assigned: 30, completed: 34, remaining: 0, overCompleted: 4 })
    expect(result.totals.overCompleted).toBe(4)
  })

  it('labels activities through the canonical catalog, never the raw key', () => {
    const result = buildAssignedLanes(SCENARIO_A, LABELS)
    expect(result.lanes.find((lane) => lane.channel === 'linkedin')?.label).toBe('Qualified connections')
    const unlabelled = buildAssignedLanes(
      [laneRow({
        revenueIdentityId: 'id-x',
        identityName: 'X · Email',
        channel: 'email',
        targets: [{ activityType: 'followup', targetCount: 5, personalTargetCount: 5, completedCount: 0, remaining: 5, status: 'on_track' }],
      })],
      {},
    )
    expect(unlabelled.lanes[0].label).toBe('followup')
  })
})

describe('REP_ASSIGNED_LANES — configured channels use registry names', () => {
  const CHANNEL_LABELS: Record<string, string> = {
    'chan-partner': 'Partner Research',
    'chan-agency': 'Agency Partnerships',
  }

  it('renders a configured channel by its registry name, never "Other"', () => {
    const rows: AssignedLaneRow[] = [
      laneRow({
        revenueIdentityId: 'id-partner',
        identityName: 'Aneeb · Partner Research',
        channel: 'other',
        channelId: 'chan-partner',
        personId: 'person-aneeb',
        personName: 'Muhammad Aneeb',
        targets: [
          { activityType: 'introduction_confirmed', targetCount: 10, personalTargetCount: 10, completedCount: 3, remaining: 7, status: 'on_track' },
        ],
      }),
    ]
    const result = buildAssignedLanes(rows, LABELS, NO_ASSIGNED_LANE_FILTER, 'channel', CHANNEL_LABELS)
    expect(result.lanes[0]).toMatchObject({ channel: 'other', channelKey: 'chan-partner', channelName: 'Partner Research', completed: 3, assigned: 10 })
    expect(result.lanes[0].channelName).not.toBe('Other')
    expect(result.groups[0].title).toBe('Partner Research')
    expect(result.channels).toEqual([{ id: 'chan-partner', name: 'Partner Research' }])
  })

  it('keeps two configured channels that share a legacy enum distinct', () => {
    const rows: AssignedLaneRow[] = [
      laneRow({
        revenueIdentityId: 'id-partner',
        identityName: 'Aneeb · Partner Research',
        channel: 'other',
        channelId: 'chan-partner',
        targets: [{ activityType: 'introduction_confirmed', targetCount: 10, personalTargetCount: 10, completedCount: 0, remaining: 10, status: 'on_track' }],
      }),
      laneRow({
        revenueIdentityId: 'id-agency',
        identityName: 'Aneeb · Agency Partnerships',
        channel: 'other',
        channelId: 'chan-agency',
        targets: [{ activityType: 'introduction_confirmed', targetCount: 4, personalTargetCount: 4, completedCount: 0, remaining: 4, status: 'on_track' }],
      }),
    ]
    const result = buildAssignedLanes(rows, LABELS, NO_ASSIGNED_LANE_FILTER, 'channel', CHANNEL_LABELS)
    expect(result.totals.channelCount).toBe(2)
    expect(result.groups.map((group) => group.title).sort()).toEqual(['Agency Partnerships', 'Partner Research'])

    const filtered = buildAssignedLanes(rows, LABELS, { profileId: null, channel: 'chan-agency' }, 'channel', CHANNEL_LABELS)
    expect(filtered.lanes).toHaveLength(1)
    expect(filtered.lanes[0].channelName).toBe('Agency Partnerships')
  })

  it('falls back to the legacy enum label only when the registry has no entry', () => {
    const rows: AssignedLaneRow[] = [
      laneRow({
        revenueIdentityId: 'id-linkedin',
        identityName: 'Aneeb · LinkedIn',
        channel: 'linkedin',
        targets: [{ activityType: 'connection_request', targetCount: 1, personalTargetCount: 1, completedCount: 0, remaining: 1, status: 'on_track' }],
      }),
    ]
    expect(buildAssignedLanes(rows, LABELS, NO_ASSIGNED_LANE_FILTER, 'channel', CHANNEL_LABELS).lanes[0].channelName).toBe('LinkedIn')
    expect(buildAssignedLanes(rows, LABELS).lanes[0].channelName).toBe('LinkedIn')
  })
})

describe('REP_ASSIGNED_LANES — authorized shared obligations', () => {
  it('reports a shared executable requirement separately instead of dropping it', () => {
    const rows: AssignedLaneRow[] = [
      laneRow({
        revenueIdentityId: 'id-shared',
        identityName: 'Shared · Upwork',
        channel: 'upwork',
        targets: [
          { activityType: 'application', targetCount: 10, personalTargetCount: 0, completedCount: 4, remaining: 6, status: 'on_track', targetable: true, laneTarget: 10, allocation: null, shared: true },
        ],
      }),
    ]
    const result = buildAssignedLanes(rows, LABELS)
    expect(result.lanes).toHaveLength(0)
    expect(result.totals.assigned).toBe(0)
    expect(result.shared).toHaveLength(1)
    expect(result.shared[0]).toMatchObject({
      reason: 'shared_requirement',
      reasonLabel: 'Shared executable requirement',
      assigned: 10,
      completed: 4,
      remaining: 6,
    })
    expect(result.totals.sharedCount).toBe(1)
  })

  it('distinguishes tracked-only, unallocated and paused lanes', () => {
    const rows: AssignedLaneRow[] = [
      laneRow({
        revenueIdentityId: 'id-tracked',
        identityName: 'A · Email',
        channel: 'email',
        targets: [{ activityType: 'email_reply_handled', targetCount: 5, personalTargetCount: 0, completedCount: 1, remaining: 4, status: 'on_track', targetable: false, laneTarget: 5, allocation: null, shared: false }],
      }),
      laneRow({
        revenueIdentityId: 'id-unallocated',
        identityName: 'B · LinkedIn',
        channel: 'linkedin',
        targets: [{ activityType: 'connection_request', targetCount: 20, personalTargetCount: 0, completedCount: 0, remaining: 20, status: 'on_track', targetable: true, laneTarget: 20, allocation: 0, shared: false }],
      }),
      laneRow({
        revenueIdentityId: 'id-paused',
        identityName: 'C · Upwork',
        channel: 'upwork',
        targets: [{ activityType: 'application', targetCount: 10, personalTargetCount: 0, completedCount: 0, remaining: 0, status: 'on_track', targetable: true, laneTarget: 0, allocation: null, shared: false }],
      }),
    ]
    const result = buildAssignedLanes(rows, LABELS)
    const byIdentity = new Map(result.shared.map((lane) => [lane.identityId, lane.reason]))
    expect(byIdentity.get('id-tracked')).toBe('tracked_only')
    expect(byIdentity.get('id-unallocated')).toBe('unallocated')
    expect(byIdentity.get('id-paused')).toBe('paused')
    expect(result.lanes).toHaveLength(0)
  })
})
