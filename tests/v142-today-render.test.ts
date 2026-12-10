/**
 * V14.2 — Today renders the commercial command center.
 *
 * A server render of the real V4RepHome proves the required task fields and the
 * inline Prepare surface reach the page (not just the projection). next/navigation
 * is mocked because renderToStaticMarkup has no router context; the component
 * only calls router.push from click handlers.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {}, back: () => {} }),
}))

vi.mock('@/components/shell/profile-switcher', () => ({ ProfileSwitcher: () => null }))

import { V4RepHome } from '@/components/v4/v4-rep-home'
import { projectDailyActions } from '@/lib/daily-actions/project'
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

const tasks: UnifiedTask[] = [
  task({ id: 'meet', kind: 'MEETING', title: 'Coordinate the meeting' }),
  task({ id: 'commit', kind: 'CUSTOM', title: 'Send the signed proposal', source: 'ASSIGNED', dueAt: FUTURE, note: 'Send the signed proposal' }),
  task({ id: 'interest', kind: 'REPLY', title: 'Qualify the interest', commercialIntent: 'interest', reason: 'Client expressed genuine interest' }),
  task({ id: 'question', kind: 'REPLY', title: 'Answer the question', commercialIntent: 'question', reason: 'Client asked a direct question' }),
  task({ id: 'opp', kind: 'RESEARCH', title: 'Qualified opportunity' }),
  task({ id: 'upwork', kind: 'ADMIN', title: 'Upwork application' }),
  task({ id: 'follow', kind: 'FOLLOW_UP', title: 'Follow up', dueAt: FUTURE }),
  task({ id: 'prospect', kind: 'CONNECT', title: 'Prospecting' }),
  task({ id: 'coach', kind: 'REVIEW', title: 'Coaching' }),
]

const data = {
  rep: { id: 'rep-1', name: 'Rep' },
  isWorkingDay: true,
  hasAssignments: true,
  identities: [],
  targetSummary: { totalTarget: 0, totalCompleted: 0, totalRemaining: 0, overallStatus: 'on_track', byIdentity: [] },
  day: { totalRemaining: 0, repliesWaiting: 0, waitingOnClient: 0, followUpsDue: 0, outreachRemaining: 0, isComplete: false },
  nextAction: null,
  upNext: [],
  allActions: [],
  notifications: [],
  unifiedTasks: tasks,
} as unknown as RepWorkspaceData

describe('TODAY_RENDER_COMMAND_CENTER', () => {
  it('ranks one row per stage in the contract order', () => {
    const actions = projectDailyActions({ data, now: NOW, limit: 9 })
    expect(actions.map((a) => a.stage)).toEqual([3, 4, 1, 2, 5, 6, 7, 8, 9])
  })

  it('renders why, what to do, evidence, preparation and the next milestone', () => {
    const html = renderToStaticMarkup(
      createElement(V4RepHome, { data, role: 'rep', greeting: 'morning', now: NOW }),
    )
    for (const label of ['Why it matters', 'Do this', 'Evidence', 'Prepare', 'Next milestone']) {
      expect(html).toContain(label)
    }
    expect(html).toContain('Send the signed proposal')
    expect(html).toContain('Commitment delivered and acknowledged')
    expect(html).toContain('Question answered; next step agreed')
  })

  it('renders one Prepare toggle per ranked row', () => {
    const html = renderToStaticMarkup(
      createElement(V4RepHome, { data, role: 'rep', greeting: 'morning', now: NOW }),
    )
    // V4RepHome ranks the top 8; each row carries its own Prepare toggle.
    expect(html.match(/aria-controls="today-prepare-/g)?.length).toBe(8)
  })
})
