import { describe, expect, it } from 'vitest'
import { DEFAULT_POLICY, type OperatingPolicy } from '@/lib/org-clock'
import { assembleTargets, workingDaysForWindow } from '@/lib/operations/targets'

const POLICY: OperatingPolicy = { ...DEFAULT_POLICY, timezone: 'Asia/Karachi', workingDays: [1, 2, 3, 4, 5], cutoverDate: '2026-12-03' }

describe('workingDaysForWindow', () => {
  it('counts only eligible working days and clamps to the policy cutover', () => {
    // 30-day window ending on a Sunday; the org only began operating Dec 3.
    const window = { start: '2026-11-13T00:00:00.000Z', end: '2026-12-13T00:00:00.000Z' }
    expect(workingDaysForWindow(POLICY, window)).toBe(7) // Dec 3,4,7,8,9,10,11
  })

  it('never counts a declared holiday, even on a weekday', () => {
    const withHoliday: OperatingPolicy = { ...POLICY, holidays: [{ date: '2026-12-04' }] }
    const window = { start: '2026-11-13T00:00:00.000Z', end: '2026-12-13T00:00:00.000Z' }
    expect(workingDaysForWindow(withHoliday, window)).toBe(6)
  })

  it('is zero when the whole window predates the cutover', () => {
    expect(workingDaysForWindow(POLICY, { start: '2026-11-01T00:00:00.000Z', end: '2026-12-01T00:00:00.000Z' })).toBe(0)
  })
})

describe('assembleTargets working-day factor', () => {
  const base = {
    period: 'MONTH' as const,
    elapsedShare: 1,
    reps: [{ id: 'rep-1', name: 'Rep One' }],
    teams: [],
    dailyTargets: [{ rep_id: 'rep-1', activity_type: 'connection_request', target_count: 50 }],
    events: [],
  }

  it('derives the goal from the supplied eligible working days', () => {
    const rows = assembleTargets({ ...base, workingDays: 7 })
    expect(rows.reps[0].cells.find((c) => c.type === 'CONNECTIONS')).toMatchObject({ goal: 350, derived: true })
  })

  it('falls back to the period constant when no policy-derived count is supplied', () => {
    const rows = assembleTargets(base)
    expect(rows.reps[0].cells.find((c) => c.type === 'CONNECTIONS')?.goal).toBe(1100)
  })
})
