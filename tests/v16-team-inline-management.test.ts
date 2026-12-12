/**
 * V16 Team inline-management evidence.
 *
 * Every routine channel operation must be reachable from `/team` without a
 * second form or a second target store. These tests pin the wiring (deep links,
 * person/profile expansion, the canonical `ChannelTargetEditor` embed) and
 * server-render the real components, so the click paths measured in
 * `docs/v16/team.md` are the markup the browser actually receives.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/team',
  useSearchParams: () => new URLSearchParams(),
}))

import { ChannelTargetSection, TeamCommandCenter, TransferPanel, transferTargetOptions } from '@/components/team/team-command-center'
import { TeamWorkloadTable } from '@/components/team/team-workload-table'
import type { PeopleRow } from '@/lib/operations/people'
import type { CommandCenterData, CommandTargetRow } from '@/lib/team/command-center'
import type { TeamProfileChannel, TeamProfileRow, TeamTaskRow } from '@/lib/team/load-command-center'

const ROOT = process.cwd()
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

function repRow(over: Record<string, unknown> = {}): PeopleRow {
  return {
    repId: 'rep-1',
    repName: 'Dawood',
    activeProfile: 'Aneeb',
    channel: 'linkedin',
    completedToday: 12,
    repliesWaiting: 1,
    followUpsOverdue: 0,
    highPriority: 0,
    overdueTasks: 0,
    meetings: 0,
    wins: 0,
    targetPct: 60,
    totalTarget: 20,
    status: 'Active',
    roleLabel: 'Member',
    teams: [],
    openLeads: 0,
    lastActivityAt: null,
    dayState: null,
    profiles: ['Aneeb'],
    responsibilities: [{ name: 'Aneeb', channels: ['linkedin'] }],
    availability: 'AVAILABLE',
    ...over,
  } as unknown as PeopleRow
}

const CHANNEL: TeamProfileChannel = {
  identityId: 'id-1',
  channel: 'linkedin',
  name: 'Aneeb · LinkedIn',
  status: 'active',
  target: 30,
  completed: 12,
}

const TARGET: CommandTargetRow = {
  identityId: 'id-1',
  identityName: 'Aneeb · LinkedIn',
  channel: 'linkedin',
  profileId: 'p-1',
  profileName: 'Aneeb',
  target: 30,
  completed: 12,
  remaining: 18,
  allocated: false,
  shared: true,
  pace: 'on_track',
  expectedByNow: 15,
  contributors: [{ repId: 'rep-1', repName: 'Dawood', completedCount: 12, allocation: null }],
}

function profileRow(over: Partial<TeamProfileRow> = {}): TeamProfileRow {
  return {
    id: 'p-1',
    name: 'Aneeb',
    role: 'Recruiter',
    company: 'Acme',
    url: null,
    platform: 'linkedin',
    archived: false,
    channels: [CHANNEL],
    primary: { repId: 'rep-1', name: 'Dawood' },
    operators: [],
    backups: [],
    coverageStatus: 'COVERED',
    target: 30,
    completed: 12,
    remaining: 18,
    lanes: [],
    ...over,
  }
}

function centerData(): CommandCenterData {
  return {
    businessDate: '2026-12-11',
    timezone: 'Asia/Karachi',
    isWorkingDay: true,
    summary: {
      people: 1,
      working: 1,
      behind: 0,
      onLeave: 0,
      repliesWaiting: 0,
      overdueTasks: 0,
      unassignedProfiles: 0,
      unacknowledged: 0,
      target: 30,
      completed: 12,
      remaining: 18,
      coverage: { COVERED: 1, BACKUP_ACTIVE: 0, AT_RISK: 0, UNCOVERED: 0 },
    },
    actions: [],
    matrix: [
      {
        repId: 'rep-1',
        repName: 'Dawood',
        roleLabel: 'Member',
        availability: 'AVAILABLE',
        assignments: [
          {
            profileId: 'p-1',
            profileName: 'Aneeb',
            channels: ['linkedin'],
            role: 'PRIMARY',
            shared: false,
            target: 30,
            completed: 12,
            remaining: 18,
            contribution: 12,
            allocation: null,
            status: 'on_track',
          },
        ],
      },
    ],
    targets: [TARGET],
    coverage: {
      businessDate: '2026-12-11',
      isWorkingDay: true,
      coveragePolicy: 'APPROVAL_REQUIRED',
      totalProfiles: 1,
      counts: { COVERED: 1, BACKUP_ACTIVE: 0, AT_RISK: 0, UNCOVERED: 0 },
      profiles: [],
      requiresApproval: [],
      unchanged: 1,
    } as CommandCenterData['coverage'],
    profiles: [],
    timeline: null,
    team: {} as CommandCenterData['team'],
    directory: { rows: [repRow()], teams: [], attention: [], businessDate: '2026-12-11' },
    accountability: null,
  } as unknown as CommandCenterData
}

function workspaceProps(over: Record<string, unknown> = {}) {
  return {
    data: centerData(),
    profiles: [profileRow()],
    tasks: [],
    options: {
      reps: [{ id: 'rep-1', name: 'Dawood' }],
      profiles: [{ id: 'p-1', name: 'Aneeb' }],
      identities: [{ id: 'id-1', profileId: 'p-1', channel: 'linkedin', name: 'Aneeb · LinkedIn' }],
      activeByRep: { 'rep-1': true },
    },
    overview: {
      coverageCovered: 1,
      coverageTotal: 1,
      coverageAtRisk: 0,
      operators: 1,
      target: 30,
      completed: 12,
      remaining: 18,
      unassignedProfiles: 0,
      overdueTasks: 0,
      commitments: 0,
      blocked: 0,
      opportunities: 0,
    },
    permissions: {
      isOwner: true,
      canManagePeople: true,
      canManageProfiles: true,
      canAssign: true,
      canManageTargets: true,
      canManageTasks: true,
    },
    ...over,
  }
}

describe('TEAM_INLINE_WIRING', () => {
  it('deep-links a person and a profile from the page search params', () => {
    const page = read('src/app/(app)/team/page.tsx')
    expect(page).toContain('initialRepId={rep ?? null}')
    expect(page).toContain('initialProfileId={profile ?? null}')
  })

  it('embeds the canonical editor and keeps one target authority in the hub', () => {
    const source = read('src/components/team/team-command-center.tsx')
    expect(source).toContain('ChannelTargetEditor')
    expect(source).toContain('showSeats')
    expect(source).toContain('showSchedule')
    expect(source).not.toContain('/api/admin/targets')
  })

  it('carries per-channel canonical progress from the workspace loader', () => {
    const loader = read('src/lib/team/load-command-center.ts')
    expect(loader).toMatch(/target: planProgress\?\.target/)
    expect(loader).toMatch(/completed: planProgress\?\.completed/)
  })
})

describe('TEAM_INLINE_PEOPLE_DRILLDOWN', () => {
  it('collapses a person to a chevron and expands their assigned profiles inline', () => {
    const collapsed = renderToStaticMarkup(
      createElement(TeamWorkloadTable, {
        rows: [repRow()],
        canManage: false,
        businessDate: '2026-12-11',
        org: { required: 30, completed: 12 },
        renderActions: () => null,
        expandedRepId: null,
        onToggleExpand: () => {},
        renderExpanded: () => createElement('div', null, 'Assigned profiles'),
      }),
    )
    expect(collapsed).toContain('Show assigned profiles for Dawood')
    expect(collapsed).not.toContain('Assigned profiles')

    const expanded = renderToStaticMarkup(
      createElement(TeamWorkloadTable, {
        rows: [repRow()],
        canManage: false,
        businessDate: '2026-12-11',
        org: { required: 30, completed: 12 },
        renderActions: () => null,
        expandedRepId: 'rep-1',
        onToggleExpand: () => {},
        renderExpanded: () => createElement('div', { id: 'assigned' }, 'Assigned profiles'),
      }),
    )
    expect(expanded).toContain('Hide assigned profiles for Dawood')
    expect(expanded).toContain('id="assigned"')
  })

  it('expands the deep-linked person in the real workspace', () => {
    const html = renderToStaticMarkup(
      createElement(TeamCommandCenter, workspaceProps({ initialTab: 'people', initialRepId: 'rep-1' })),
    )
    expect(html).toContain('Assigned profiles')
    expect(html).toContain('Aneeb')
    expect(html).toContain('/team?tab=profiles')
  })
})

describe('TEAM_INLINE_PROFILE_CHANNELS', () => {
  it('expands the deep-linked profile to its channels in the real workspace', () => {
    const html = renderToStaticMarkup(
      createElement(TeamCommandCenter, workspaceProps({ initialTab: 'profiles', initialProfileId: 'p-1' })),
    )
    expect(html).toContain('Channel task')
    expect(html).toContain('Loading channel targets')
    expect(html).toContain('Hide channels for Aneeb')
  })

  it('renders the channel task action and the canonical editor for a target manager', () => {
    const html = renderToStaticMarkup(
      createElement(ChannelTargetSection, {
        profileId: 'p-1',
        primaryRepId: 'rep-1',
        channel: CHANNEL,
        target: TARGET,
        businessDate: '2026-12-11',
        reps: [{ id: 'rep-1', name: 'Dawood' }],
        canManageTargets: true,
        canManageTasks: true,
        onCompose: () => {},
        onSaved: () => {},
      }),
    )
    expect(html).toContain('Channel task')
    expect(html).toContain('12 / 30')
    expect(html).toContain('Loading channel targets')
  })

  it('shows read-only progress to a viewer without target authority', () => {
    const html = renderToStaticMarkup(
      createElement(ChannelTargetSection, {
        profileId: 'p-1',
        primaryRepId: 'rep-1',
        channel: CHANNEL,
        target: TARGET,
        businessDate: '2026-12-11',
        reps: [{ id: 'rep-1', name: 'Dawood' }],
        canManageTargets: false,
        canManageTasks: false,
        onCompose: () => {},
        onSaved: () => {},
      }),
    )
    expect(html).not.toContain('Loading channel targets')
    expect(html).toContain('Today: Dawood 12')
  })
})

describe('TEAM_INLINE_TRANSFER', () => {
  function taskRow(over: Partial<TeamTaskRow> = {}): TeamTaskRow {
    return {
      id: 'task-1',
      title: 'Follow up with Aneeb',
      description: null,
      kind: 'FOLLOW_UP',
      priority: 'NORMAL',
      status: 'OPEN',
      dueAt: '2026-12-12T17:00:00.000Z',
      overdue: false,
      assignee: { repId: 'rep-1', name: 'Dawood' },
      profileId: 'p-1',
      profileName: 'Aneeb',
      identityId: 'id-1',
      channel: 'linkedin',
      createdAt: '2026-12-11T09:00:00.000Z',
      ...over,
    }
  }

  it('offers active targets only and never the source rep', () => {
    const targets = transferTargetOptions(
      [
        { id: 'rep-1', name: 'Dawood' },
        { id: 'rep-2', name: 'Sana' },
        { id: 'rep-3', name: 'Old' },
      ],
      { 'rep-1': true, 'rep-2': true, 'rep-3': false },
      'rep-1',
    )
    expect(targets.map((row) => row.id)).toEqual(['rep-2'])
  })

  it('exposes the roster overflow menu on every row', () => {
    // Follow-up, deactivate, leave and transfer are progressive disclosure in a
    // portalled menu, so the table never scrolls. The trigger is always present;
    // which items it holds is covered by the roster action logic, not the markup.
    const html = renderToStaticMarkup(
      createElement(TeamCommandCenter, workspaceProps({ initialTab: 'people', tasks: [taskRow()] })),
    )
    expect(html).toContain('More actions for Dawood')
  })

  it('renders an inactive rep row with the same management controls', () => {
    const html = renderToStaticMarkup(
      createElement(
        TeamCommandCenter,
        workspaceProps({
          initialTab: 'people',
          tasks: [taskRow()],
          options: {
            reps: [{ id: 'rep-1', name: 'Dawood' }],
            profiles: [{ id: 'p-1', name: 'Aneeb' }],
            identities: [{ id: 'id-1', profileId: 'p-1', channel: 'linkedin', name: 'Aneeb · LinkedIn' }],
            activeByRep: { 'rep-1': false },
          },
        }),
      ),
    )
    expect(html).toContain('More actions for Dawood')
    expect(html).toContain('Assign')
    expect(html).toContain('Task')
  })

  it('renders the inline panel with the confirm disabled until a target is chosen', () => {
    const html = renderToStaticMarkup(
      createElement(TransferPanel, {
        fromRepId: 'rep-1',
        fromRepName: 'Dawood',
        reps: [
          { id: 'rep-1', name: 'Dawood' },
          { id: 'rep-2', name: 'Sana' },
          { id: 'rep-3', name: 'Old' },
        ],
        activeByRep: { 'rep-1': true, 'rep-2': true, 'rep-3': false },
        onDone: () => {},
        onClose: () => {},
      }),
    )
    expect(html).toContain('Sana')
    expect(html).not.toContain('Old')
    // The preview runs as soon as a target is chosen; no separate Preview step.
    expect(html).not.toContain('Preview')
    expect(html).toContain('Transfer 0 tasks')
    expect(html).toContain('disabled')
  })
})
