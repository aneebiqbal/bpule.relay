/**
 * ACCT-S1 — the manual activity endpoint must not be a self-credit hole.
 *
 * `record_activity_event` treats a NULL `p_source_event_id` as not dedupeable
 * and still increments, so an optional reference let any authenticated rep
 * replay the same request and inflate their own completed count.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  assigned: vi.fn(),
  user: {
    rep: { id: 'rep-1' },
    organization: { id: 'org-1' },
  },
}))

vi.mock('@/lib/auth/current', () => ({ getCurrentUser: async () => mocks.user }))
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { channel: 'linkedin' }, error: null }) }) }),
    }),
    rpc: mocks.rpc,
  }),
}))
vi.mock('@/lib/auth/workspace', () => ({
  isRevenueIdentityAssignedToRep: mocks.assigned,
}))
vi.mock('@/lib/org-clock/load', () => ({ businessDateForOrg: async () => '2026-12-03' }))
vi.mock('@/lib/execution/activity-catalog', () => {
  class CanonicalActivityResolver {
    constructor(_catalog: unknown) {}
    channelForIdentity() {
      return { id: 'linkedin' }
    }
    resolve() {
      return { status: 'resolved', key: 'dm', label: 'Message' }
    }
    resolveActivityCountingPolicy() {
      return { evidencePolicy: 'internal_record' }
    }
  }
  return { CanonicalActivityResolver, loadActivityCatalog: vi.fn().mockResolvedValue([]) }
})

import { POST } from '@/app/api/accountability/event/route'

function post(body: Record<string, unknown>) {
  return new Request('http://localhost/api/accountability/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.assigned.mockResolvedValue(true)
  mocks.rpc.mockResolvedValue({
    data: [{ record_activity_event: { recorded: true, reason: null, completed_count: 1, target_count: 10 } }],
    error: null,
  })
})

describe('accountability event evidence (ACCT-S1)', () => {
  it('rejects a request with no evidence reference, without crediting', async () => {
    const response = await POST(post({ revenueIdentityId: 'id-1', activityType: 'dm' }) as never)
    expect(response.status).toBe(400)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('rejects a blank evidence reference', async () => {
    const response = await POST(post({ revenueIdentityId: 'id-1', activityType: 'dm', sourceEventId: '   ' }) as never)
    expect(response.status).toBe(400)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('credits when a stable reference is supplied', async () => {
    const response = await POST(post({
      revenueIdentityId: 'id-1',
      activityType: 'dm',
      sourceEventId: 'activity:dm:lead-1:2026-12-03',
    }) as never)
    expect(response.status).toBe(200)
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject({
      p_identity_id: 'id-1',
      p_activity_type: 'dm',
      p_source_event_id: 'activity:dm:lead-1:2026-12-03',
    })
  })
})
