/**
 * V14.2 — Today is the commercial command center.
 *
 * The contract under test:
 *   1 direct meeting coordination
 *   2 outstanding commitments
 *   3 genuine commercial interest
 *   4 unanswered actionable questions
 *   5 active qualified opportunities
 *   6 relevant Upwork opportunities
 *   7 appropriate follow-ups
 *   8 research / prospecting
 *   9 coaching
 *
 * Urgency still outranks the commercial order. Every projected task must also
 * show why it matters, what to do, the evidence, the preparation and the next
 * commercial milestone. Raw outreach volume is never a stage.
 */
import { describe, expect, it } from 'vitest'
import { compareDailyActions, COMMERCIAL_STAGES, URGENCY_RANK, type DailyAction } from '@/lib/daily-actions/types'
import { projectDailyActions } from '@/lib/daily-actions/project'
import { commercialIntentFromAction, commercialStageForTask } from '@/lib/tasks/task-priority-policy'
import { toUnifiedTaskFromAction } from '@/lib/tasks/map-unified-task'
import { preparationMinutesFromEvents } from '@/lib/tasks/preparation-time'
import type { RelayTodayAction } from '@/lib/tasks/relay-today-action'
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

function action(overrides: Partial<DailyAction> = {}): DailyAction {
  return {
    id: 'a',
    type: 'TASK',
    urgency: 'P3',
    urgencyRank: URGENCY_RANK.P3,
    stage: 9,
    source: 'Tasks',
    profile: 'Profile · LinkedIn',
    channel: 'LinkedIn',
    subject: 'Subject',
    reason: 'Why it matters',
    nextAction: 'Do the thing',
    evidence: 'The evidence',
    preparation: 'What to prepare',
    nextMilestone: 'The next milestone',
    age: 'Open',
    dueAt: null,
    destination: '/tasks',
    blocking: false,
    owner: 'You',
    ...overrides,
  }
}

describe('TODAY_COMMAND_CENTER_STAGE_ORDER', () => {
  it('declares the nine commercial stages in priority order', () => {
    expect([...COMMERCIAL_STAGES]).toEqual([
      'Direct meeting coordination',
      'Outstanding commitments',
      'Genuine commercial interest',
      'Unanswered actionable questions',
      'Active qualified opportunities',
      'Relevant Upwork opportunities',
      'Appropriate follow-ups',
      'Research / prospecting',
      'Coaching',
    ])
  })

  it('sorts one action per stage 1..9 when urgency is equal', () => {
    const stages = [9, 8, 7, 6, 5, 4, 3, 2, 1]
    const actions = stages.map((stage) => action({ id: `s${stage}`, stage, dueAt: FUTURE }))
    expect(actions.sort(compareDailyActions).map((a) => a.stage)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it('maps each task kind and intent to its commercial stage', () => {
    const cases: Array<[Partial<UnifiedTask>, number]> = [
      [{ kind: 'MEETING' }, 1],
      [{ kind: 'CUSTOM', source: 'ASSIGNED' }, 2],
      [{ kind: 'REPLY', commercialIntent: 'interest' }, 3],
      [{ kind: 'REPLY', commercialIntent: 'question' }, 4],
      [{ kind: 'RESEARCH' }, 5],
      [{ kind: 'ADMIN' }, 6],
      [{ kind: 'FOLLOW_UP' }, 7],
      [{ kind: 'CONNECT' }, 8],
      [{ kind: 'REVIEW' }, 9],
    ]
    for (const [partial, stage] of cases) {
      expect(commercialStageForTask({ source: 'DERIVED', ...partial } as UnifiedTask)).toBe(stage)
    }
  })

  it('ranks genuine interest above an actionable question', () => {
    expect(commercialIntentFromAction(relayAction({
      kind: 'reply_needed',
      whatHappened: 'Asked what budget is required',
    }))).toBe('question')
    expect(commercialIntentFromAction(relayAction({
      kind: 'reply_needed',
      whatHappened: 'Positive commercial reply',
    }))).toBe('interest')
  })

  it('orders the full command center end to end', () => {
    const ranked = order([
      task({ id: 'coach', kind: 'REVIEW', title: 'Coaching' }),
      task({ id: 'prospect', kind: 'CONNECT', title: 'Prospecting' }),
      task({ id: 'follow', kind: 'FOLLOW_UP', title: 'Follow-up', dueAt: FUTURE }),
      task({ id: 'upwork', kind: 'ADMIN', title: 'Upwork application' }),
      task({ id: 'opp', kind: 'RESEARCH', title: 'Qualified opportunity' }),
      task({ id: 'commit', kind: 'CUSTOM', title: 'Outstanding commitment', source: 'ASSIGNED', dueAt: FUTURE, note: 'Send the signed proposal' }),
      task({ id: 'meeting', kind: 'MEETING', title: 'Coordinate the meeting' }),
      task({ id: 'question', kind: 'REPLY', title: 'Answer the question', commercialIntent: 'question', reason: 'Client asked a direct question' }),
      task({ id: 'interest', kind: 'REPLY', title: 'Qualify the interest', commercialIntent: 'interest', reason: 'Client expressed genuine interest' }),
    ])

    // Urgency first (both replies are P1), then the commercial stage order.
    expect(ranked).toEqual([
      'task:interest',
      'task:question',
      'task:meeting',
      'task:commit',
      'task:opp',
      'task:upwork',
      'task:follow',
      'task:prospect',
      'task:coach',
    ])
  })
})

describe('TODAY_EVERY_TASK_SHOWS_THE_COMMERCIAL_WORK', () => {
  it('projects why, what to do, evidence, preparation and the next milestone', () => {
    const actions = projectDailyActions({
      data: workspace([
        task({ id: 'commit', kind: 'CUSTOM', title: 'Outstanding commitment', source: 'ASSIGNED', dueAt: FUTURE, note: 'Send the signed proposal' }),
        task({ id: 'follow', kind: 'FOLLOW_UP', title: 'Follow up', dueAt: FUTURE, reason: '3 business days since your last send' }),
        task({ id: 'reply', kind: 'REPLY', title: 'Answer', commercialIntent: 'question', reason: 'Client asked a direct question' }),
        task({ id: 'meeting', kind: 'MEETING', title: 'Coordinate the meeting' }),
      ]),
      now: NOW,
      limit: 20,
    })

    expect(actions.length).toBeGreaterThan(0)
    for (const row of actions) {
      expect(row.stage).toBeGreaterThanOrEqual(1)
      expect(row.stage).toBeLessThanOrEqual(9)
      expect(row.reason.trim().length).toBeGreaterThan(0)
      expect(row.nextAction?.trim().length).toBeGreaterThan(0)
      expect(row.evidence?.trim().length).toBeGreaterThan(0)
      expect(row.preparation?.trim().length).toBeGreaterThan(0)
      expect(row.nextMilestone?.trim().length).toBeGreaterThan(0)
    }

    const commit = actions.find((a) => a.id === 'task:commit')
    expect(commit?.reason).toContain('Send the signed proposal')
    expect(commit?.evidence).toContain('Send the signed proposal')
    expect(commit?.nextMilestone).toBe('Commitment delivered and acknowledged')
  })

  it('carries the canonical evidence and preparation from a derived action', () => {
    const unified = toUnifiedTaskFromAction(relayAction({
      id: 'lead-1',
      kind: 'reply_needed',
      title: 'Reply to Nadia',
      whatHappened: 'Asked to confirm the start date',
      whyItMatters: 'Verified buyer',
      proof: 'Inbound: “Can we start in January?”',
      prepared: 'Re-read the proposal and the pricing page.',
      humanAction: 'REPLY_NOW',
    }), { organizationId: 'org-1', assigneeRepId: 'rep-1' })

    expect(unified.stage).toBe(4)
    expect(unified.commercialIntent).toBe('question')
    expect(unified.evidence).toContain('Can we start in January?')
    expect(unified.preparation).toContain('Re-read the proposal')
    expect(unified.nextMilestone).toBe('Question answered; next step agreed')
  })

  it('labels a meeting with the coordination milestone', () => {
    const unified = toUnifiedTaskFromAction(relayAction({
      id: 'lead-2',
      kind: 'meeting_coordination',
      title: 'Coordinate the meeting',
      humanAction: 'MEETING_COORDINATION',
    }), { organizationId: 'org-1', assigneeRepId: 'rep-1' })
    expect(unified.stage).toBe(1)
    expect(unified.nextAction).toBe('Coordinate the meeting')
    expect(unified.nextMilestone).toBe('Meeting confirmed on the calendar')
  })
})

describe('TODAY_PREPARATION_TIME_IS_MEASURED_NOT_INVENTED', () => {
  it('measures start → completion from the canonical task events', () => {
    expect(preparationMinutesFromEvents([
      { eventType: 'TASK_STARTED', createdAt: '2026-12-11T09:00:00.000Z' },
      { eventType: 'TASK_COMPLETED', createdAt: '2026-12-11T09:04:30.000Z' },
    ])).toBe(5)
  })

  it('returns null when there is no start/completion pair', () => {
    expect(preparationMinutesFromEvents([
      { eventType: 'TASK_CREATED', createdAt: '2026-12-11T09:00:00.000Z' },
    ])).toBeNull()
    expect(preparationMinutesFromEvents([
      { eventType: 'TASK_COMPLETED', createdAt: '2026-12-11T09:04:30.000Z' },
    ])).toBeNull()
  })

  it('uses the first start and the first completion after it, regardless of order', () => {
    expect(preparationMinutesFromEvents([
      { eventType: 'TASK_COMPLETED', createdAt: '2026-12-11T09:10:00.000Z' },
      { eventType: 'TASK_STARTED', createdAt: '2026-12-11T09:00:00.000Z' },
    ])).toBe(10)
  })

  it('measures elapsed time for a task that is still in progress', () => {
    expect(preparationMinutesFromEvents(
      [{ eventType: 'TASK_STARTED', createdAt: '2026-12-11T09:00:00.000Z' }],
      Date.parse('2026-12-11T09:07:00.000Z'),
    )).toBe(7)
  })
})

describe('TODAY_DOES_NOT_REWARD_RAW_OUTREACH_VOLUME', () => {
  it('stage is derived from the kind of work, never a count', () => {
    const highVolume = task({
      id: 'volume',
      kind: 'CONNECT',
      title: 'High-volume blasting',
      // A volume field must not exist as a ranking input; this extra property
      // is deliberately ignored by the stage mapping.
      ...({ outreachCount: 9999 } as unknown as Partial<UnifiedTask>),
    })
    expect(commercialStageForTask(highVolume)).toBe(8)
    expect(order([highVolume, task({ id: 'meeting', kind: 'MEETING', title: 'Meeting' })])[0]).toBe('task:meeting')
  })

  it('a target shortfall (volume) sorts last inside its urgency class', () => {
    const actions = projectDailyActions({
      data: {
        ...workspace([]),
        profilesToday: [
          {
            profileId: 'p1',
            name: 'Profile',
            title: null,
            channels: ['linkedin'],
            channelNames: ['LinkedIn'],
            identityIds: [],
            targetCount: 30,
            completedCount: 1,
            remaining: 29,
            status: 'at_risk',
            targets: [],
          },
        ],
      } as unknown as RepWorkspaceData,
      now: NOW,
      limit: 20,
    })
    const target = actions.find((a) => a.type === 'TARGET')
    expect(target?.stage).toBe(9)
    expect(target?.nextMilestone).toBe('Daily target met')
  })
})

function relayAction(
  partial: Partial<RelayTodayAction> & Pick<RelayTodayAction, 'id' | 'kind' | 'title'>,
): RelayTodayAction {
  return {
    priority: 'high',
    subtitle: 'Acme',
    href: `/leads/${partial.id}`,
    whatHappened: 'Client replied',
    whyItMatters: 'Positive commercial reply',
    whyLines: [],
    prepared: null,
    humanAction: 'REPLY_NOW',
    createdAt: '2026-12-11T08:00:00.000Z',
    fitScore: 8,
    identity: { id: 'prof-1', name: 'Mehak Seedat', title: null, channel: 'linkedin' },
    proof: null,
    inbound: true,
    ...partial,
  }
}
