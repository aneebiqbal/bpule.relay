import { describe, expect, it } from 'vitest'
import {
  MANAGER_OVERVIEW_FILTER_DEFAULT,
  deriveManagerOverview,
  filterManagerOverview,
  filterManagerTasks,
  type ManagerOverviewFilter,
} from '@/lib/team/manager-overview'
import type { ManagerHomeTeamData } from '@/lib/team/manager-home-summary'
import type { TeamDaySummary } from '@/lib/rep-day/team'
import type { CoveragePlan, CoverageProfileResult } from '@/lib/coverage/engine'
import type { UnifiedTask } from '@/lib/tasks/types'

function teamDay(overrides: Partial<TeamDaySummary> = {}): TeamDaySummary {
  return {
    businessDate: '2026-12-11',
    timezone: 'UTC',
    dailyResetTime: '00:00',
    isWorkingDay: true,
    workdayProgress: 0.5,
    minutesRemaining: 240,
    workdayStart: '09:00',
    workdayEnd: '18:00',
    counts: {
      NOT_STARTED: 0,
      ACTIVE: 2,
      AT_RISK: 0,
      CRITICAL: 0,
      READY_TO_CLOSE: 1,
      CLOSED: 0,
      MISSED: 0,
    },
    totals: {
      reps: 3,
      requiredRemaining: 4,
      commitmentProgress: 0.6,
      repliesWaiting: 1,
      actionsToday: 9,
      pipelineCreated: 1,
    },
    reps: [],
    ...overrides,
  }
}

function managerData(overrides: Partial<ManagerHomeTeamData> = {}): ManagerHomeTeamData {
  return {
    teamName: 'BD Team',
    memberCount: 2,
    needsAttentionCount: 1,
    metrics: {
      repliesWaiting: 1,
      followUpsOverdue: 3,
      highPriority: 4,
      completedToday: 7,
      meetings: 1,
      wins: 0,
    },
    attention: [],
    rows: [
      {
        repId: 'r1',
        repName: 'Mehak',
        activeProfile: 'Mehak Seedat',
        channel: 'linkedin',
        completedToday: 5,
        repliesWaiting: 1,
        followUpsOverdue: 2,
        highPriority: 3,
        overdueTasks: 2,
        meetings: 1,
        wins: 0,
        targetPct: 80,
        totalTarget: 10,
        status: 'Attention',
      },
      {
        repId: 'r2',
        repName: 'Aneeb',
        activeProfile: null,
        channel: 'whatsapp',
        completedToday: 2,
        repliesWaiting: 0,
        followUpsOverdue: 1,
        highPriority: 1,
        overdueTasks: 0,
        meetings: 0,
        wins: 0,
        targetPct: 0,
        totalTarget: 0,
        status: 'On track',
      },
    ],
    activity: [],
    scopeNote: 'managed_team',
    ...overrides,
  }
}

function profile(overrides: Partial<CoverageProfileResult> & Pick<CoverageProfileResult, 'profileId' | 'name'>): CoverageProfileResult {
  return {
    personId: overrides.profileId,
    channels: ['linkedin'],
    identityIds: [],
    primaryRepId: null,
    primaryRepName: null,
    operatorRepIds: [],
    primaryAvailability: 'AVAILABLE',
    primaryIsAvailable: true,
    backups: [],
    activeCoveringRepId: null,
    activeCoveringRepName: null,
    activeCoverageUntil: null,
    activeOperators: [],
    activeCoverageMode: null,
    status: 'COVERED',
    recommendation: 'NONE',
    recommendedRepId: null,
    recommendedRepName: null,
    recommendationReasons: [],
    recommendedReady: false,
    ineligibleReason: null,
    coverageExpiring: false,
    primaryReady: true,
    currentOperators: [],
    nextOperator: null,
    coverageGaps: [],
    work: { replies: 0, followUps: 0, tasks: 0 },
    ...overrides,
  }
}

function backup(repId: string, name: string): CoverageProfileResult['backups'][number] {
  return {
    repId,
    name,
    priority: 1,
    availability: 'AVAILABLE',
    eligible: true,
    reasons: [],
    missingChannels: [],
    assignedProfileCount: 0,
    activeCoverageCount: 0,
    openCount: 0,
    ready: true,
  }
}

function coveragePlan(profiles: CoverageProfileResult[]): CoveragePlan {
  return {
    businessDate: '2026-12-11',
    isWorkingDay: true,
    coveragePolicy: 'APPROVAL_REQUIRED',
    totalProfiles: profiles.length,
    counts: {
      COVERED: profiles.filter((p) => p.status === 'COVERED').length,
      BACKUP_ACTIVE: profiles.filter((p) => p.status === 'BACKUP_ACTIVE').length,
      AT_RISK: profiles.filter((p) => p.status === 'AT_RISK').length,
      UNCOVERED: profiles.filter((p) => p.status === 'UNCOVERED').length,
    },
    profiles,
    requiresApproval: [],
    unchanged: profiles.length,
  }
}

const ALLOWED = new Set(['r1', 'r2'])

describe('V15 manager overview derivation', () => {
  const plan = coveragePlan([
    profile({
      profileId: 'p1',
      name: 'Mehak Seedat',
      primaryRepId: 'r1',
      primaryRepName: 'Mehak',
      backups: [backup('r2', 'Aneeb')],
    }),
    profile({
      profileId: 'p2',
      name: 'Ghost Profile',
      primaryRepId: 'outsider',
      primaryRepName: 'Outsider',
      status: 'UNCOVERED',
      coverageGaps: [{ start: '2026-12-11T09:00:00Z', end: '2026-12-11T18:00:00Z', minutes: 540 }],
    }),
  ])

  const overview = deriveManagerOverview({
    data: managerData(),
    teamDay: teamDay(),
    coverage: plan,
    allowedRepIds: ALLOWED,
    waitingByRep: new Map([['r1', 2]]),
    unassigned: 5,
  })

  it('derives the 30-second counts from canonical reads', () => {
    expect(overview.businessDate).toBe('2026-12-11')
    expect(overview.headcount).toBe(2)
    expect(overview.workingNow).toBe(3)
    expect(overview.targetTotal).toBe(10)
    expect(overview.targetCompleted).toBe(7)
    expect(overview.targetRemaining).toBe(3)
    expect(overview.targetPct).toBe(70)
    expect(overview.commitments).toBe(3)
    expect(overview.opportunities).toBe(4)
    expect(overview.waitingTasks).toBe(2)
    expect(overview.overdueTasks).toBe(2)
    expect(overview.unassigned).toBe(5)
    expect(overview.meetings).toBe(1)
  })

  it('counts coverage over the full plan, not the seated-team subset', () => {
    // Regression: an uncovered profile with no seated operator was dropped
    // from the denominator, so Today reported 7/7 while Team reported 7/8.
    expect(overview.profileCount).toBe(2)
    expect(overview.missingCoverage).toBe(1)
    expect(overview.uncovered).toBe(1)
    expect(overview.covered).toBe(1)
  })

  it('still scopes the per-rep profile list to the managed team', () => {
    expect(overview.profiles.map((p) => p.name)).toEqual(['Mehak Seedat'])
  })

  it('carries the daily channel target lanes from team live', () => {
    const withGoals = deriveManagerOverview({
      data: managerData(),
      teamDay: teamDay(),
      coverage: plan,
      allowedRepIds: ALLOWED,
      teamLive: {
        people: [
          {
            repId: 'r1',
            identities: [{ id: 'i1', channel: 'linkedin' }],
            goals: [
              { identityId: 'i1', label: 'DMs', target: 10, completed: 4, remaining: 6 },
              { identityId: 'i1', label: 'follow-ups', target: 5, completed: 1, remaining: 4 },
            ],
          },
        ],
      },
    })
    expect(withGoals.rows.find((row) => row.repId === 'r1')?.channelTargets).toEqual([
      { channel: 'linkedin', activity: 'DMs', target: 10, completed: 4, remaining: 6 },
      { channel: 'linkedin', activity: 'follow-ups', target: 5, completed: 1, remaining: 4 },
    ])
  })

  it('maps primary and backup coverage per rep', () => {
    const mehak = overview.rows.find((row) => row.repId === 'r1')!
    const aneeb = overview.rows.find((row) => row.repId === 'r2')!
    expect(mehak.primaryProfile).toBe('Mehak Seedat')
    expect(mehak.backupProfiles).toEqual([])
    expect(aneeb.primaryProfile).toBeNull()
    expect(aneeb.backupProfiles).toEqual(['Mehak Seedat'])
  })

  it('surfaces a coverage gap for a managed backup', () => {
    const withGap = deriveManagerOverview({
      data: managerData(),
      teamDay: teamDay(),
      coverage: coveragePlan([
        profile({
          profileId: 'p1',
          name: 'Mehak Seedat',
          primaryRepId: 'r1',
          primaryRepName: 'Mehak',
          backups: [backup('r2', 'Aneeb')],
        }),
      ].map((p) => ({ ...p, status: 'AT_RISK' as const }))),
      allowedRepIds: ALLOWED,
    })
    expect(withGap.missingCoverage).toBe(1)
    expect(withGap.rows.find((row) => row.repId === 'r2')?.coverageGapProfiles).toEqual(['Mehak Seedat'])
  })

  it('keeps raw outreach out of the brief — outcomes and gaps decide status', () => {
    // No outreach volume field exists on the overview; status comes from the
    // canonical attention policy, not from sends.
    expect(overview.rows.find((row) => row.repId === 'r1')?.status).toBe('Attention')
    expect(Object.keys(overview)).not.toContain('outreachSent')
  })
})

describe('V15 manager overview filters', () => {
  const plan = coveragePlan([
    profile({
      profileId: 'p1',
      name: 'Mehak Seedat',
      channels: ['linkedin'],
      primaryRepId: 'r1',
      primaryRepName: 'Mehak',
      backups: [backup('r2', 'Aneeb')],
    }),
    profile({
      profileId: 'p2',
      name: 'Aneeb WhatsApp',
      channels: ['whatsapp'],
      primaryRepId: 'r2',
      primaryRepName: 'Aneeb',
    }),
  ])
  const overview = deriveManagerOverview({
    data: managerData(),
    teamDay: teamDay(),
    coverage: plan,
    allowedRepIds: ALLOWED,
    waitingByRep: new Map([['r1', 2]]),
  })

  function filter(partial: Partial<ManagerOverviewFilter>) {
    return filterManagerOverview(overview, { ...MANAGER_OVERVIEW_FILTER_DEFAULT, ...partial })
  }

  it('filters by employee, status, channel and profile', () => {
    expect(filter({ repId: 'r1' }).rows.map((row) => row.repId)).toEqual(['r1'])
    expect(filter({ status: 'Attention' }).rows.map((row) => row.repId)).toEqual(['r1'])
    expect(filter({ channel: 'whatsapp' }).rows.map((row) => row.repId)).toEqual(['r2'])
    expect(filter({ profileId: 'p1' }).rows.map((row) => row.repId).sort()).toEqual(['r1', 'r2'])
  })

  it('filters the roster by focus', () => {
    expect(filter({ focus: 'overdue' }).rows.map((row) => row.repId)).toEqual(['r1'])
    expect(filter({ focus: 'blocked' }).rows.map((row) => row.repId)).toEqual(['r1'])
    expect(filter({ focus: 'commitments' }).rows.map((row) => row.repId).sort()).toEqual(['r1', 'r2'])
    expect(filter({ focus: 'opportunities' }).rows.map((row) => row.repId).sort()).toEqual(['r1', 'r2'])
    expect(filter({ focus: 'unassigned' }).rows.map((row) => row.repId)).toEqual(['r2'])
  })

  it('filters profiles by rep and channel', () => {
    expect(filter({ repId: 'r2' }).profiles.map((p) => p.profileId).sort()).toEqual(['p1', 'p2'])
    expect(filter({ channel: 'whatsapp' }).profiles.map((p) => p.profileId)).toEqual(['p2'])
  })
})

describe('V15 manager task filters', () => {
  const now = new Date('2026-12-11T12:00:00Z').getTime()
  const base: UnifiedTask = {
    id: 'assigned:t1',
    source: 'ASSIGNED',
    kind: 'FOLLOW_UP',
    title: 'Follow up',
    reason: 'Assigned',
    organizationId: 'org',
    assigneeRepId: 'r1',
    priority: 'NORMAL',
    status: 'OPEN',
    createdAt: '2026-12-10T09:00:00Z',
    action: { label: 'View', href: '/tasks' },
  }

  const tasks: UnifiedTask[] = [
    base,
    { ...base, id: 'assigned:t2', status: 'WAITING', waitingOn: 'CLIENT' },
    { ...base, id: 'assigned:t3', dueAt: '2026-12-10T09:00:00Z', priority: 'CRITICAL' },
    { ...base, id: 'assigned:t4', assigneeRepId: 'outsider', profileId: 'p1', channel: 'linkedin' },
  ]

  it('maps focus to the canonical task tab', () => {
    expect(filterManagerTasks(tasks, { ...MANAGER_OVERVIEW_FILTER_DEFAULT, focus: 'overdue' }, { now }).map((t) => t.id)).toEqual(['assigned:t3'])
    expect(filterManagerTasks(tasks, { ...MANAGER_OVERVIEW_FILTER_DEFAULT, focus: 'blocked' }, { now }).map((t) => t.id)).toEqual(['assigned:t2'])
    expect(filterManagerTasks(tasks, { ...MANAGER_OVERVIEW_FILTER_DEFAULT, focus: 'commitments' }, { now }).map((t) => t.id)).toEqual(['assigned:t1', 'assigned:t2', 'assigned:t3', 'assigned:t4'])
    expect(filterManagerTasks(tasks, { ...MANAGER_OVERVIEW_FILTER_DEFAULT, focus: 'opportunities' }, { now }).map((t) => t.id)).toEqual(['assigned:t3'])
  })

  it('filters unassigned work by assignee scope and coverage gaps by profile', () => {
    const assigneeIds = new Set(['r1'])
    expect(
      filterManagerTasks(tasks, { ...MANAGER_OVERVIEW_FILTER_DEFAULT, focus: 'unassigned' }, { now, assigneeIds }).map((t) => t.id),
    ).toEqual(['assigned:t4'])
    expect(
      filterManagerTasks(tasks, { ...MANAGER_OVERVIEW_FILTER_DEFAULT, focus: 'coverage' }, { now, gapProfileIds: new Set(['p1']) }).map((t) => t.id),
    ).toEqual(['assigned:t4'])
  })

  it('filters by rep, profile and channel', () => {
    expect(filterManagerTasks(tasks, { ...MANAGER_OVERVIEW_FILTER_DEFAULT, repId: 'r1' }, { now })).toHaveLength(3)
    expect(filterManagerTasks(tasks, { ...MANAGER_OVERVIEW_FILTER_DEFAULT, profileId: 'p1' }, { now }).map((t) => t.id)).toEqual(['assigned:t4'])
    expect(filterManagerTasks(tasks, { ...MANAGER_OVERVIEW_FILTER_DEFAULT, channel: 'linkedin' }, { now }).map((t) => t.id)).toEqual(['assigned:t4'])
  })
})
