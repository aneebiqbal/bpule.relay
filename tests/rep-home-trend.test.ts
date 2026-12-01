import { describe, expect, it } from 'vitest'
import { deriveWindows } from '@/components/rep/rep-home-trend'

describe('RepHomeTrend derived windows', () => {
  it('derives weekly and monthly goals from the daily target × working days', () => {
    expect(
      deriveWindows({
        dailyDone: 5,
        dailyTarget: 10,
        weeklyDone: 30,
        weeklyWorkingDays: 4,
        monthlyDone: 90,
        monthlyWorkingDays: 12,
      }),
    ).toEqual({ weeklyDone: 30, weeklyTarget: 40, monthlyDone: 90, monthlyTarget: 120 })
  })

  it('has no weekly or monthly goal without a daily target', () => {
    expect(
      deriveWindows({
        dailyDone: 0,
        dailyTarget: 0,
        weeklyDone: 0,
        weeklyWorkingDays: 4,
        monthlyDone: 0,
        monthlyWorkingDays: 12,
      }),
    ).toEqual({ weeklyDone: 0, weeklyTarget: null, monthlyDone: 0, monthlyTarget: null })
  })

  it('returns nulls when no windows were computed', () => {
    expect(deriveWindows(null)).toEqual({
      weeklyDone: null,
      weeklyTarget: null,
      monthlyDone: null,
      monthlyTarget: null,
    })
  })
})
