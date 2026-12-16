import { describe, expect, it } from 'vitest'
import {
  attachChannelTasks,
  buildCommandTargets,
  buildCommandMatrix,
  buildCommandActions,
  buildCommandChannelProgress,
  deriveCommandSummary,
} from '@/lib/team/command-center'
import { assembleTeamLive } from '@/lib/admin/team-live'
import { buildTeamProfiles } from '@/lib/team/profiles'
import type { IdentityPlanProgress } from '@/lib/targets/load-plan-progress'
import type { PeopleDirectory } from '@/lib/operations/people'
import type { CanonicalAssignmentSet } from '@/lib/profiles/canonical'
import type { TeamDaySummary } from '@/lib/rep-day/team'
import type { CoveragePlan, CoverageStatus } from '@/lib/coverage/engine'
import type { CommandChannelProgress, CommandProfileFact } from '@/lib/team/command-center'
import type { OrganizationDailySummary } from '@/lib/execution/accountability'

const repNameById = new Map([
  ['r1', 'Ahmad'],
  ['r2', 'Dawood'],
  ['r3', 'Aneeb'],
])

function progressRow(overrides: Partial<IdentityPlanProgress>): IdentityPlanProgress {
  return {
    identityId: 'id-1',
    identityName: 'Aneeb · LinkedIn',
    channel: 'linkedin',
    personId: 'p1',
    personName: 'Aneeb',
    target: 20,
    completed: 8,
    remaining: 12,
    lanes: [
      {
        activityType: 'connection_request',
        label: 'Connections',
        targetCount: 20,
        completedCount: 8,
        remaining: 12,
        targetable: true,
        allocations: [],
      },
    ],
    contributions: [
      { repId: 'r1', completedCount: 5 },
      { repId: 'r2', completedCount: 3 },
    ],
    allocations: [],
    allocated: false,
    hasPlan: true,
    shared: true,
    pace: 'on_track',
    expectedByNow: 10,
    ...overrides,
  }
}

function directory(overrides: Partial<PeopleDirectory>): PeopleDirectory {
  return {
    rows: [],
    teams: [],
    attention: [],
    businessDate: '2026-11-16',
    ...overrides,
  }
}

function canonical(overrides: Partial<CanonicalAssignmentSet>): CanonicalAssignmentSet {
  return {
    businessDate: '2026-11-16',
    ambiguous: [],
    unassigned: [],
    profiles: [],
    ...overrides,
  }
}

function plan(overrides: Partial<CoveragePlan>): CoveragePlan {
  const counts: Record<CoverageStatus, number> = { COVERED: 0, BACKUP_ACTIVE: 0, AT_RISK: 0, UNCOVERED: 0 }
  return {
    businessDate: '2026-11-16',
    isWorkingDay: true,
    coveragePolicy: 'APPROVAL_REQUIRED',
    totalProfiles: 0,
    counts,
    profiles: [],
    requiresApproval: [],
    unchanged: 0,
    ...overrides,
  }
}

function teamDay(): TeamDaySummary {
  return {
    businessDate: '2026-11-16',
    timezone: 'Asia/Karachi',
    isWorkingDay: true,
    workdayProgress: 0.5,
    minutesRemaining: 240,
    workdayStart: '09:00',
    workdayEnd: '18:00',
    counts: { NOT_STARTED: 0, ACTIVE: 2, AT_RISK: 0, CRITICAL: 0, READY_TO_CLOSE: 0, CLOSED: 0, MISSED: 0 },
    totals: { reps: 2, requiredRemaining: 12, commitmentProgress: 0, repliesWaiting: 3, actionsToday: 8, pipelineCreated: 0 },
    reps: [],
  }
}

describe('buildCommandTargets', () => {
  it('counts one shared lane once and names every contributor', () => {
    const rows = buildCommandTargets([progressRow({})], repNameById)
    expect(rows).toHaveLength(1)
    expect(rows[0].target).toBe(20)
    expect(rows[0].completed).toBe(8)
    expect(rows[0].shared).toBe(true)
    expect(rows[0].contributors.map((row) => row.repName)).toEqual(['Ahmad', 'Dawood'])
  })

  it('marks an allocated lane and keeps per-operator shares', () => {
    const row = progressRow({
      allocated: true,
      lanes: [
        {
          activityType: 'connection_request',
          label: 'Connections',
          targetCount: 20,
          completedCount: 8,
          remaining: 12,
          targetable: true,
          allocations: [
            { repId: 'r1', targetCount: 12 },
            { repId: 'r2', targetCount: 8 },
          ],
        },
      ],
      allocations: [
        { repId: 'r1', targetCount: 12 },
        { repId: 'r2', targetCount: 8 },
      ],
    })
    const [target] = buildCommandTargets([row], repNameById)
    expect(target.allocated).toBe(true)
    expect(target.shared).toBe(false)
    expect(target.contributors.find((entry) => entry.repId === 'r1')?.allocation).toBe(12)
  })
})

describe('buildCommandMatrix', () => {
  it('shows every operator on a shared profile and counts the lane target once', () => {
    const set = canonical({
      profiles: [
        {
          profileId: 'p1',
          profileName: 'Aneeb',
          channels: ['linkedin'],
          identityIds: ['id-1'],
          assignedReps: [],
          primaryRepId: 'r3',
          primaryRepName: 'Aneeb',
          primarySource: 'coverage',
          primaryReason: 'Explicit primary coverage',
          backups: [{ repId: 'r2', repName: 'Dawood', priority: 2, source: 'coverage' }],
          operators: [{ repId: 'r1', repName: 'Ahmad', priority: 1, source: 'coverage' }],
          coverageState: 'EXPLICIT',
          needsReview: false,
          reviewReasons: [],
        },
      ],
    })
    const rows = buildCommandMatrix({
      directory: directory({
        rows: [
          { repId: 'r1', repName: 'Ahmad', roleLabel: 'Rep', availability: 'WORKING' },
          { repId: 'r3', repName: 'Aneeb', roleLabel: 'Rep', availability: 'WORKING' },
        ] as PeopleDirectory['rows'],
      }),
      canonical: set,
      progress: [progressRow({})],
    })
    const ahmad = rows.find((row) => row.repId === 'r1')
    const aneeb = rows.find((row) => row.repId === 'r3')
    expect(ahmad?.assignments[0]).toMatchObject({ role: 'OPERATOR', target: 20, contribution: 5, shared: true })
    expect(aneeb?.assignments[0]).toMatchObject({ role: 'PRIMARY', target: 20, contribution: 0 })
  })
})

describe('buildCommandActions', () => {
  it('ranks coverage before assignments and tasks', () => {
    const actions = buildCommandActions({
      plan: plan({
        profiles: [
          { profileId: 'p1', name: 'Aneeb', status: 'UNCOVERED' },
        ] as CoveragePlan['profiles'],
      }),
      canonical: canonical({
        unassigned: [
          { profileId: 'p2', profileName: 'Orphan', channels: ['upwork'] },
        ] as CanonicalAssignmentSet['unassigned'],
      }),
      directory: directory({
        rows: [
          { repId: 'r1', repName: 'Ahmad', overdueTasks: 2, status: 'Critical' },
        ] as PeopleDirectory['rows'],
      }),
      targets: [],
      profiles: [],
    })
    expect(actions[0].category).toBe('coverage')
    expect(actions[0].severity).toBe('critical')
    expect(actions.map((action) => action.category)).toEqual(['coverage', 'assignment', 'task'])
  })
})

describe('deriveCommandSummary', () => {
  it('sums target lanes once and counts unassigned profiles', () => {
    const summary = deriveCommandSummary({
      team: teamDay(),
      plan: plan({ profiles: [{ profileId: 'p1', status: 'UNCOVERED' }] as CoveragePlan['profiles'] }),
      canonical: canonical({
        unassigned: [{ profileId: 'p2', profileName: 'Orphan' }] as CanonicalAssignmentSet['unassigned'],
      }),
      targets: buildCommandTargets([progressRow({})], repNameById),
      profiles: [
        { profileId: 'p1', pendingAcknowledgementRepIds: ['r1'] },
      ] as CommandProfileFact[],    })
    expect(summary.target).toBe(20)
    expect(summary.completed).toBe(8)
    expect(summary.unassignedProfiles).toBe(1)
    expect(summary.unacknowledged).toBe(1)
    expect(summary.coverage.UNCOVERED).toBe(1)
  })
})

describe('shared plan projection', () => {
  it('gives every operator the lane but never double-counts it at profile level', () => {
    const payload = assembleTeamLive({
      now: new Date('2026-11-16T10:00:00.000Z'),
      businessDate: '2026-11-16',
      timezone: 'Asia/Karachi',
      reps: [
        { id: 'r1', name: 'Ahmad', role: 'rep' },
        { id: 'r2', name: 'Dawood', role: 'rep' },
      ],
      identities: [{ id: 'id-1', identity_name: 'Aneeb', channel: 'linkedin', title: null, profile_id: 'p1' }],
      assignments: [
        { revenue_identity_id: 'id-1', rep_id: 'r1' },
        { revenue_identity_id: 'id-1', rep_id: 'r2' },
      ],
      targets: [
        { rep_id: 'r1', revenue_identity_id: 'id-1', activity_type: 'connection_request', target_count: 20, shared: true, allocation: null },
        { rep_id: 'r2', revenue_identity_id: 'id-1', activity_type: 'connection_request', target_count: 20, shared: true, allocation: null },
      ],
      accountability: [
        { rep_id: 'r1', revenue_identity_id: 'id-1', activity_type: 'connection_request', completed_count: 5 },
        { rep_id: 'r2', revenue_identity_id: 'id-1', activity_type: 'connection_request', completed_count: 3 },
      ],
      messages: [],
      leadsToday: [],
      extractions: [],
      openLeads: [],
      profiles: [{ id: 'p1', display_name: 'Aneeb', person_id: null }],
    })

    const ahmad = payload.people.find((person) => person.repId === 'r1')
    const dawood = payload.people.find((person) => person.repId === 'r2')
    expect(ahmad?.goals[0]).toMatchObject({ target: 20, shared: true, personal: 0 })
    expect(ahmad?.sharedTarget).toBe(20)
    expect(ahmad?.totalTarget).toBe(0)
    expect(dawood?.totalCompleted).toBe(3)

    const profiles = buildTeamProfiles(payload)
    expect(profiles).toHaveLength(1)
    expect(profiles[0].targetCount).toBe(20)
  })

  it('uses an allocated share as the personal target', () => {
    const payload = assembleTeamLive({
      now: new Date('2026-11-16T10:00:00.000Z'),
      businessDate: '2026-11-16',
      timezone: 'Asia/Karachi',
      reps: [
        { id: 'r1', name: 'Ahmad', role: 'rep' },
        { id: 'r2', name: 'Dawood', role: 'rep' },
      ],
      identities: [{ id: 'id-1', identity_name: 'Aneeb', channel: 'linkedin', title: null, profile_id: 'p1' }],
      assignments: [
        { revenue_identity_id: 'id-1', rep_id: 'r1' },
        { revenue_identity_id: 'id-1', rep_id: 'r2' },
      ],
      targets: [
        { rep_id: 'r1', revenue_identity_id: 'id-1', activity_type: 'connection_request', target_count: 20, shared: false, allocation: 12 },
        { rep_id: 'r2', revenue_identity_id: 'id-1', activity_type: 'connection_request', target_count: 20, shared: false, allocation: 8 },
      ],
      accountability: [],
      messages: [],
      leadsToday: [],
      extractions: [],
      openLeads: [],
      profiles: [{ id: 'p1', display_name: 'Aneeb', person_id: null }],
    })
    const ahmad = payload.people.find((person) => person.repId === 'r1')
    const dawood = payload.people.find((person) => person.repId === 'r2')
    expect(ahmad?.totalTarget).toBe(12)
    expect(dawood?.totalTarget).toBe(8)
  })
})

describe('buildCommandChannelProgress', () => {
  function profileWithChain(overrides: Record<string, unknown> = {}) {
    return {
      profileId: 'p1',
      profileName: 'Aneeb',
      channels: ['linkedin'],
      identityIds: ['id-1'],
      assignedReps: [],
      primaryRepId: 'r3',
      primaryRepName: 'Aneeb',
      primarySource: 'coverage',
      primaryReason: 'Explicit primary coverage',
      backups: [{ repId: 'r2', repName: 'Dawood', priority: 2, source: 'coverage' }],
      operators: [{ repId: 'r1', repName: 'Ahmad', priority: 1, source: 'coverage' }],
      coverageState: 'EXPLICIT',
      needsReview: false,
      reviewReasons: [],
      identityChains: [
        {
          identityId: 'id-1',
          channel: 'linkedin',
          primaryRepId: 'r3',
          primaryRepName: 'Aneeb',
          operators: [{ repId: 'r1', repName: 'Ahmad', priority: 1, source: 'coverage' }],
          backups: [{ repId: 'r2', repName: 'Dawood', priority: 2, source: 'coverage' }],
        },
      ],
      ...overrides,
    }
  }

  it('gives each executor the shared lane target with their own contribution only', () => {
    const rows = buildCommandChannelProgress({
      canonical: canonical({ profiles: [profileWithChain() as never] }),
      progress: [progressRow({})],
    })
    expect(rows.r1).toEqual([
      {
        identityId: 'id-1',
        channel: 'linkedin',
        profileId: 'p1',
        profileName: 'Aneeb',
        target: 20,
        completed: 5,
        remaining: 15,
        hasTarget: true,
        shared: true,
        lanes: [
          {
            activityType: 'connection_request',
            label: 'Connections',
            target: 20,
            completed: 8,
            remaining: 12,
            targetable: true,
          },
        ],
        actions: [],
        tasks: [],
      },
    ])
    // The primary contributes nothing today but still carries the requirement.
    expect(rows.r3?.[0]).toMatchObject({ target: 20, completed: 0 })
    // Backups never execute, so they are absent rather than shown as 0%.
    expect(rows.r2).toBeUndefined()
  })

  it('uses an allocated share as the denominator instead of the whole lane', () => {
    const rows = buildCommandChannelProgress({
      canonical: canonical({ profiles: [profileWithChain() as never] }),
      progress: [
        progressRow({
          allocated: true,
          allocations: [{ repId: 'r1', targetCount: 8 }],
        }),
      ],
    })
    expect(rows.r1?.[0]).toMatchObject({ target: 8, completed: 5, remaining: 3, shared: false })
    // A primary with no allocation on an allocated lane carries no personal
    // requirement; showing the whole lane would invent work they do not owe.
    expect(rows.r3).toBeUndefined()
  })

  it('omits channels with no canonical plan so no target is invented', () => {
    const rows = buildCommandChannelProgress({
      canonical: canonical({ profiles: [profileWithChain() as never] }),
      progress: [],
    })
    expect(rows.r1).toBeUndefined()
  })
})

describe('canonical merge authorities', () => {
  it('uses the accountability summary as the one target authority', () => {
    const summary = deriveCommandSummary({
      team: teamDay(),
      plan: plan({}),
      canonical: canonical({}),
      // A lane sum that disagrees with the ledger must not win.
      targets: buildCommandTargets([progressRow({ target: 999, completed: 999 })], repNameById),
      profiles: [],
      accountability: { requirement: 10, completed: 4 } as OrganizationDailySummary,
    })
    expect(summary.target).toBe(10)
    expect(summary.completed).toBe(4)
    expect(summary.remaining).toBe(6)
  })

  it('keeps organization unallocated requirement out of the per-rep matrix', () => {
    const summary = deriveCommandSummary({
      team: teamDay(),
      plan: plan({}),
      canonical: canonical({}),
      targets: buildCommandTargets([progressRow({})], repNameById),
      profiles: [],
      accountability: { requirement: 17, completed: 4, unallocated: 7 } as OrganizationDailySummary,
    })
    expect(summary.target).toBe(17)
    const rows = buildCommandMatrix({
      directory: directory({
        rows: [{ repId: 'r1', repName: 'Ahmad', roleLabel: 'Rep', availability: 'WORKING' }] as PeopleDirectory['rows'],
      }),
      canonical: canonical({
        profiles: [
          {
            profileId: 'p1',
            profileName: 'Aneeb',
            channels: ['linkedin'],
            identityIds: ['id-1'],
            assignedReps: [],
            primaryRepId: 'r1',
            primaryRepName: 'Ahmad',
            primarySource: 'coverage',
            primaryReason: 'Explicit primary coverage',
            backups: [],
            operators: [],
            coverageState: 'EXPLICIT',
            needsReview: false,
            reviewReasons: [],
          },
        ],
      }),
      progress: [progressRow({})],
    })
    expect(rows.find((row) => row.repId === 'r1')?.assignments[0]?.target).toBe(20)
  })

  it('attributes coverage blockers and pending approvals to the owning rep', () => {
    const actions = buildCommandActions({
      plan: plan({
        profiles: [
          { profileId: 'p1', name: 'Aneeb', status: 'UNCOVERED', primaryRepId: 'r1', primaryRepName: 'Ahmad' },
        ] as CoveragePlan['profiles'],
        requiresApproval: [
          {
            profileId: 'p1',
            profileName: 'Aneeb',
            kind: 'COVER',
            fromRepId: 'r2',
            fromRepName: 'Dawood',
            toRepId: 'r1',
            toRepName: 'Ahmad',
            reason: 'Primary on leave',
          },
        ] as CoveragePlan['requiresApproval'],
      }),
      canonical: canonical({}),
      directory: directory({ rows: [{ repId: 'r1', repName: 'Ahmad' }] as PeopleDirectory['rows'] }),
      targets: [],
      profiles: [],
    })
    const uncovered = actions.find((action) => action.id === 'uncovered:p1')
    const approval = actions.find((action) => action.id === 'approval:p1:COVER')
    expect(uncovered?.repId).toBe('r1')
    expect(approval?.repId).toBe('r1')
    expect(approval?.href).toBe('/team/profiles/p1')
  })
})

describe('attachChannelTasks', () => {
  it('reveals only the matching rep’s open tasks on that channel', () => {
    const segment: CommandChannelProgress = {
      identityId: 'id-1',
      channel: 'linkedin',
      profileId: 'p1',
      profileName: 'Aneeb',
      target: 20,
      completed: 5,
      remaining: 15,
      hasTarget: true,
      shared: true,
      lanes: [],
      actions: [],
      tasks: [],
    }
    const out = attachChannelTasks({ r1: [segment] }, [
      { assigneeRepId: 'r1', revenueIdentityId: 'id-1', id: 't1', title: 'Draft', status: 'OPEN', dueAt: null, overdue: false },
      { assigneeRepId: 'r1', revenueIdentityId: 'id-2', id: 't2', title: 'Other channel', status: 'OPEN', dueAt: null, overdue: false },
      { assigneeRepId: 'r2', revenueIdentityId: 'id-1', id: 't3', title: 'Not yours', status: 'IN_PROGRESS', dueAt: null, overdue: true },
    ])
    expect(out.r1?.[0]?.tasks.map((task) => task.id)).toEqual(['t1'])
  })
})
