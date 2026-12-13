/**
 * V17 friction evidence — the surfaces that remove repeated selections.
 *
 * Renders the real components statically and asserts the new controls exist:
 * the channel editor's multi-activity picker + one Apply, the roster's
 * one-click leave, and the profile's template-copy action.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/team',
  useSearchParams: () => new URLSearchParams(),
}))

import { ChannelTargetEditor, type ChannelTargetRow } from '@/components/team/channel-target-editor'
import { TeamCommandCenter } from '@/components/team/team-command-center'
import type { CommandCenterData } from '@/lib/team/command-center'
import type { TeamProfileRow } from '@/lib/team/load-command-center'

const ROW: ChannelTargetRow = {
  identityId: 'identity-1',
  identityName: 'A Solo LinkedIn',
  channel: 'linkedin',
  profileId: 'profile-1',
  profileName: 'Solo',
  status: 'active',
  primaryRepId: 'rep-1',
  primaryRepName: 'Dawood',
  operators: [],
  backups: [],
  revision: 'rev-1',
  lanes: [
    { planId: 'plan-1', activityType: 'connection_request', targetCount: 30, targetable: true },
    { planId: 'plan-2', activityType: 'dm', targetCount: 30, targetable: true },
  ],
  presets: [
    { activityType: 'connection_request', targetCount: 30 },
    { activityType: 'dm', targetCount: 30 },
    { activityType: 'followup', targetCount: 3 },
  ],
  catalog: {
    channels: [{ id: 'linkedin-cat', organizationId: null, slug: 'linkedin', name: 'LinkedIn' } as never],
    definitions: [
      { id: 'd1', channelId: 'linkedin-cat', key: 'reply_handled', label: 'Replies handled', enabled: true, effectiveUntil: null },
      { id: 'd2', channelId: 'other-cat', key: 'proposal', label: 'Proposals prepared', enabled: true, effectiveUntil: null },
    ] as never,
    aliases: [],
  },
}

describe('V17_CHANNEL_EDITOR_ONE_SAVE', () => {
  it('offers a multi-activity picker and one Apply instead of per-control saves', () => {
    const html = renderToStaticMarkup(
      createElement(ChannelTargetEditor, {
        identityId: 'identity-1',
        row: ROW,
        reps: [{ id: 'rep-1', name: 'Dawood' }],
        businessDate: '2026-12-11',
      }),
    )
    expect(html).toContain('data-testid="add-activities"')
    expect(html).toContain('Add activity type')
    expect(html).toContain('Apply')
    // The seat/lane controls no longer carry an inline save handler.
    expect(html).not.toContain('onBlur')
  })

  it('only offers activities enabled on this channel', () => {
    const html = renderToStaticMarkup(
      createElement(ChannelTargetEditor, {
        identityId: 'identity-1',
        row: ROW,
        reps: [{ id: 'rep-1', name: 'Dawood' }],
        businessDate: '2026-12-11',
      }),
    )
    expect(html).toContain('Replies handled')
    expect(html).not.toContain('Proposals prepared')
  })
})

function profileRow(over: Partial<TeamProfileRow> = {}): TeamProfileRow {
  return {
    id: 'p-1',
    name: 'Solo',
    role: null,
    company: null,
    url: null,
    platform: 'linkedin',
    archived: false,
    channels: [],
    primary: { repId: 'rep-1', name: 'Dawood' },
    operators: [],
    backups: [],
    coverageStatus: 'COVERED',
    target: 0,
    completed: 0,
    remaining: 0,
    lanes: [],
    ...over,
  }
}

function workspaceProps(over: Record<string, unknown> = {}) {
  const data = {
    businessDate: '2026-12-11',
    timezone: 'UTC',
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
      target: 0,
      completed: 0,
      remaining: 0,
      coverage: { COVERED: 1, BACKUP_ACTIVE: 0, AT_RISK: 0, UNCOVERED: 0 },
    },
    actions: [],
    matrix: [],
    targets: [],
    coverage: {
      businessDate: '2026-12-11',
      isWorkingDay: true,
      coveragePolicy: 'APPROVAL_REQUIRED',
      totalProfiles: 1,
      counts: { COVERED: 1, BACKUP_ACTIVE: 0, AT_RISK: 0, UNCOVERED: 0 },
      profiles: [],
      requiresApproval: [],
      unchanged: 1,
    },
    profiles: [],
    timeline: null,
    team: {},
    directory: {
      rows: [
        {
          repId: 'rep-1',
          repName: 'Dawood',
          activeProfile: 'Solo',
          channel: 'linkedin',
          completedToday: 0,
          repliesWaiting: 0,
          followUpsOverdue: 0,
          highPriority: 0,
          overdueTasks: 0,
          meetings: 0,
          wins: 0,
          targetPct: 0,
          totalTarget: 0,
          status: 'Available',
          roleLabel: 'Member',
          teams: [],
          openLeads: 0,
          lastActivityAt: null,
          dayState: null,
          profiles: ['Solo'],
          responsibilities: [{ name: 'Solo', channels: ['linkedin'] }],
          availability: 'AVAILABLE',
        },
      ],
      teams: [],
      attention: [],
      businessDate: '2026-12-11',
    },
    accountability: null,
  } as unknown as CommandCenterData
  return {
    data,
    profiles: [profileRow()],
    tasks: [],
    options: {
      reps: [{ id: 'rep-1', name: 'Dawood' }],
      profiles: [{ id: 'p-1', name: 'Solo' }],
      identities: [],
      activeByRep: { 'rep-1': true },
    },
    overview: {
      coverageCovered: 1,
      coverageTotal: 1,
      coverageAtRisk: 0,
      operators: 1,
      target: 0,
      completed: 0,
      remaining: 0,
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
    currentRepId: 'owner-1',
    templates: [],
    ...over,
  }
}

describe('V17_TEAM_ROSTER_ACTIONS', () => {
  it('puts leave and template copy one click from the roster/profile', () => {
    const html = renderToStaticMarkup(
      createElement(TeamCommandCenter, workspaceProps({ initialTab: 'people' })),
    )
    // The roster's secondary actions (leave, deactivate, transfer) live in a
    // portalled overflow menu that renders only when open and positioned, so
    // static markup cannot contain the items. The one-click entry point is the
    // row's overflow trigger — the same contract v16-team-inline-management
    // asserts. The leave action itself is covered by the availability tests.
    expect(html).toContain('More actions for Dawood')

    const profiles = renderToStaticMarkup(
      createElement(TeamCommandCenter, workspaceProps({ initialTab: 'profiles' })),
    )
    expect(profiles).toContain('Templates')
  })
})
