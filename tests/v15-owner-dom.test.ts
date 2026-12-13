/**
 * V16 owner Today DOM evidence.
 *
 * Renders the real attention surface (the surface that replaced the nine-tile
 * strip) to static HTML and asserts the attention-first hierarchy: one row per
 * person, their signals grouped, and one direct action per person. The old
 * per-signal rows and the nine raw-volume tiles are gone.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}))

import { AttentionByPerson } from '@/components/v4/v4-manager-home'
import type { ManagerHomeTeamData } from '@/lib/team/manager-home-summary'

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

const reps = [
  { id: 'r1', name: 'Mehak' },
  { id: 'r2', name: 'Aneeb' },
]

describe('V16 owner attention brief DOM', () => {
  const html = renderToStaticMarkup(createElement(AttentionByPerson, { team, reps }))

  it('opens on who needs attention, one row per person', () => {
    for (const label of [
      'What needs my attention',
      '2 people',
      'one row per person, not per signal',
      'Mehak',
      'Aneeb',
      '2 overdue tasks',
      '3 overdue follow-ups',
    ]) {
      expect(html).toContain(label)
    }
    // Each person links to their workspace exactly once.
    expect(html.match(/href="\/team\/r1"/g)).toHaveLength(1)
    expect(html.match(/href="\/team\/r2"/g)).toHaveLength(1)
  })

  it('gives each person one direct action', () => {
    expect(html).toContain('Follow up')
    expect(html).toContain('Open')
  })

  it('drops the nine raw-volume tiles', () => {
    for (const label of ['People', 'Target', 'Commitments', 'Opportunities', 'Coverage', 'Unassigned', 'Outcomes']) {
      expect(html).not.toContain(label)
    }
  })
})
