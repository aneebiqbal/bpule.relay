/**
 * V14.1 — Today priority contract.
 *
 * Today must surface the highest-value commercial actions first. V14.2 made the
 * order explicit and evidence-backed:
 *   direct meeting coordination → outstanding commitments → genuine commercial
 *   interest → unanswered actionable questions → active qualified opportunities
 *   → relevant Upwork opportunities → appropriate follow-ups → research /
 *   prospecting → coaching.
 *
 * Urgency still outranks the commercial order (a live client reply is never
 * buried), and every row must carry a concrete reason. This exercises the real
 * `projectDailyActions` projection, not a copy of its rules.
 */
import { describe, expect, it } from 'vitest'
import { projectDailyActions } from '@/lib/daily-actions/project'
import { assignedKindToUnified } from '@/lib/tasks/task-priority-policy'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import type { UnifiedTask } from '@/lib/tasks/types'

const NOW = Date.parse('2026-12-11T09:00:00.000Z')
const FUTURE = '2026-12-12T09:00:00.000Z'

function task(overrides: Partial<UnifiedTask> & Pick<UnifiedTask, 'id' | 'kind' | 'title'>): UnifiedTask {
  return {
    source: 'DERIVED',
    reason: 'Canonical why this matters',
    organizationId: 'org-1',
    assigneeRepId: 'rep-1',
    priority: 'NORMAL',
    status: 'OPEN',
    createdAt: '2026-12-10T09:00:00.000Z',
    action: { label: 'Open', href: `/leads/${overrides.id}` },
    ...overrides,
  }
}

function workspace(tasks: UnifiedTask[]): RepWorkspaceData {
  return {
    rep: { id: 'rep-1', name: 'Rep' },
    isWorkingDay: true,
    hasAssignments: true,
    identities: [],
    targetSummary: {
      totalTarget: 0,
      totalCompleted: 0,
      totalRemaining: 0,
      overallStatus: 'on_track',
      byIdentity: [],
    },
    day: {
      totalRemaining: 0,
      repliesWaiting: 0,
      waitingOnClient: 0,
      followUpsDue: 0,
      outreachRemaining: 0,
      isComplete: false,
    },
    nextAction: null,
    upNext: [],
    allActions: [],
    notifications: [],
    unifiedTasks: tasks,
  } as unknown as RepWorkspaceData
}

function order(tasks: UnifiedTask[]): string[] {
  return projectDailyActions({ data: workspace(tasks), now: NOW, limit: 20 }).map((a) => a.id)
}

describe('TODAY_PRIORITY_ORDER', () => {
  it('puts a live client reply above every commercial category', () => {
    const ranked = order([
      task({ id: 'coach', kind: 'REVIEW', title: 'Coach the rep' }),
      task({ id: 'apply', kind: 'ADMIN', title: 'Apply to Upwork job' }),
      task({ id: 'follow', kind: 'FOLLOW_UP', title: 'Follow up', dueAt: FUTURE }),
      task({ id: 'opp', kind: 'RESEARCH', title: 'Qualified opportunity' }),
      task({ id: 'commit', kind: 'CUSTOM', title: 'Outstanding commitment', source: 'ASSIGNED', dueAt: FUTURE, note: 'Send the proposal' }),
      task({ id: 'meeting', kind: 'MEETING', title: 'Coordinate the meeting' }),
      task({ id: 'reply', kind: 'REPLY', title: 'Answer the client', priority: 'HIGH', reason: 'Client asked a direct question' }),
    ])

    expect(ranked[0]).toBe('task:reply')
  })

  it('orders the commercial categories within one urgency class', () => {
    const ranked = order([
      task({ id: 'coach', kind: 'REVIEW', title: 'Coach the rep' }),
      task({ id: 'apply', kind: 'ADMIN', title: 'Apply to Upwork job' }),
      task({ id: 'follow', kind: 'FOLLOW_UP', title: 'Follow up', dueAt: FUTURE }),
      task({ id: 'opp', kind: 'RESEARCH', title: 'Qualified opportunity' }),
      task({ id: 'commit', kind: 'CUSTOM', title: 'Outstanding commitment', source: 'ASSIGNED', dueAt: FUTURE, note: 'Send the proposal' }),
      task({ id: 'meeting', kind: 'MEETING', title: 'Coordinate the meeting' }),
      task({ id: 'other', kind: 'CONNECT', title: 'Send connection request' }),
    ])

    expect(ranked).toEqual([
      'task:meeting',
      'task:commit',
      'task:opp',
      'task:apply',
      'task:follow',
      'task:other',
      'task:coach',
    ])
  })

  it('keeps an overdue commitment ahead of fresh opportunities and follow-ups', () => {
    const ranked = order([
      task({ id: 'follow', kind: 'FOLLOW_UP', title: 'Follow up', dueAt: '2026-12-10T09:00:00.000Z' }),
      task({ id: 'opp', kind: 'RESEARCH', title: 'Qualified opportunity' }),
      task({ id: 'commit', kind: 'CUSTOM', title: 'Overdue commitment', source: 'ASSIGNED', dueAt: '2026-12-10T09:00:00.000Z', note: 'Client is waiting' }),
    ])

    expect(ranked[0]).toBe('task:commit')
  })

  it('ranks a drafted Upwork proposal with Upwork applications, ahead of coaching', () => {
    const ranked = order([
      task({ id: 'coach', kind: 'REVIEW', title: 'Coach the rep' }),
      task({ id: 'proposal', kind: 'PROPOSAL', title: 'Review proposal draft' }),
    ])

    expect(ranked).toEqual(['task:proposal', 'task:coach'])
  })
})

describe('TODAY_MEETING_COORDINATION_IS_REACHABLE', () => {
  it('maps an assigned call to the MEETING kind so it can rank first', () => {
    expect(assignedKindToUnified('CALL')).toBe('MEETING')
  })
})

describe('TODAY_EVERY_ACTION_EXPLAINS_WHY', () => {
  it('never emits an empty or generic reason', () => {
    const actions = projectDailyActions({
      data: workspace([
        task({ id: 'commit', kind: 'CUSTOM', title: 'Outstanding commitment', source: 'ASSIGNED', dueAt: FUTURE, note: 'Send the signed proposal' }),
        task({ id: 'follow', kind: 'FOLLOW_UP', title: 'Follow up', dueAt: FUTURE, reason: '3 business days since your last send' }),
        task({ id: 'reply', kind: 'REPLY', title: 'Answer', priority: 'HIGH', reason: 'Client asked a direct question' }),
      ]),
      now: NOW,
      limit: 20,
    })

    for (const action of actions) {
      expect(action.reason.trim().length).toBeGreaterThan(0)
    }
    const commit = actions.find((a) => a.id === 'task:commit')
    expect(commit?.reason).toContain('Send the signed proposal')
  })
})
