import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TeamOverviewStrip } from '@/components/v4/v4-manager-home'
import type { ManagerOverview } from '@/lib/team/manager-overview'

const overview: ManagerOverview = {
  businessDate: '2026-12-11',
  isWorkingDay: true,
  headcount: 3,
  workingNow: 2,
  needsAttention: 1,
  critical: 0,
  onTrack: 2,
  profileCount: 2,
  covered: 1,
  backupActive: 1,
  atRisk: 1,
  uncovered: 0,
  missingCoverage: 1,
  targetTotal: 20,
  targetCompleted: 13,
  targetRemaining: 7,
  targetPct: 65,
  unassigned: 2,
  overdueTasks: 3,
  waitingTasks: 1,
  commitments: 4,
  opportunities: 5,
  meetings: 1,
  wins: 0,
  rows: [],
  profiles: [],
}

describe('V15 team overview strip DOM', () => {
  const html = renderToStaticMarkup(
    createElement(TeamOverviewStrip, { overview, businessDate: overview.businessDate }),
  )

  it('renders the 30-second brief with every canonical category', () => {
    for (const label of [
      'Team brief',
      'People',
      'Target',
      'Commitments',
      'Overdue',
      'Blocked',
      'Opportunities',
      'Coverage',
      'Unassigned',
      'Outcomes',
    ]) {
      expect(html).toContain(label)
    }
    expect(html).toContain('2026-12-11')
    expect(html).toContain('1 of 3 need attention')
  })

  it('exposes the documented embed contract (filter + onFilterChange)', () => {
    const htmlWithControls = renderToStaticMarkup(
      createElement(TeamOverviewStrip, {
        overview,
        businessDate: overview.businessDate,
        compact: true,
        filter: {
          repId: 'all',
          profileId: 'all',
          channel: 'all',
          status: 'ALL',
          focus: 'overdue',
        },
        onFilterChange: () => {},
      }),
    )
    // Tiles are buttons only when a filter driver is supplied.
    expect(htmlWithControls).toContain('<button')
    expect(htmlWithControls).toContain('aria-pressed="true"')
  })
})
