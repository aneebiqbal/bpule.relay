import { describe, expect, it } from 'vitest'
import {
  addCalendarDays,
  resolveOwnerTodayRange,
  resolveOwnerTodaySnapshotDate,
} from '@/lib/team/owner-today-range'

describe('owner Today snapshot date', () => {
  it('yesterday moves the snapshot to the prior calendar day', () => {
    expect(resolveOwnerTodaySnapshotDate('yesterday', '2026-12-19')).toBe('2026-12-18')
  })

  it('today/week/month leave the snapshot to the live day', () => {
    expect(resolveOwnerTodaySnapshotDate('today', '2026-12-19')).toBeUndefined()
    expect(resolveOwnerTodaySnapshotDate('week', '2026-12-19')).toBeUndefined()
    expect(resolveOwnerTodaySnapshotDate('month', '2026-12-19')).toBeUndefined()
  })

  it('an explicit calendar selection wins over the range label', () => {
    expect(resolveOwnerTodaySnapshotDate('yesterday', '2026-12-19', '2026-12-01')).toBe('2026-12-01')
    expect(resolveOwnerTodaySnapshotDate('today', '2026-12-19', 'not-a-date')).toBeUndefined()
  })

  it('falls back to today for an unknown range value', () => {
    expect(resolveOwnerTodayRange('nonsense')).toBe('today')
  })

  it('calendar arithmetic crosses month and year boundaries', () => {
    expect(addCalendarDays('2026-12-19', -19)).toBe('2026-11-30')
    expect(addCalendarDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addCalendarDays('2026-01-01', -1)).toBe('2025-12-31')
  })
})
