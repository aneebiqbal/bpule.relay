import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildAdminTeamCommand } from '@/lib/admin/team-command'
import type { CommandCenterData, CommandMatrixRow } from '@/lib/team/command-center'
import type { OrganizationDailySummary } from '@/lib/execution/accountability'
import type { PeopleDirectory, PeopleRow } from '@/lib/operations/people'
import type { TeamDaySummary, TeamDayRow } from '@/lib/rep-day/team'
import type { CoveragePlan } from '@/lib/coverage/engine'
import type { TimelineRow } from '@/lib/operations/activity'

/**
 * The Admin Team Command Center merges canonical contracts into one rep row.
 * These tests pin the invariants that matter: no second ledger, no mixed
 * org/rep requirement, capacity only from configured minutes, and blockers
 * surfaced from coverage.
 */

function teamRow(overrides: Partial<TeamDayRow>): TeamDayRow {
  return {
    repId: 'r1',
    repName: 'Ahmad',
    repRole: 'rep',
    state: 'ACTIVE',
    checkInAt: '2026-11-29T09:05:00.000Z',
    closedAt: null,
    lateStart: false,
    exceptionState: 'NONE',
    commitmentProgress: 0.4,
    requiredRemaining: 6,
    minutesRemaining: 240,
    repliesWaiting: 1,
    actionsToday: 4,
    pipelineCreated: 0,
    lastActivityAt: '2026-11-29T11:00:00.000Z',
    identities: [],
    ...overrides,
  }
}

function peopleRow(overrides: Partial<PeopleRow>): PeopleRow {
  return {
    repId: 'r1',
    repName: 'Ahmad',
    activeProfile: 'Aneeb',
    channel: 'linkedin',
    completedToday: 4,
    repliesWaiting: 1,
    followUpsOverdue: 0,
    highPriority: 0,
    overdueTasks: 0,
    meetings: 0,
    wins: 0,
    targetPct: 40,
    status: 'On track',
    roleLabel: 'Rep',
    teams: [],
    openLeads: 2,
    lastActivityAt: '2026-11-29T11:00:00.000Z',
    dayState: 'ACTIVE',
    profiles: ['Aneeb'],
    responsibilities: [{ name: 'Aneeb', channels: ['linkedin'] }],
    availability: 'AVAILABLE',
    ...overrides,
  }
}

function matrixRow(overrides: Partial<CommandMatrixRow>): CommandMatrixRow {
  return {
    repId: 'r1',
    repName: 'Ahmad',
    roleLabel: 'Rep',
    availability: 'AVAILABLE',
    assignments: [],
    ...overrides,
  }
}

function coverage(overrides: Partial<CoveragePlan>): CoveragePlan {
  return {
    businessDate: '2026-11-29',
    isWorkingDay: true,
    coveragePolicy: 'APPROVAL_REQUIRED',
    totalProfiles: 1,
    counts: { COVERED: 1, BACKUP_ACTIVE: 0, AT_RISK: 0, UNCOVERED: 0 },
    profiles: [
      {
        profileId: 'p1',
        name: 'Aneeb',
        status: 'COVERED',
        primaryRepId: 'r1',
        primaryRepName: 'Ahmad',
        primaryAvailability: 'AVAILABLE',
        primarySource: 'coverage',
        activeCoveringRepId: null,
        activeCoveringRepName: null,
        coverageExpiring: false,
        ineligibleReason: null,
      },
    ],
    requiresApproval: [],
    unchanged: 0,
    ...overrides,
  }
}

function data(overrides: Partial<CommandCenterData>): CommandCenterData {
  const team: TeamDaySummary = {
    businessDate: '2026-11-29',
    timezone: 'Asia/Karachi',
    dailyResetTime: '00:00',
    isWorkingDay: true,
    workdayProgress: 0.5,
    minutesRemaining: 240,
    workdayStart: '09:00',
    workdayEnd: '18:00',
    counts: { NOT_STARTED: 0, ACTIVE: 1, AT_RISK: 0, CRITICAL: 0, READY_TO_CLOSE: 0, CLOSED: 0, MISSED: 0 },
    totals: { reps: 1, requiredRemaining: 6, commitmentProgress: 0.4, repliesWaiting: 1, actionsToday: 4, pipelineCreated: 0 },
    reps: [teamRow({})],
  }
  const directory: PeopleDirectory = { rows: [peopleRow({})], teams: [], attention: [], businessDate: '2026-11-29' }
  const base: CommandCenterData = {
    businessDate: '2026-11-29',
    timezone: 'Asia/Karachi',
    isWorkingDay: true,
    summary: {
      people: 1,
      working: 1,
      behind: 0,
      onLeave: 0,
      repliesWaiting: 1,
      overdueTasks: 0,
      unassignedProfiles: 0,
      unacknowledged: 0,
      target: 10,
      completed: 4,
      remaining: 6,
      coverage: { COVERED: 1, BACKUP_ACTIVE: 0, AT_RISK: 0, UNCOVERED: 0 },
    },
    actions: [],
    matrix: [matrixRow({})],
    targets: [],
    coverage: coverage({}),
    profiles: [],
    timeline: [] as TimelineRow[],
    team,
    directory,
    accountability: null,
  }
  return { ...base, ...overrides }
}

function accountability(overrides: Partial<OrganizationDailySummary>): OrganizationDailySummary {
  return {
    organizationId: 'o1',
    businessDate: '2026-11-29',
    timezone: 'Asia/Karachi',
    tracked: 10,
    requirement: 10,
    assigned: 10,
    unseatedAllocationUnits: 0,
    unallocated: 0,
    completed: 4,
    remaining: 6,
    reps: [
      {
        repId: 'r1',
        repName: 'Ahmad',
        assigned: 10,
        completed: 4,
        remaining: 6,
        sharedTarget: 0,
        lanes: [{ identityId: 'id-1', activityType: 'connection_request', targetCount: 10, completed: 4, allocation: null }],
      },
    ],
    lanes: [
      {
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
      },
    ],
    ...overrides,
  }
}

describe('buildAdminTeamCommand', () => {
  it('merges one rep row from the canonical contracts without a second ledger', () => {
    const result = buildAdminTeamCommand({
      data: data({ accountability: accountability({}) }),
      capacityByRep: { r1: 60 },
      effortFor: (lane) => ({ connection_request: 1 })[lane.activityType] ?? 0,
    })
    const row = result.rows.find((entry) => entry.repId === 'r1')
    expect(row).toBeTruthy()
    expect(row!.assigned).toBe(10)
    expect(row!.completed).toBe(4)
    expect(row!.remaining).toBe(6)
    expect(row!.plannedMinutes).toBe(10)
    expect(row!.utilizationPct).toBe(17)
    expect(row!.capacityStatus).toBe('available')
  })

  it('counts a solo lane owner who has no allocation row', () => {
    const solo = accountability({
      lanes: [
        {
          planId: 'plan-2',
          identityId: 'id-2',
          identityName: 'Upwork · Aneeb',
          channel: 'upwork',
          profileId: 'p2',
          activityType: 'application',
          targetCount: 20,
          targetable: true,
          effectiveFrom: '2026-11-01',
          effectiveUntil: null,
          seats: ['r1'],
          allocations: [],
          contributions: [{ repId: 'r1', completedCount: 1 }],
          completed: 1,
          remaining: 19,
          shared: false,
          allocated: false,
        },
      ],
      reps: [
        {
          repId: 'r1',
          repName: 'Ahmad',
          assigned: 20,
          completed: 1,
          remaining: 19,
          sharedTarget: 0,
          lanes: [{ identityId: 'id-2', activityType: 'application', targetCount: 20, completed: 1, allocation: null }],
        },
      ],
    })
    const result = buildAdminTeamCommand({
      data: data({ accountability: solo }),
      capacityByRep: { r1: 60 },
      effortFor: (lane) => ({ application: 20 })[lane.activityType] ?? 0,
    })
    const row = result.rows.find((entry) => entry.repId === 'r1')!
    expect(row.plannedMinutes).toBe(400)
    expect(row.capacityStatus).toBe('overloaded')
    expect(row.overloadMinutes).toBe(340)
    expect(row.warnings.join(' ')).toContain('Overloaded')
  })

  it('never invents capacity when available minutes are not configured', () => {
    const result = buildAdminTeamCommand({
      data: data({ accountability: accountability({}) }),
      capacityByRep: {},
      effortFor: (lane) => ({ connection_request: 1 })[lane.activityType] ?? 0,
    })
    const row = result.rows.find((entry) => entry.repId === 'r1')!
    expect(row.capacityStatus).toBe('not_configured')
    expect(row.utilizationPct).toBeNull()
    expect(result.summary.capacity.not_configured).toBe(1)
  })

  it('keeps organization unallocated requirement out of the rep totals', () => {
    const result = buildAdminTeamCommand({
      data: data({ accountability: accountability({ unallocated: 7, tracked: 17 }) }),
      capacityByRep: {},
      effortFor: () => 0,
    })
    expect(result.summary.unallocated).toBe(7)
    const row = result.rows.find((entry) => entry.repId === 'r1')!
    expect(row.assigned).toBe(10)
    expect(row.remaining).toBe(6)
  })

  it('surfaces coverage blockers and pending approvals on the owning rep', () => {
    const plan = coverage({
      counts: { COVERED: 0, BACKUP_ACTIVE: 0, AT_RISK: 0, UNCOVERED: 1 },
      profiles: [
        {
          profileId: 'p1',
          name: 'Aneeb',
          status: 'UNCOVERED',
          primaryRepId: 'r1',
          primaryRepName: 'Ahmad',
          primaryAvailability: 'ON_LEAVE',
          primarySource: 'coverage',
          activeCoveringRepId: null,
          activeCoveringRepName: null,
          coverageExpiring: false,
          ineligibleReason: 'Primary on leave',
        },
      ],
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
      ],
    })
    const result = buildAdminTeamCommand({
      data: data({
        coverage: plan,
        matrix: [
          matrixRow({
            assignments: [
              {
                profileId: 'p1',
                profileName: 'Aneeb',
                channels: ['linkedin'],
                role: 'PRIMARY',
                shared: false,
                target: 10,
                completed: 4,
                remaining: 6,
                contribution: 4,
                allocation: null,
                status: 'on_track',
              },
            ],
          }),
        ],
      }),
      capacityByRep: {},
      effortFor: () => 0,
    })
    const row = result.rows.find((entry) => entry.repId === 'r1')!
    expect(row.blockers).toContain('Aneeb uncovered')
    expect(row.pendingApprovals.length).toBe(1)
  })
})

describe('Admin Team Command contracts', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

  it('the page is admin-gated and redirects into the V7 dashboard', () => {
    const page = read('src/app/(app)/admin/command-center/page.tsx')
    expect(page).toContain('requireAdminOpsContext')
    expect(page).toContain("redirect('/dashboard')")
  })

  it('the drawer reads the aggregate endpoint, never a second ledger', () => {
    const drawer = read('src/components/admin/rep-command-drawer.tsx')
    expect(drawer).toContain('/api/admin/team-command/')
    expect(drawer).not.toContain('daily_accountability')
  })

  it('bulk task reassignment previews before it writes and reports per item', () => {
    const route = read('src/app/api/admin/tasks/bulk-reassign/route.ts')
    expect(route).toContain('dryRun')
    expect(route).toContain('results')
    expect(route).toContain('reassignAssignedTask')
  })

  it('the surface is reachable from navigation', () => {
    const nav = read('src/lib/navigation/relay-shell-nav.ts')
    // V15: the operating dashboard is the Today domain, not an Admin alias.
    expect(nav).toMatch(/label: 'Today'[\s\S]*href: '\/dashboard'/)
  })
})

describe('Lead ownership reassignment contracts', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

  it('moves only ownership: compare-and-set, follow-ups, LEAD_REASSIGNED', () => {
    const source = read('src/lib/leads/ownership.ts')
    expect(source).toContain('owner_rep_id: toRepId')
    expect(source).toContain('.eq(\'owner_rep_id\', fromRepId)')
    expect(source).toContain('reassignAssignedTask')
    expect(source).toContain('LEAD_REASSIGNED')
    // It must not reset status or overwrite referral attribution.
    expect(source).not.toContain('status:')
    expect(source).not.toContain('referred_to_rep_id')
  })

  it('the ledger accepts LEAD_REASSIGNED and the code union matches', () => {
    const migration = read('supabase/migrations/20261130000000_lead_reassigned_event.sql')
    expect(migration).toContain('LEAD_REASSIGNED')
    const ledger = read('src/lib/action-ledger.ts')
    expect(ledger).toContain('LEAD_REASSIGNED')
  })

  it('bulk and single owner routes are manager-gated', () => {
    const bulk = read('src/app/api/leads/bulk-reassign/route.ts')
    expect(bulk).toContain('isManager')
    expect(bulk).toContain('dryRun')
    const single = read('src/app/api/leads/[id]/owner/route.ts')
    expect(single).toContain('isManager')
  })

  it('capacity is one shared service across Work Setup, Command Center and People', () => {
    expect(read('src/lib/operations/work-setup.ts')).toContain('projectRepCapacity')
    expect(read('src/lib/admin/team-command.ts')).toContain('projectRepCapacity')
    expect(read('src/lib/operations/people.ts')).toContain('loadRepCapacity')
  })
})

describe('Assignment audit RLS contracts', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

  it('audit rows carry actor_id, which aal_insert requires', () => {
    expect(read('src/lib/profiles/assignment.ts')).toContain('actor_id: input.actorRepId')
    expect(read('src/lib/handoff/service.ts')).toContain('actor_id: input.actorRepId')
  })

  it('the history page is admin-gated and redirects into the V7 matrix', () => {
    const page = read('src/app/(app)/admin/activity/page.tsx')
    expect(page).toContain('requireAdminOpsContext')
    expect(page).toContain("redirect('/dashboard?focus=matrix')")
  })
})
