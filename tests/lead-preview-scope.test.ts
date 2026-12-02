/**
 * BUG-51 — the preview drawer must authorize with Lead 360 scope.
 *
 * A manager (or a covering rep) can see a teammate's follow-up in a list whose
 * scope is "all executable identities / managed owners". Opening the ROW used
 * to call `/api/leads/[id]/preview`, which authorized against the viewer's
 * ACTIVE WORKSPACE instead — a different, narrower rule — so it 404'd and the
 * drawer rendered "We couldn't load this section. Retry" while the name link
 * to the same record worked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const mocks = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  auth: vi.fn(),
  scope: vi.fn(),
  canOpen: vi.fn(),
  store: { getRepInfo: vi.fn(), getProfile: vi.fn() },
}))

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => ({
    from: () => {
      // A self-returning query builder; `maybeSingle` resolves the lead row.
      let builder: any
      builder = new Proxy(
        {},
        {
          get: (_target, prop) => {
            if (prop === 'maybeSingle') return async () => ({ data: mocks.row, error: null })
            if (prop === 'then') return (resolve: (v: unknown) => void) => resolve({ data: [], error: null, count: 0 })
            return () => builder
          },
        },
      )
      return builder
    },
  }),
}))
vi.mock('@/lib/store', () => ({ createScoutStore: async () => mocks.store }))
vi.mock('@/lib/auth/organization', () => ({ getAuthContext: mocks.auth }))
vi.mock('@/lib/operations/scope', () => ({
  resolveOperationalScope: mocks.scope,
  canOpenLead: mocks.canOpen,
}))

import { loadLeadPreview } from '@/lib/leads/preview'

function managerAuth() {
  return {
    repId: 'rep-manager',
    orgId: 'org-1',
    orgName: 'Org',
    organizationRole: 'MANAGER',
    teamMemberships: [],
    managedTeamIds: ['team-1'],
    memberTeamIds: [],
    capabilities: new Set(['MANAGE_TEAM_TARGETS']),
    isOwner: false,
    isAdmin: false,
    isManager: true,
    isMember: false,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.row = {
    id: 'lead-1',
    organization_id: 'org-1',
    owner_rep_id: 'rep-teammate',
    company: 'Acme',
    contact_name: 'Ali',
    contact_title: 'CTO',
    score: 42,
    verdict: 'send',
    status: 'followed_up',
    direction: 'outbound',
    sender_profile_id: 'profile-x',
    revenue_identity_id: 'identity-teammate',
    connection_accepted_at: null,
    archived: false,
    created_at: '2026-12-01T00:00:00.000Z',
    buyerIntent: null,
  }
  mocks.auth.mockResolvedValue(managerAuth())
  mocks.scope.mockResolvedValue({ mode: 'team', orgId: 'org-1', actorRepId: 'rep-manager', repIds: ['rep-manager', 'rep-teammate'] })
  mocks.canOpen.mockReturnValue(true)
  mocks.store.getRepInfo.mockResolvedValue({ id: 'rep-teammate', name: 'Teammate' })
  mocks.store.getProfile.mockResolvedValue({ id: 'profile-x', displayName: 'Aneeb' })
})

describe('lead preview scope parity (BUG-51)', () => {
  it('authorizes a teammate-owned lead the list already showed', async () => {
    const preview = await loadLeadPreview('lead-1')
    expect(preview).not.toBeNull()
    expect(preview?.company).toBe('Acme')
    expect(mocks.canOpen).toHaveBeenCalledTimes(1)
  })

  it('still refuses a lead outside the viewer’s scope', async () => {
    mocks.canOpen.mockReturnValue(false)
    expect(await loadLeadPreview('lead-1')).toBeNull()
  })

  it('no longer authorizes against the viewer’s active workspace', () => {
    const source = readFileSync('src/lib/leads/preview.ts', 'utf8')
    expect(source).toContain('resolveOperationalScope')
    expect(source).toContain('canOpenLead')
    expect(source).not.toContain('resolveActiveWorkspace')
    expect(source).not.toMatch(/\bownedByRep\b|\binWorkspace\b/)
  })
})
