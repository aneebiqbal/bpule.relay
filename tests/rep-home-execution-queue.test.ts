import { describe, expect, it } from 'vitest'
import { deriveQueueAnswer } from '@/lib/rep-home/execution-queue'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import type { ProfileToday } from '@/lib/rep-home/profile-completion'
import type { DailyAction } from '@/lib/daily-actions/types'

function data(overrides: Partial<RepWorkspaceData> = {}): RepWorkspaceData {
  return {
    rep: { id: 'rep-1', name: 'Dawood' },
    isWorkingDay: true,
    hasAssignments: true,
    identities: [],
    targetSummary: { totalTarget: 0, totalCompleted: 0, totalRemaining: 0, overallStatus: 'on_track', byIdentity: [] },
    day: { totalRemaining: 0, repliesWaiting: 1, waitingOnClient: 0, followUpsDue: 0, outreachRemaining: 0, isComplete: false },
    nextAction: null,
    upNext: [],
    allActions: [],
    notifications: [],
    ...overrides,
  }
}

function profile(overrides: Partial<ProfileToday>): ProfileToday {
  return {
    profileId: 'p1',
    name: 'Hassan',
    title: null,
    channels: ['linkedin'],
    identityIds: ['id-1'],
    targetCount: 10,
    completedCount: 0,
    profileCompletedCount: 0,
    remaining: 10,
    allocatedTarget: 10,
    status: 'ON_TRACK',
    targets: [],
    assignedAt: null,
    ...overrides,
  }
}

function action(overrides: Partial<DailyAction> & { id: string }): DailyAction {
  return {
    type: 'INBOX_REPLY',
    urgency: 'P1',
    urgencyRank: 1,
    source: 'Inbox',
    profile: 'Hassan LinkedIn',
    channel: 'LinkedIn',
    subject: 'Smart Code Solutions',
    reason: 'Client is waiting',
    age: '53d ago',
    dueAt: null,
    destination: '/chats?lead=l1&view=waiting_me',
    blocking: false,
    owner: 'You',
    ...overrides,
  }
}

describe('deriveQueueAnswer', () => {
  it('names the profile with the most remaining work and the client who moved last', () => {
    const answer = deriveQueueAnswer({
      data: data({
        profilesToday: [
          profile({ profileId: 'p1', name: 'Hassan', remaining: 90, identityIds: ['id-1'] }),
          profile({ profileId: 'p2', name: 'Madiha', channels: ['upwork'], remaining: 8, identityIds: ['id-2'] }),
        ],
      }),
      actions: [action({ id: 'task:t1', subject: 'Smart Code Solutions' })],
      assignedOpen: 3,
      assignedOverdue: 1,
    })
    expect(answer.profile).toEqual({ name: 'Hassan', channel: 'linkedin', remaining: 90, href: '/workspace/id-1' })
    expect(answer.client).toEqual({ subject: 'Smart Code Solutions', href: '/chats?lead=l1&view=waiting_me' })
    expect(answer.assigned).toEqual({ open: 3, overdue: 1 })
    expect(answer.hint).toContain('Operate Hassan · 90 left')
    expect(answer.hint).toContain('Next: Smart Code Solutions')
    expect(answer.hint).toContain('3 assigned open · 1 overdue')
  })

  it('reports training when the first untouched day exists, and none when the program is done', () => {
    const withTraining = deriveQueueAnswer({
      data: data({ v9: { dossiers: [], trainingDay: 4 } }),
      actions: [],
      assignedOpen: 0,
      assignedOverdue: 0,
    })
    expect(withTraining.trainingDay).toBe(4)
    expect(withTraining.hint).toContain('Training day 4')

    const done = deriveQueueAnswer({ data: data(), actions: [], assignedOpen: 0, assignedOverdue: 0 })
    expect(done.trainingDay).toBeNull()
    expect(done.hint).toContain('Training on track')
  })

  it('never invents a profile or client when there is no work', () => {
    const answer = deriveQueueAnswer({ data: data(), actions: [], assignedOpen: 0, assignedOverdue: 0 })
    expect(answer.profile).toBeNull()
    expect(answer.client).toBeNull()
    expect(answer.hint).toBe('No profile target due  ·  No client waiting  ·  No assigned work open  ·  Training on track')
  })

  it('breaks a remaining-work tie by name so the answer is deterministic', () => {
    const make = (name: string, profileId: string): RepWorkspaceData =>
      data({
        profilesToday: [
          profile({ profileId, name, remaining: 5, identityIds: [`id-${profileId}`] }),
        ],
      })
    const a = deriveQueueAnswer({ data: make('Zara', 'p1'), actions: [], assignedOpen: 0, assignedOverdue: 0 })
    const b = deriveQueueAnswer({ data: make('Aneeb', 'p2'), actions: [], assignedOpen: 0, assignedOverdue: 0 })
    expect(a.profile?.name).toBe('Zara')
    expect(b.profile?.name).toBe('Aneeb')
  })
})
