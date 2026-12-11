/**
 * V15 profile management DOM evidence.
 *
 * Renders the real profiles table (the inline assignment surface) to static
 * HTML and asserts the compact controls are present. This is the browser-DOM
 * evidence for the click-count claims in docs/v15/profiles.md.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}))

import { TeamProfilesTable } from '@/components/team/team-profiles-table'
import { AddProfileWizard } from '@/components/team/add-profile-wizard'
import type { TeamProfileDirectoryRow } from '@/lib/team/profiles'

const reps = [
  { id: 'rep-ada', name: 'Ada', profiles: [] },
  { id: 'rep-grace', name: 'Grace', profiles: [] },
]

function row(over: Partial<TeamProfileDirectoryRow> = {}): TeamProfileDirectoryRow {
  return {
    profileId: 'p1',
    profileName: 'Jane Doe',
    channels: ['linkedin'],
    assignedReps: [],
    assignedRepIds: [],
    targetCount: 0,
    completedCount: 0,
    remaining: 0,
    followUps: 0,
    proposals: 0,
    status: null,
    assignmentCount: 0,
    primaryRepId: null,
    primaryRepName: null,
    operators: [],
    backups: [],
    unavailableRepIds: [],
    pendingAcknowledgementRepIds: [],
    coverageState: 'UNASSIGNED',
    needsReview: true,
    reviewReasons: ['No rep is assigned'],
    channelDetails: [
      {
        identityId: 'ri-1',
        profileId: 'p1',
        channel: 'linkedin',
        identityName: 'Jane Doe',
        status: 'active',
        archived: false,
        primaryRepId: null,
        primaryRepName: null,
        operators: [],
        backups: [],
        operatorRepIds: [],
        backupRepIds: [],
        contributors: [],
        completed: 0,
        target: 0,
      },
    ],
    ...over,
  }
}

function renderTable(profile: TeamProfileDirectoryRow): string {
  return renderToStaticMarkup(
    createElement(TeamProfilesTable, {
      profiles: [profile],
      businessDate: '2026-12-11',
      reps,
      canManageIdentities: true,
      onDeleteChannel: () => {},
      onUnarchiveChannel: () => {},
      pendingId: null,
    }),
  )
}

describe('V15_PROFILES_DOM', () => {
  it('the profiles row exposes inline primary and backup assignment', () => {
    const html = renderTable(row())
    expect(html).toContain('Primary operator for Jane Doe')
    expect(html).toContain('Assign a backup to Jane Doe')
    expect(html).toContain('Assign primary…')
    expect(html).toContain('Add backup…')
    expect(html).toContain('Unassigned')
    expect(html).toContain('Jane Doe')
  })

  it('a profile with a primary shows the coverage status and keeps the selector', () => {
    const html = renderTable(
      row({
        primaryRepId: 'rep-ada',
        primaryRepName: 'Ada',
        coverageState: 'EXPLICIT',
        assignedRepIds: ['rep-ada'],
        assignedReps: ['Ada'],
        assignmentCount: 1,
      }),
    )
    expect(html).toContain('Primary</')
    expect(html).toContain('Change primary…')
    expect(html).toContain('value="rep-ada"')
  })

  it('the compact create form renders one form with the required fields', () => {
    const html = renderToStaticMarkup(
      createElement(AddProfileWizard, { reps, existingPeople: [], onClose: () => {} }),
    )
    for (const field of ['Name', 'Professional role', 'Company', 'Profile URL', 'Primary operator', 'Backup operator']) {
      expect(html, field).toContain(field)
    }
    expect(html).toContain('Create profile')
    expect(html).toContain('Unassigned — assign later')
  })
})
