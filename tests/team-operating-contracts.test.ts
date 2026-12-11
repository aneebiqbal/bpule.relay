/**
 * Team operating-system contracts.
 *
 * The Team area answers four questions through four surfaces. These tests pin
 * the consolidation: one operating home, one row per person, one profile
 * workspace, one target authority, exception-only coverage, and no duplicate
 * working pages.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { secondaryItems, domainForPathname } from '@/lib/navigation/relay-shell-nav'
import { COMMAND_ACTION_LIMIT, buildCommandActions } from '@/lib/team/command-center'
import type { PeopleDirectory } from '@/lib/operations/people'
import type { CoveragePlan } from '@/lib/coverage/engine'
import type { CanonicalAssignmentSet } from '@/lib/profiles/canonical'

const ROOT = process.cwd()
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const manager = { isOwner: false, isAdmin: false, isManager: true }
const admin = { isOwner: false, isAdmin: true, isManager: true }

describe('TEAM_NAV_MAX_FIVE_PRIMARY_SURFACES', () => {
  it('Team exposes its operating surfaces plus Structure', () => {
    const items = secondaryItems('team', manager)
    expect(items.map((item) => item.href)).toEqual([
      '/team',
      '/team/profiles',
      '/team/training',
      '/team/groups',
      '/tasks',
      '/team/performance',
      '/reports/sales',
      '/reports/pipeline',
      '/reports/revenue',
      '/reports/activity',
      '/manager/feedback',
    ])
    expect(items.map((item) => item.label)).toEqual([
      'People',
      'Profiles',
      'Training',
      'Structure',
      'Work',
      'Performance',
      'Insights',
      'Pipeline',
      'Revenue',
      'Activity',
      'Feedback',
    ])
  })

  it('no retired surface is reachable from the Team rail', () => {
    const hrefs = secondaryItems('team', manager).map((item) => item.href)
    for (const retired of ['/team/coverage', '/team/targets', '/team/workload', '/team/activity', '/admin/command']) {
      expect(hrefs).not.toContain(retired)
    }
  })
})

describe('TEAM_WORKSPACE', () => {
  it('Team renders one workspace with three tabs and an overview strip', () => {
    expect(read('src/app/(app)/team/page.tsx')).toMatch(/TeamCommandCenter/)
    const source = read('src/components/team/team-command-center.tsx')
    expect(source).toMatch(/Team overview/)
    for (const tab of ['People', 'Profiles', 'Work']) {
      expect(source).toMatch(tab)
    }
    expect(source).toMatch(/Action queue/)
    expect(source).toMatch(/Responsibilities/)
    expect(source).toMatch(/Target progress/)
    expect(source).toMatch(/Recent changes/)
  })

  it('the command center derives from the canonical authorities only', () => {
    const source = read('src/lib/team/load-command-center.ts')
    expect(source).toMatch(/loadTeamDay/)
    expect(source).toMatch(/getPeopleDirectory/)
    expect(source).toMatch(/loadCoveragePlan/)
    expect(source).toMatch(/loadDailyPlanProgress/)
    expect(source).toMatch(/loadTimeline/)
  })
})

describe('PEOPLE_ONE_ROW_PER_REP', () => {
  it('the directory keys rows by rep, never by channel', () => {
    const source = read('src/components/operations/people-table.tsx')
    expect(source).toMatch(/rowKey=\{\(r\) => r\.repId\}/)
    expect(source).toMatch(/r\.responsibilities/)
  })

  it('the directory carries concrete per-person facts', () => {
    const source = read('src/lib/operations/people.ts')
    expect(source).toMatch(/profiles: string\[\]/)
    expect(source).toMatch(/availability: AvailabilityState \| null/)
  })
})

describe('PROFILES_ONE_ROW_PER_PERSON', () => {
  it('the directory groups channels under one person row', () => {
    const source = read('src/lib/team/profiles.ts')
    expect(source).toMatch(/personKeyByProfile/)
    expect(source).toMatch(/channelDetails/)
    expect(read('src/components/team/team-profiles-table.tsx')).toMatch(/channelDetails\.map/)
  })

  it('the profile workspace links to no competing coverage directory', () => {
    expect(read('src/components/team/team-profiles-table.tsx')).not.toMatch(/href="\/team\/coverage"/)
  })
})

describe('TARGET_EDITING_SINGLE_AUTHORITY', () => {
  it('Team → Targets redirects to the Performance view', () => {
    expect(read('next.config.ts')).toMatch(/source: "\/team\/targets", destination: "\/team\/performance\?view=targets"/)
  })

  it('the Performance target view is read-only', () => {
    const source = read('src/components/team/team-targets-report.tsx')
    expect(source).toMatch(/Target editing lives in Admin/)
    expect(source).not.toMatch(/fetch\('/)
  })

  it('Admin → Work Setup is the single assignment + target editor', () => {
    expect(read('src/app/(app)/admin/targets/page.tsx')).toMatch(/WorkSetupManager/)
    expect(read('src/components/operations/work-setup.tsx')).toMatch(/api\/admin\/work-setup/)
    expect(read('src/components/operations/work-setup.tsx')).not.toMatch(/patchTarget/)
  })
})

describe('COVERAGE_EXCEPTION_ONLY', () => {
  it('the coverage directory redirects to Today', () => {
    expect(read('next.config.ts')).toMatch(/source: "\/team\/coverage", destination: "\/team"/)
  })

  it('the profile surface hides healthy coverage and explains readiness in plain language', () => {
    const source = read('src/components/team/team-profile-detail.tsx')
    expect(source).toMatch(/Nothing outstanding/)
    expect(source).toMatch(/confirmed/)
    expect(source).toMatch(/to confirm/)
    expect(source).toMatch(/readinessExceptions/)
  })
})

describe('WORKLOAD_EMBEDDED_IN_PEOPLE', () => {
  it('the standalone workload page redirects to People', () => {
    expect(read('next.config.ts')).toMatch(/source: "\/team\/workload", destination: "\/team\/people"/)
  })

  it('People shows concrete workload facts, not a score', () => {
    const source = read('src/components/operations/people-table.tsx')
    expect(source).toMatch(/remaining/)
    expect(source).not.toMatch(/workloadScore|score/)
  })
})

describe('ACTIVITY_NOT_PRIMARY_OPERATION', () => {
  it('Team → Activity redirects to the canonical report', () => {
    expect(read('next.config.ts')).toMatch(/source: "\/team\/activity", destination: "\/reports\/activity"/)
    expect(read('src/app/(app)/reports/activity/page.tsx')).not.toMatch(/redirect\('\/team\/activity'\)/)
  })

  it('the activity report serves managers and reps from one surface', () => {
    expect(read('src/app/(app)/reports/activity/page.tsx')).toMatch(/managerUp/)
  })
})

describe('PERFORMANCE_HISTORICAL_ONLY', () => {
  it('Performance reports outcomes and never edits targets', () => {
    const source = read('src/app/(app)/team/performance/page.tsx')
    expect(source).toMatch(/getPerformance/)
    expect(source).not.toMatch(/patchTarget|createDailyTarget/)
    expect(source).toMatch(/view === 'targets'/)
  })
})

describe('NO_DUPLICATE_PROFILE_MANAGEMENT', () => {
  it('Team has one Profiles destination', () => {
    const hrefs = secondaryItems('team', manager).map((item) => item.href)
    expect(hrefs.filter((href) => href.startsWith('/team/profiles')).length).toBe(1)
  })

  it('the profile operating center owns channels, targets, coverage and tasks', () => {
    const source = read('src/components/team/team-profile-detail.tsx')
    for (const action of ['ManagePeopleDialog', 'ChannelTargetsEditor', 'AssignTaskButton', 'CoverageActions']) {
      expect(source).toMatch(action)
    }
  })
})

describe('NO_DUPLICATE_TARGET_CONFIGURATION', () => {
  it('only Admin → Daily Targets and the profile channel edit targets', () => {
    expect(read('next.config.ts')).toMatch(/source: "\/team\/targets", destination: "\/team\/performance\?view=targets"/)
    expect(read('src/components/team/team-profile-detail.tsx')).toMatch(/ChannelTargetsEditor/)
  })
})

describe('ADMIN_QUALITY_TOOLS_GROUPED', () => {
  it('Admin exposes one System / Quality entry, not seven', () => {
    const hrefs = secondaryItems('admin', admin).map((item) => item.href)
    expect(hrefs).toContain('/admin/system')
    for (const tool of ['/admin/qa', '/admin/scoring-qa', '/admin/dataset', '/admin/training-data', '/admin/ai-usage']) {
      expect(hrefs).not.toContain(tool)
    }
  })

  it('the System / Quality index links every tool', () => {
    const source = read('src/app/(app)/admin/system/page.tsx')
    for (const tool of ['/admin/qa', '/admin/scoring-qa', '/facts', '/admin/dataset', '/admin/training-data', '/admin/ai-usage', '/team/eval']) {
      expect(source).toContain(tool)
    }
  })

  it('the quality tools remain reachable routes', () => {
    for (const route of ['admin/qa', 'admin/scoring-qa', 'admin/dataset', 'admin/training-data', 'admin/ai-usage']) {
      expect(existsSync(join(ROOT, `src/app/(app)/${route}/page.tsx`)), route).toBe(true)
    }
  })
})

describe('TEAM_ROUTE_COMPATIBILITY', () => {
  it('retired URLs still resolve to the Team domain', () => {
    for (const pathname of ['/team/coverage', '/team/workload', '/team/activity', '/team/targets']) {
      expect(domainForPathname(pathname), pathname).toBe('team')
    }
  })
})

describe('COMMAND_CENTER_DRILLDOWN', () => {
  const source = read('src/components/team/team-command-center.tsx')

  it('every overview figure derives from the canonical command center', () => {
    expect(read('src/lib/team/load-command-center.ts')).toMatch(/buildTeamOverview/)
    for (const metric of [
      'overview.coverageCovered',
      'overview.coverageAtRisk',
      'overview.completed',
      'overview.target',
      'overview.unassignedProfiles',
      'overview.overdueTasks',
      'overview.commitments',
      'overview.blocked',
      'overview.opportunities',
    ]) {
      expect(source).toContain(metric)
    }
    for (const route of [
      'src/app/(app)/team/page.tsx',
      'src/app/(app)/admin/targets/page.tsx',
      'src/app/(app)/chats/page.tsx',
      'src/app/(app)/tasks/page.tsx',
      'src/app/(app)/leads/page.tsx',
    ]) {
      expect(existsSync(join(ROOT, route)), route).toBe(true)
    }
  })

  it('shows missing coverage in the overview strip, not a separate directory', () => {
    expect(source).toMatch(/overview\.coverageAtRisk/)
    expect(source).toMatch(/Missing coverage/)
  })

  it('surfaces availability from the people directory in the operator matrix', () => {
    expect(source).toContain('labelForAvailability')
    expect(source).toMatch(/row\.availability && row\.availability !== 'AVAILABLE'/)
  })

  it('labels the action queue with the pre-slice total and caps only the render', () => {
    expect(source).toContain('{data.actions.length} open')
    expect(source).toContain('COMMAND_ACTION_LIMIT')
  })
})

describe('COMMAND_CENTER_ACKNOWLEDGEMENT_TARGET', () => {
  const plan = {
    businessDate: '2026-12-01',
    isWorkingDay: true,
    coveragePolicy: 'APPROVAL_REQUIRED',
    totalProfiles: 1,
    counts: { COVERED: 1, BACKUP_ACTIVE: 0, AT_RISK: 0, UNCOVERED: 0 },
    profiles: [],
    requiresApproval: [],
    unchanged: 1,
  } as CoveragePlan
  const canonical = { businessDate: '2026-12-01', ambiguous: [], unassigned: [], profiles: [] } as CanonicalAssignmentSet
  const directory = {
    rows: [{ repId: 'r1', repName: 'Mehak', overdueTasks: 0, status: 'Active' }],
    teams: [],
    attention: [],
    businessDate: '2026-12-01',
  } as unknown as PeopleDirectory

  it('opens the rep surface, which is where a responsibility is acknowledged', () => {
    const actions = buildCommandActions({
      plan,
      canonical,
      directory,
      targets: [],
      profiles: [
        {
          profileId: 'p1',
          profileName: 'Aneeb',
          channels: ['linkedin'],
          pendingAcknowledgementRepIds: ['r1'],
        },
      ],
    })
    const ack = actions.find((action) => action.category === 'acknowledgement')
    expect(ack?.href).toBe('/team/r1')
    expect(ack?.href).not.toContain('/team/profiles/')
  })

  it('returns every ranked action so the UI can show the true open count', () => {
    const rows = Array.from({ length: COMMAND_ACTION_LIMIT + 3 }, (_, i) => ({
      repId: `r${i}`,
      repName: `Rep ${i}`,
      overdueTasks: 1,
      status: 'Critical',
    }))
    const actions = buildCommandActions({
      plan,
      canonical,
      directory: { ...directory, rows: rows as unknown as PeopleDirectory['rows'] },
      targets: [],
      profiles: [],
    })
    expect(actions.length).toBe(COMMAND_ACTION_LIMIT + 3)
  })
})
