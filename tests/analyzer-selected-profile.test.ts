import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

/**
 * P0 — the Analyzer must use the profile the user selected.
 *
 * Two contracts are pinned here:
 *   1. ONE server-authoritative eligibility set backs both the Analyzer
 *      selector and `/api/prospect/analyze`, so a displayed profile is always
 *      an acceptable one.
 *   2. The sender-ranking UI only offers an action for a profile the actor may
 *      analyse with; every other profile is labelled as held by someone else.
 */

const mocks = vi.hoisted(() => ({
  executable: vi.fn(),
  policy: vi.fn(),
}))

vi.mock('@/lib/coverage/access', () => ({
  listExecutableIdentitiesForRep: mocks.executable,
}))

vi.mock('@/lib/org-clock/load', () => ({
  loadOperatingPolicy: mocks.policy,
}))

import {
  analysisEligibility,
  isAnalysisEligibleProfile,
  listAnalysisEligibleProfiles,
} from '@/lib/profiles/analysis-eligibility'
import { resolveAnalysisSender } from '@/lib/prospect/sender-selection'
import type { AuthContext } from '@/lib/auth/organization'
import type { Profile } from '@/lib/domain/types'
import { ProspectResult, type ProspectResultProps } from '@/components/prospect/prospect-result'
import type { AnalysisState } from '@/components/prospect/prospect-analyze'

const auth = (over: Partial<AuthContext> = {}): AuthContext => ({
  repId: 'rep-1',
  orgId: 'org-1',
  orgName: 'Org',
  organizationRole: 'MEMBER',
  teamMemberships: [],
  managedTeamIds: [],
  memberTeamIds: [],
  capabilities: new Set(),
  isOwner: false,
  isAdmin: false,
  isManager: false,
  isMember: true,
  ...over,
})

const profile = (id: string, over: Partial<Profile> = {}): Profile => ({
  id,
  repId: 'rep-owner',
  organizationId: 'org-1',
  platform: 'linkedin',
  label: id,
  profileUrl: null,
  headline: null,
  cvPath: null,
  createdAt: '2026-01-01T00:00:00Z',
  ...over,
})

const executable = (profileId: string, id: string) => ({ id, profileId, access: 'primary' as const })

/** A query-builder stub that answers every chain with the same row set. */
function mockClient(rows: Array<Record<string, unknown>>) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    order: () => chain,
    range: () => Promise.resolve({ data: rows, error: null }),
    limit: () => Promise.resolve({ data: rows, error: null }),
  }
  return { from: () => chain }
}

const identityRow = (id: string, profileId: string, channel = 'linkedin') => ({
  id,
  profile_id: profileId,
  channel,
  status: 'active',
})

beforeEach(() => {
  mocks.executable.mockReset()
  mocks.policy.mockReset()
  mocks.policy.mockResolvedValue({ timezone: 'UTC', dailyResetTime: '00:00' })
})

describe('analysis eligibility contract', () => {
  it('OWNER and ADMIN may analyse with every organization profile', async () => {
    for (const over of [{ isOwner: true, organizationRole: 'OWNER' as const }, { isAdmin: true, organizationRole: 'ADMIN' as const }]) {
      const eligibility = await analysisEligibility({} as never, auth(over))
      expect(eligibility.scope).toBe('org')
      expect(eligibility.profileIds).toBeNull()
      expect(isAnalysisEligibleProfile(eligibility, 'any-org-profile')).toBe(true)
    }
  })

  it('a REP is limited to the canonical executable scope', async () => {
    mocks.executable.mockResolvedValue([executable('p-mine', 'id-mine'), executable('p-covered', 'id-covered')])
    const eligibility = await analysisEligibility({} as never, auth())
    expect(eligibility.scope).toBe('assigned')
    expect(eligibility.profileIds?.sort()).toEqual(['p-covered', 'p-mine'])
    expect(eligibility.identityIds?.sort()).toEqual(['id-covered', 'id-mine'])
    expect(isAnalysisEligibleProfile(eligibility, 'p-mine')).toBe(true)
    expect(isAnalysisEligibleProfile(eligibility, 'p-someone-else')).toBe(false)
    expect(isAnalysisEligibleProfile(eligibility, null)).toBe(false)
  })

  it('a MANAGER never receives an organization profile they hold no seat on', async () => {
    mocks.executable.mockResolvedValue([executable('p-mine', 'id-mine')])
    const eligibility = await analysisEligibility({} as never, auth({ isManager: true, organizationRole: 'MANAGER' }))
    expect(eligibility.scope).toBe('assigned')
    expect(eligibility.profileIds).toEqual(['p-mine'])
  })

  it('the selector loader returns only eligible, non-archived profiles with their identities', async () => {
    mocks.executable.mockResolvedValue([executable('p-mine', 'id-mine')])
    const store = {
      getSupabaseClient: () => mockClient([identityRow('id-mine', 'p-mine')]) as never,
      listProfilesByIds: vi.fn().mockResolvedValue([
        profile('p-mine'),
        profile('p-archived', { archivedAt: '2026-01-01T00:00:00Z' }),
      ]),
      listAllProfiles: vi.fn(),
    }
    const eligibility = await analysisEligibility(store.getSupabaseClient(), auth())
    const rows = await listAnalysisEligibleProfiles(store, auth(), eligibility)
    expect(rows.map((row) => row.profile.id)).toEqual(['p-mine'])
    expect(rows[0].identities).toEqual([{ id: 'id-mine', channel: 'linkedin' }])
    expect(rows[0].channels).toEqual(['linkedin'])
  })

  it('org scope loads every active profile with its identities', async () => {
    const store = {
      getSupabaseClient: () =>
        mockClient([identityRow('id-aneeb', 'p-aneeb'), identityRow('id-fiza', 'p-fiza')]) as never,
      listProfilesByIds: vi.fn(),
      listAllProfiles: vi.fn().mockResolvedValue([
        profile('p-aneeb', { displayName: 'Aneeb' }),
        profile('p-fiza', { displayName: 'Fiza' }),
      ]),
    }
    const eligibility = await analysisEligibility(store.getSupabaseClient(), auth({ isAdmin: true }))
    const rows = await listAnalysisEligibleProfiles(store, auth({ isAdmin: true }), eligibility)
    expect(rows.map((row) => row.profile.id)).toEqual(['p-aneeb', 'p-fiza'])
    expect(rows.map((row) => row.identities[0].id)).toEqual(['id-aneeb', 'id-fiza'])
  })
})

describe('selector and analyze endpoint agree', () => {
  it('a profile the selector offers is accepted by resolveAnalysisSender', async () => {
    mocks.executable.mockResolvedValue([executable('p-aneeb', 'id-aneeb')])
    const store = {
      getSupabaseClient: () => mockClient([identityRow('id-aneeb', 'p-aneeb')]) as never,
      listProfilesByIds: vi.fn().mockResolvedValue([profile('p-aneeb')]),
      listAllProfiles: vi.fn(),
    }
    const eligibility = await analysisEligibility(store.getSupabaseClient(), auth())
    const offered = await listAnalysisEligibleProfiles(store, auth(), eligibility)
    expect(offered.map((row) => row.profile.id)).toEqual(['p-aneeb'])

    const candidates = offered.map((row) => ({
      profileId: row.profile.id,
      platform: row.profile.platform,
      identities: row.identities,
    }))
    const selected = resolveAnalysisSender({
      requestedProfileId: 'p-aneeb',
      requestedIdentityId: 'id-aneeb',
      candidates,
    })
    expect(selected.error).toBeNull()
    expect(selected.sender?.profileId).toBe('p-aneeb')
  })
})

// ── Sender ranking UI ────────────────────────────────────────────────────────

function analysis(overrides: Partial<AnalysisState> = {}): AnalysisState {
  return {
    extracted: {
      name: 'Atai Barkai',
      title: 'CEO',
      company: 'CopilotKit',
      url: 'https://www.linkedin.com/in/ataibarkai',
      signalType: 1,
      signalEvidence: 'CEO at CopilotKit',
      verbatimQuote: 'CEO at CopilotKit',
      tags: ['AWS'],
    },
    score: {
      total: 60,
      displayScore: 6,
      label: 'Maybe',
      qualification: 'maybe',
      reasons: [],
      watchOut: [],
      dimensions: [],
      missingInfo: [],
    },
    inputStatus: null,
    inputHeadline: null,
    extractionCompleteness: { score: 90, missingFields: [] },
    canonical: { intelligence: { relationship: 'POTENTIAL_BUYER' }, rawSource: { sourceType: 'linkedin_profile' } },
    bestSender: null,
    bestSenderProof: [],
    connectionNote: '',
    charCount: 0,
    maxChars: 300,
    quality: { passed: true, failures: [], wasRepaired: false },
    strategy: { whyConnect: '', relevantObservation: '', forbidden: [], candidateAngles: [] },
    alternativeSenders: [],
    senderRankings: [],
    senderComparisonReady: null,
    selectedProfileId: 'p-aneeb',
    selectedProfileName: 'Aneeb',
    selectedProfileKnowledgeReady: true,
    selectedProfileKnowledgeGap: [],
    decisionFallback: false,
    decisionProvider: null,
    decisionModel: null,
    extractionFallback: false,
    draftFailed: false,
    demoMode: false,
    qualification: {} as AnalysisState['qualification'],
    revenue: null,
    decision: {},
    ...overrides,
  } as AnalysisState
}

function render(node: ReactElement) {
  return renderToStaticMarkup(node)
}

describe('sender ranking actions', () => {
  const baseProps = (result: AnalysisState): ProspectResultProps => ({
    result,
    profileName: 'Aneeb',
    rawInput: '',
    canSaveLead: true,
    showDetails: false,
    showSource: false,
    activeSenderId: 'p-aneeb',
    onPrimaryAction: () => {},
    onReanalyze: () => {},
    onTryAnotherAngle: () => {},
    onToggleDetails: () => {},
    onToggleSource: () => {},
    onSenderChange: () => {},
  })

  it('offers an action only for a profile the actor may analyse with', () => {
    const html = render(
      createElement(ProspectResult, baseProps(analysis({
        senderRankings: [
          { senderId: 'p-aneeb', name: 'Aneeb', role: null, profileMatch: 80, reasons: [], accessibleToRep: true, holders: [] },
          { senderId: 'p-fiza', name: 'Fiza', role: null, profileMatch: 40, reasons: [], accessibleToRep: false, holders: ['Fiza'] },
        ],
      }))),
    )
    // The held profile is named, but it is never presented as a "Use" action.
    expect(html).toContain('Held by Fiza')
    expect(html).not.toContain('Use Fiza')
    expect(html).toContain('data-testid="sender-section"')
  })

  it('names the profile the analysis actually used', () => {
    const html = render(createElement(ProspectResult, baseProps(analysis())))
    expect(html).toContain('Analyzed using')
    expect(html).toContain('Aneeb')
  })

  it('labels an incomplete profile with the missing fields, not an access error', () => {
    const html = render(
      createElement(ProspectResult, baseProps(analysis({
        selectedProfileKnowledgeReady: false,
        selectedProfileKnowledgeGap: ['skills', 'approved proof'],
        senderRankings: [
          { senderId: 'p-aneeb', name: 'Aneeb', role: null, profileMatch: 10, reasons: [], accessibleToRep: true, holders: [], knowledgeReady: false },
        ],
      }))),
    )
    expect(html).toContain('Profile data incomplete')
    expect(html).toContain('Match confidence is limited')
    expect(html).toContain('Review profile')
    expect(html).not.toContain('not available to you')
  })

  it('never presents a deterministic fallback as a provider recommendation', () => {
    const html = render(
      createElement(ProspectResult, baseProps(analysis({
        decisionFallback: true,
        decisionProvider: 'deterministic_fallback',
        extractionFallback: true,
      }))),
    )
    expect(html).toContain('AI provider unavailable')
    expect(html).toContain('deterministic fallback')
    expect(html).toContain('unverified')
    expect(html).toContain('not a provider-generated recommendation')
  })
})
