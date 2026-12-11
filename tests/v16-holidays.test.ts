/**
 * Organization holidays.
 *
 *   * the policy carries the canonical `organizations.holidays` closures;
 *   * a holiday is a non-working day for the whole team and is skipped by
 *     `nextOperatingDay`;
 *   * the operating-policy route is the writer and persists them back to
 *     `organizations.holidays`, rejecting malformed or duplicate dates.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isOrgWorkingDay,
  nextOperatingDay,
  normalizeHolidays,
  normalizePolicy,
  validatePolicyInput,
} from '@/lib/org-clock'
import { invalidateOperatingPolicy, loadOperatingPolicy } from '@/lib/org-clock/load'
import { createFakeSupabase } from './helpers/fake-supabase'
import type { DbClient } from '@/lib/db/types'
import type { NextRequest } from 'next/server'

const ORG = 'org-holidays'
const POLICY_ROW = {
  organization_id: ORG,
  timezone: 'Asia/Karachi',
  workday_start: '09:00:00',
  workday_end: '18:00:00',
  working_days: [1, 2, 3, 4, 5],
  daily_reset_time: '00:00:00',
  warning_thresholds: {
    riskStartPct: 25,
    riskPaceRatio: 0.8,
    criticalStartPct: 75,
    criticalPaceRatio: 0.6,
    finalStartPct: 90,
  },
  target_pack: [],
  cutover_date: '2026-01-01',
}

describe('holiday normalization', () => {
  it('keeps valid dates, drops junk and duplicates, and sorts chronologically', () => {
    const holidays = normalizeHolidays([
      { date: '2026-12-26', label: 'Boxing Day' },
      { date: '2026-12-25', label: 'Christmas' },
      { date: '2026-12-25', label: 'duplicate' },
      { date: '25-12-2026' },
      null,
      { date: '2026-12-27', label: '  ' },
    ])
    expect(holidays).toEqual([
      { date: '2026-12-25', label: 'Christmas' },
      { date: '2026-12-26', label: 'Boxing Day' },
      { date: '2026-12-27' },
    ])
  })

  it('validates the admin payload', () => {
    expect(validatePolicyInput({ holidays: [] })).toBeNull()
    expect(validatePolicyInput({ holidays: [{ date: '2026-12-25' }] })).toBeNull()
    expect(validatePolicyInput({ holidays: 'nope' })).toMatch(/list/i)
    expect(validatePolicyInput({ holidays: [{ date: '25-12-2026' }] })).toMatch(/YYYY-MM-DD/)
    expect(validatePolicyInput({ holidays: [{ date: '2026-12-25' }, { date: '2026-12-25' }] })).toMatch(/duplicate/i)
  })
})

describe('holidays affect the working-day calculation', () => {
  const policy = normalizePolicy({
    organizationId: ORG,
    timezone: 'Asia/Karachi',
    workingDays: [1, 2, 3, 4, 5],
    holidays: [{ date: '2026-10-30', label: 'Closure' }],
  })

  it('a weekday holiday is not a working day; adjacent days are unaffected', () => {
    expect(isOrgWorkingDay(policy, '2026-10-30')).toBe(false) // Friday, declared closure
    expect(isOrgWorkingDay(policy, '2026-10-29')).toBe(true) // Thursday
    expect(isOrgWorkingDay(policy, '2026-11-02')).toBe(true) // Monday
    expect(isOrgWorkingDay(policy, '2026-10-31')).toBe(false) // Saturday, always off
  })

  it('nextOperatingDay skips a holiday', () => {
    expect(nextOperatingDay(policy, '2026-10-29')).toBe('2026-11-02')
    expect(nextOperatingDay(policy, '2026-10-30')).toBe('2026-11-02')
    const mondayClosed = normalizePolicy({
      organizationId: ORG,
      timezone: 'Asia/Karachi',
      workingDays: [1, 2, 3, 4, 5],
      holidays: [{ date: '2026-11-02' }],
    })
    expect(nextOperatingDay(mondayClosed, '2026-10-30')).toBe('2026-11-03')
  })
})

describe('loadOperatingPolicy merges organizations.holidays', () => {
  beforeEach(() => invalidateOperatingPolicy())

  it('reads holidays from the policy-row path', async () => {
    const fake = createFakeSupabase({
      organization_operating_policy: [POLICY_ROW],
      organizations: [
        { id: ORG, name: 'Org', holidays: [{ date: '2026-12-25', label: 'Christmas' }] },
      ],
    })

    const policy = await loadOperatingPolicy(ORG, fake.client as unknown as DbClient)

    expect(policy.workingDays).toEqual([1, 2, 3, 4, 5])
    expect(policy.holidays).toEqual([{ date: '2026-12-25', label: 'Christmas' }])
  })

  it('reads holidays when the policy table is absent (organizations fallback)', async () => {
    const fallbackOrg = 'org-holidays-fallback'
    const fake = createFakeSupabase({
      organizations: [
        { id: fallbackOrg, name: 'Org', timezone: 'Asia/Karachi', working_days: [1, 2, 3, 4, 5], holidays: [{ date: '2026-12-25' }] },
      ],
    })

    const policy = await loadOperatingPolicy(fallbackOrg, fake.client as unknown as DbClient)

    expect(policy.holidays).toEqual([{ date: '2026-12-25' }])
  })
})

// ── Route writer ────────────────────────────────────────────────────────────

const serverMock = vi.hoisted(() => ({ client: null as unknown }))
const authMock = vi.hoisted(() => ({ auth: vi.fn() }))

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => serverMock.client,
}))
vi.mock('@/lib/auth/organization', () => ({
  getAuthContext: authMock.auth,
}))

import { PATCH } from '@/app/api/admin/operating-policy/route'

function routeStub(initialHolidays: Array<{ date: string; label?: string }>) {
  const state: {
    holidays: Array<{ date: string; label?: string }>
    policyRow: Record<string, unknown>
  } = {
    holidays: initialHolidays,
    policyRow: { ...POLICY_ROW },
  }
  const client = {
    from(table: string) {
      if (table === 'organization_operating_policy') {
        return {
          // The route's upsert path.
          upsert: (row: Record<string, unknown>) => ({
            select: () => ({
              single: async () => ({ data: { ...state.policyRow, ...row }, error: null }),
            }),
          }),
          // The loader's read path (`select('*').eq(...).maybeSingle()`).
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: state.policyRow, error: null }),
            }),
          }),
        }
      }
      if (table === 'organizations') {
        return {
          update: (patch: Record<string, unknown>) => ({
            eq: async () => {
              state.holidays = patch.holidays as Array<{ date: string; label?: string }>
              return { error: null }
            },
          }),
          // `loadHolidays`: `select('holidays').eq(...).maybeSingle()`.
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { holidays: state.holidays }, error: null }),
            }),
          }),
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
  }
  return { state, client }
}

function request(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest
}

describe('PATCH /api/admin/operating-policy holidays', () => {
  beforeEach(() => {
    invalidateOperatingPolicy(ORG)
    authMock.auth.mockResolvedValue({ orgId: ORG, isAdmin: true })
  })

  it('persists holidays to organizations.holidays and returns them', async () => {
    const { state, client } = routeStub([])
    serverMock.client = client

    const res = await PATCH(
      request({ holidays: [{ date: '2026-12-25', label: 'Christmas' }] }),
    )

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.policy.holidays).toEqual([{ date: '2026-12-25', label: 'Christmas' }])
    expect(state.holidays).toEqual([{ date: '2026-12-25', label: 'Christmas' }])
  })

  it('rejects a malformed date without writing', async () => {
    const { state, client } = routeStub([])
    serverMock.client = client

    const res = await PATCH(request({ holidays: [{ date: '25-12-2026' }] }))

    expect(res.status).toBe(400)
    expect(state.holidays).toEqual([])
  })

  it('leaves stored holidays untouched when the request omits them', async () => {
    const { state, client } = routeStub([{ date: '2026-12-25', label: 'Christmas' }])
    serverMock.client = client

    const res = await PATCH(request({ workdayStart: '10:00' }))

    expect(res.status).toBe(200)
    expect(state.holidays).toEqual([{ date: '2026-12-25', label: 'Christmas' }])
  })
})
