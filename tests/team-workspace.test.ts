import { describe, expect, it } from 'vitest'
import {
  buildTeamOverview,
  canPerformTeamAction,
  parsePersonDraft,
  parseTaskDraft,
  reduceTaskSelection,
  EMPTY_TASK_PATCH,
  type TeamActor,
} from '@/lib/team/command-center'
import type { CommandSummary, CommandMatrixRow, TeamOverview } from '@/lib/team/command-center'
import type { CoveragePlan } from '@/lib/coverage/engine'

const actor = (overrides: Partial<TeamActor> = {}): TeamActor => ({
  isOwner: false,
  isAdmin: false,
  isManager: false,
  capabilities: new Set<string>(),
  ...overrides,
})

function coverage(overrides: Partial<CoveragePlan> = {}): CoveragePlan {
  return {
    businessDate: '2026-12-11',
    isWorkingDay: true,
    coveragePolicy: 'APPROVAL_REQUIRED',
    totalProfiles: 9,
    counts: { COVERED: 5, BACKUP_ACTIVE: 1, AT_RISK: 2, UNCOVERED: 1 },
    profiles: [],
    requiresApproval: [],
    unchanged: 0,
    ...overrides,
  }
}

function summary(overrides: Partial<CommandSummary> = {}): CommandSummary {
  return {
    people: 4,
    working: 3,
    behind: 1,
    onLeave: 0,
    repliesWaiting: 2,
    overdueTasks: 3,
    unassignedProfiles: 1,
    unacknowledged: 0,
    target: 40,
    completed: 25,
    remaining: 15,
    coverage: { COVERED: 5, BACKUP_ACTIVE: 1, AT_RISK: 2, UNCOVERED: 1 },
    ...overrides,
  }
}

describe('canPerformTeamAction', () => {
  it('admits an admin to people, profile, target and task actions', () => {
    const admin = actor({ isAdmin: true })
    expect(canPerformTeamAction(admin, 'person.invite')).toBe(true)
    expect(canPerformTeamAction(admin, 'person.role', 'ADMIN')).toBe(true)
    expect(canPerformTeamAction(admin, 'profile.create')).toBe(true)
    expect(canPerformTeamAction(admin, 'target.edit')).toBe(true)
    expect(canPerformTeamAction(admin, 'task.create')).toBe(true)
  })

  it('lets a manager run work but not change people or owners', () => {
    const manager = actor({ isManager: true })
    expect(canPerformTeamAction(manager, 'task.edit')).toBe(true)
    expect(canPerformTeamAction(manager, 'task.bulk')).toBe(true)
    expect(canPerformTeamAction(manager, 'person.invite')).toBe(false)
    expect(canPerformTeamAction(manager, 'person.role', 'ADMIN')).toBe(false)
  })

  it('only an owner may grant another owner', () => {
    expect(canPerformTeamAction(actor({ isAdmin: true }), 'person.role', 'OWNER')).toBe(false)
    expect(canPerformTeamAction(actor({ isOwner: true }), 'person.role', 'OWNER')).toBe(true)
  })

  it('honours the revenue-identity and target capabilities for managers', () => {
    const profileManager = actor({ isManager: true, capabilities: new Set(['MANAGE_REVENUE_IDENTITIES']) })
    const targetManager = actor({ isManager: true, capabilities: new Set(['MANAGE_TEAM_TARGETS']) })
    expect(canPerformTeamAction(profileManager, 'profile.assign')).toBe(true)
    expect(canPerformTeamAction(profileManager, 'target.edit')).toBe(false)
    expect(canPerformTeamAction(targetManager, 'target.edit')).toBe(true)
  })
})

describe('parsePersonDraft', () => {
  it('normalises a valid invite and defaults to active', () => {
    const result = parsePersonDraft({ name: ' Jane Doe ', email: 'Jane@Example.com ', role: 'manager' })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value).toEqual({ name: 'Jane Doe', email: 'jane@example.com', role: 'MANAGER', active: true })
    }
  })

  it('rejects a bad email, a missing name and an unknown role', () => {
    expect(parsePersonDraft({ name: 'Jane', email: 'nope', role: 'MEMBER' }).ok).toBe(false)
    expect(parsePersonDraft({ name: '  ', email: 'jane@example.com', role: 'MEMBER' }).ok).toBe(false)
    expect(parsePersonDraft({ name: 'Jane', email: 'jane@example.com', role: 'SUPERUSER' }).ok).toBe(false)
  })

  it('keeps an explicit inactive state', () => {
    const result = parsePersonDraft({ name: 'Jane', email: 'jane@example.com', role: 'MEMBER', active: false })
    expect(result.ok && result.value.active).toBe(false)
  })
})

describe('parseTaskDraft', () => {
  it('accepts multiple assignees and deduplicates them', () => {
    const result = parseTaskDraft({
      title: 'Follow up',
      kind: 'FOLLOW_UP',
      priority: 'HIGH',
      assigneeRepIds: ['r1', 'r2', 'r1'],
      dueAt: '2026-12-12T17:00:00.000Z',
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.assigneeRepIds).toEqual(['r1', 'r2'])
      expect(result.value.kind).toBe('FOLLOW_UP')
    }
  })

  it('rejects an empty title, unknown kind/priority and an unparseable due date', () => {
    expect(parseTaskDraft({ title: ' ', kind: 'REVIEW', assigneeRepIds: ['r1'] }).ok).toBe(false)
    expect(parseTaskDraft({ title: 'x', kind: 'NOPE', assigneeRepIds: ['r1'] }).ok).toBe(false)
    expect(parseTaskDraft({ title: 'x', kind: 'REVIEW', priority: 'URGENT', assigneeRepIds: ['r1'] }).ok).toBe(false)
    expect(parseTaskDraft({ title: 'x', kind: 'REVIEW', assigneeRepIds: [] }).ok).toBe(false)
    expect(parseTaskDraft({ title: 'x', kind: 'REVIEW', assigneeRepIds: ['r1'], dueAt: 'tomorrow' }).ok).toBe(false)
  })
})

describe('reduceTaskSelection', () => {
  it('toggles, sets, patches and clears without losing the patch on toggle', () => {
    const start = { ids: [] as string[], patch: { ...EMPTY_TASK_PATCH } }
    const toggled = reduceTaskSelection(start, { type: 'toggle', id: 't1' })
    expect(toggled.ids).toEqual(['t1'])
    const patched = reduceTaskSelection(toggled, { type: 'patch', patch: { priority: 'HIGH' } })
    expect(patched.patch.priority).toBe('HIGH')
    const toggledAgain = reduceTaskSelection(patched, { type: 'toggle', id: 't1' })
    expect(toggledAgain.ids).toEqual([])
    expect(toggledAgain.patch.priority).toBe('HIGH')
    const cleared = reduceTaskSelection(patched, { type: 'clear' })
    expect(cleared).toEqual({ ids: [], patch: EMPTY_TASK_PATCH })
  })

  it('deduplicates a bulk set', () => {
    const next = reduceTaskSelection({ ids: [], patch: { ...EMPTY_TASK_PATCH } }, { type: 'set', ids: ['a', 'a', 'b'] })
    expect(next.ids).toEqual(['a', 'b'])
  })
})

describe('buildTeamOverview', () => {
  it('derives the 30-second picture from canonical counts only', () => {
    const overview: TeamOverview = buildTeamOverview({
      summary: summary(),
      coverage: coverage(),
      matrix: [{}, {}] as CommandMatrixRow[],
      tasks: [
        { status: 'WAITING', overdue: false },
        { status: 'OPEN', overdue: true },
        { status: 'OPEN', overdue: false },
      ],
      followUpsOverdue: 3,
      opportunities: 4,
    })
    expect(overview.coverageCovered).toBe(6)
    expect(overview.coverageTotal).toBe(9)
    expect(overview.coverageAtRisk).toBe(3)
    expect(overview.operators).toBe(2)
    expect(overview.target).toBe(40)
    expect(overview.completed).toBe(25)
    expect(overview.remaining).toBe(15)
    expect(overview.blocked).toBe(1)
    expect(overview.commitments).toBe(4)
    expect(overview.opportunities).toBe(4)
  })
})
