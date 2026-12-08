/**
 * V9 Today-queue slice.
 *
 * Dossiers and onboarding must enter the single ordered DailyAction queue by
 * deterministic urgency — never a second, competing list.
 */
import { describe, expect, it } from 'vitest'
import { EMPTY_V9_QUEUE, firstUntouchedTrainingDay, v9DailyActions, type V9TodayQueue } from '@/lib/daily-actions/v9-queue'
import { projectDailyActions } from '@/lib/daily-actions/project'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'

describe('v9DailyActions', () => {
  it('surfaces at most one opportunity so the queue stays a priority list', () => {
    const actions = v9DailyActions({
      dossiers: [
        { id: 'a', companyName: 'A', title: 'Weak', urgency: 'WEAK', recommendedAction: null },
        { id: 'b', companyName: 'B', title: 'Urgent', urgency: 'URGENT', recommendedAction: 'Call' },
        { id: 'c', companyName: 'C', title: 'Current', urgency: 'CURRENT', recommendedAction: 'Research' },
      ],
      trainingDay: null,
    })
    expect(actions.map((a) => a.id)).toEqual(['dossier:b'])
    expect(actions[0]).toMatchObject({ type: 'OPPORTUNITY', urgency: 'P2', source: 'Opportunities', destination: '/opportunities/b', reason: 'Call' })
  })

  it('adds exactly one training action for the first untouched day', () => {
    const withDay = v9DailyActions({ dossiers: [], trainingDay: 2 })
    expect(withDay).toHaveLength(1)
    expect(withDay[0]).toMatchObject({ type: 'TASK', urgency: 'P5', destination: '/training', subject: 'Start training day 2' })
    expect(v9DailyActions({ dossiers: [], trainingDay: null })).toEqual([])
    expect(v9DailyActions(EMPTY_V9_QUEUE)).toEqual([])
  })

  it('treats only wholly untouched days as rep work', () => {
    // Madiha has d1-e1 submitted: day 1 is underway, day 2 is the next action.
    expect(firstUntouchedTrainingDay(new Set(['d1-e1']))).toBe(2)
    expect(firstUntouchedTrainingDay(new Set())).toBe(1)
    expect(firstUntouchedTrainingDay(new Set(['d1-e1', 'd1-e2', 'd1-e3']))).toBe(2)
  })

  it('flows into the canonical projection instead of a parallel queue', () => {
    const data = {
      rep: { id: 'r', name: 'R' },
      isWorkingDay: true,
      hasAssignments: false,
      targetSummary: { totalTarget: 0, totalCompleted: 0, totalRemaining: 0, overallStatus: 'completed', byIdentity: [] },
      day: { totalRemaining: 0, repliesWaiting: 0, waitingOnClient: 0, followUpsDue: 0, outreachRemaining: 0, isComplete: true },
      notifications: [],
      nextAction: null,
      upNext: [],
      allActions: [],
      identities: [],
      v9: {
        dossiers: [{ id: 'd1', companyName: 'Acme', title: 'Rebuild checkout', urgency: 'CURRENT' as const, recommendedAction: 'Send technical note' }],
        trainingDay: 4,
      },
    } as unknown as RepWorkspaceData

    const actions = projectDailyActions({ data, now: 0 })
    expect(actions.map((a) => a.id)).toEqual(['dossier:d1', 'training:day-4'])
  })
})
