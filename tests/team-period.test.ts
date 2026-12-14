import { describe, expect, it } from 'vitest'
import { resolveTeamPeriod, TEAM_PERIOD_OPTIONS } from '@/lib/team/team-period'
import type { OperatingPolicy } from '@/lib/org-clock'

const policy: OperatingPolicy = {
  timezone: 'Asia/Karachi',
  dailyResetTime: '00:00',
  workdayStart: '09:00',
  workdayEnd: '18:00',
  workingDays: [1, 2, 3, 4, 5],
  holidays: [],
} as OperatingPolicy

// Monday 2026-12-14, 12:00 local
const now = new Date('2026-12-14T07:00:00Z')

describe('TEAM_PERIOD', () => {
  it('today is a single-day current period', () => {
    const period = resolveTeamPeriod({ period: 'today' }, policy, now)
    expect(period.start).toBe('2026-12-14')
    expect(period.end).toBe('2026-12-14')
    expect(period.isCurrent).toBe(true)
  })

  it('yesterday is the prior day and not current', () => {
    const period = resolveTeamPeriod({ period: 'yesterday' }, policy, now)
    expect(period.start).toBe('2026-12-13')
    expect(period.end).toBe('2026-12-13')
    expect(period.isCurrent).toBe(false)
  })

  it('this week runs Monday to today', () => {
    const period = resolveTeamPeriod({ period: 'week' }, policy, now)
    expect(period.start).toBe('2026-12-14')
    expect(period.end).toBe('2026-12-14')
  })

  it('last week is the prior Monday–Sunday', () => {
    const period = resolveTeamPeriod({ period: 'last_week' }, policy, now)
    expect(period.start).toBe('2026-12-07')
    expect(period.end).toBe('2026-12-13')
    expect(period.isCurrent).toBe(false)
  })

  it('this month runs the 1st to today', () => {
    const period = resolveTeamPeriod({ period: 'month' }, policy, now)
    expect(period.start).toBe('2026-12-01')
    expect(period.end).toBe('2026-12-14')
  })

  it('last month is the prior month', () => {
    const period = resolveTeamPeriod({ period: 'last_month' }, policy, now)
    expect(period.start).toBe('2026-11-01')
    expect(period.end).toBe('2026-11-30')
  })

  it('custom clamps an inverted range and falls back to today', () => {
    const period = resolveTeamPeriod({ period: 'custom', from: '2026-12-10', to: '2026-12-05' }, policy, now)
    expect(period.start).toBe('2026-12-05')
    expect(period.end).toBe('2026-12-10')
    const fallback = resolveTeamPeriod({ period: 'custom' }, policy, now)
    expect(fallback.start).toBe('2026-12-14')
    expect(fallback.end).toBe('2026-12-14')
  })

  it('an unknown period falls back to a custom single day, never a crash', () => {
    const period = resolveTeamPeriod({ period: 'nonsense' }, policy, now)
    expect(period.key).toBe('custom')
    expect(period.start).toBe('2026-12-14')
  })

  it('every option resolves', () => {
    for (const option of TEAM_PERIOD_OPTIONS) {
      if (option.value === 'custom') continue
      const period = resolveTeamPeriod({ period: option.value }, policy, now)
      expect(period.start <= period.end).toBe(true)
      expect(period.businessDate).toBe(period.end)
    }
  })
})
