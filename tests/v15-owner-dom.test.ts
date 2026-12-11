/**
 * V16 owner Today DOM evidence.
 *
 * Renders the real attention brief (the surface that replaced the nine-tile
 * strip) to static HTML and asserts the attention-first hierarchy: who needs
 * attention, what is overdue, what is blocked, and one direct action per
 * signal. Also asserts the nine raw-volume tiles are gone.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}))

import { AttentionBrief } from '@/components/v4/v4-manager-home'
import type { ManagerHomeTeamData } from '@/lib/team/manager-home-summary'
import type { UnifiedTask } from '@/lib/tasks/types'

const team: ManagerHomeTeamData = {
  teamName: 'BD Team',
  memberCount: 3,
  needsAttentionCount: 2,
  metrics: {
    repliesWaiting: 2,
    followUpsOverdue: 3,
    highPriority: 1,
    completedToday: 7,
    meetings: 1,
    wins: 0,
  },
  attention: [
    {
      category: 'TASKS_OVERDUE',
      repId: 'r1',
      repName: 'Mehak',
      count: 2,
      reason: '2 overdue tasks · oldest 3h',
      severity: 'critical',
      oldestAgeHours: 3,
      href: '/tasks?assignee=r1&view=overdue',
    },
    {
      category: 'FOLLOWUPS_OVERDUE',
      repId: 'r2',
      repName: 'Aneeb',
      count: 3,
      reason: '3 overdue follow-ups · oldest 9h',
      severity: 'attention',
      oldestAgeHours: 9,
      href: '/chats?rep=r2&view=followups',
    },
  ],
  rows: [],
  activity: [],
  scopeNote: 'managed_team',
}

const tasks = [
  {
    id: 'assigned:t1',
    title: 'Chase Acme proposal',
    status: 'WAITING',
    priority: 'HIGH',
    assigneeRepId: 'r1',
    profileId: 'p1',
    channel: 'linkedin',
    dueAt: null,
    createdAt: new Date().toISOString(),
  },
] as unknown as UnifiedTask[]

const reps = [
  { id: 'r1', name: 'Mehak' },
  { id: 'r2', name: 'Aneeb' },
]

describe('V16 owner attention brief DOM', () => {
  const html = renderToStaticMarkup(
    createElement(AttentionBrief, { team, tasks, reps, now: Date.parse('2026-12-11T12:00:00Z') }),
  )

  it('opens on who needs attention, what is overdue and what is blocked', () => {
    for (const label of ['Who needs attention', '2 of 3 need attention', '0 overdue', '1 blocked', 'Mehak', 'Aneeb']) {
      expect(html).toContain(label)
    }
  })

  it('gives each signal one direct action', () => {
    expect(html).toContain('Reassign')
    expect(html).toContain('Follow up')
  })

  it('drops the nine raw-volume tiles', () => {
    for (const label of ['People', 'Target', 'Commitments', 'Opportunities', 'Coverage', 'Unassigned', 'Outcomes']) {
      expect(html).not.toContain(label)
    }
  })
})
