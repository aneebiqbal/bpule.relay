/**
 * BUG-51 — an authorized, existing lead must always open.
 *
 * The lead detail page used to load the rep's entire owned queue (`getQueue`)
 * just to read `dailyLimit` / `todaySends`. When that heavy read failed, the
 * whole page fell through to the generic "Relay hit a problem… Try again"
 * boundary even though the lead was authorized and present. These tests drive
 * the real page loader with failing decorative reads.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

const mocks = vi.hoisted(() => ({
  store: {
    getLead: vi.fn(),
    listProfiles: vi.fn(),
    getQueue: vi.fn(),
    getSendSummary: vi.fn(),
    getRepInfo: vi.fn(),
    listProfilesByIds: vi.fn(),
    getSupabaseClient: vi.fn(),
  },
  auth: vi.fn(),
  scope: vi.fn(),
}))

vi.mock('@/lib/store', () => ({ createScoutStore: async () => mocks.store }))
vi.mock('@/lib/auth/organization', () => ({ getAuthContext: mocks.auth }))
vi.mock('@/lib/operations/scope', () => ({
  resolveOperationalScope: mocks.scope,
  canOpenLead: () => true,
}))

import LeadPage from '@/app/(app)/leads/[id]/page'

const LEAD = {
  id: 'lead-1',
  organizationId: 'org-1',
  ownerRepId: 'rep-1',
  senderProfileId: null,
  company: 'Acme',
  status: 'contacted',
  messages: [],
}

function memberAuth() {
  return {
    repId: 'rep-1',
    orgId: 'org-1',
    orgName: 'Org',
    organizationRole: 'MEMBER',
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set(['VIEW_OWN_WORK']),
    isOwner: false,
    isAdmin: false,
    isManager: false,
    isMember: true,
  }
}

/** The page hands its data loader to the client workspace inside <Suspense>. */
async function loadData(): Promise<unknown> {
  const element = (await LeadPage({
    params: Promise.resolve({ id: 'lead-1' }),
    searchParams: Promise.resolve({}),
  })) as ReactElement
  // The workspace is wrapped in a layout <div> (lifecycle actions sit beside it),
  // so locate the element carrying dataPromise rather than assuming a fixed depth.
  const visit = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return undefined
    const props = (node as ReactElement).props as Record<string, unknown> | undefined
    if (props && 'dataPromise' in props) return props.dataPromise
    const children = props?.children
    if (Array.isArray(children)) {
      for (const child of children) {
        const found = visit(child)
        if (found) return found
      }
    } else if (children) {
      return visit(children)
    }
    return undefined
  }
  return visit(element)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth.mockResolvedValue(memberAuth())
  mocks.scope.mockResolvedValue({ mode: 'own', orgId: 'org-1', actorRepId: 'rep-1', repIds: ['rep-1'] })
  mocks.store.getLead.mockResolvedValue(LEAD)
  mocks.store.listProfiles.mockResolvedValue([])
  mocks.store.getSendSummary.mockResolvedValue({ todaySends: 3, dailyLimit: 20 })
  mocks.store.getRepInfo.mockResolvedValue({ name: 'Rep One' })
  mocks.store.listProfilesByIds.mockResolvedValue([])
})

describe('lead detail resilience (BUG-51)', () => {
  it('loads the send counters without the heavy queue read', async () => {
    mocks.store.getQueue.mockRejectedValue(new Error('queue read failed'))
    const data = (await loadData()) as { dailyLimit: number; todaySends: number }

    expect(mocks.store.getQueue).not.toHaveBeenCalled()
    expect(mocks.store.getSendSummary).toHaveBeenCalledTimes(1)
    expect(data.dailyLimit).toBe(20)
    expect(data.todaySends).toBe(3)
  })

  it('still resolves an authorized lead when every decorative read fails', async () => {
    mocks.store.listProfiles.mockRejectedValue(new Error('profiles down'))
    mocks.store.getSendSummary.mockRejectedValue(new Error('counter down'))
    mocks.store.getRepInfo.mockRejectedValue(new Error('rep lookup down'))

    const data = (await loadData()) as { dailyLimit: number; todaySends: number; ownerName: string | null }
    expect(data.dailyLimit).toBe(0)
    expect(data.todaySends).toBe(0)
    expect(data.ownerName).toBeNull()
  })

  it('still 404s a lead that does not resolve, rather than showing a retry screen', async () => {
    mocks.store.getLead.mockResolvedValue(null)
    await expect(loadData()).rejects.toThrow()
  })
})
