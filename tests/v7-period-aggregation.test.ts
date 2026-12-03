import { describe, expect, it } from 'vitest'
import { aggregatePeriodDays, type PeriodDayPopulation } from '@/lib/reporting/period-totals'

function day(overrides: Partial<PeriodDayPopulation> = {}): PeriodDayPopulation {
  return {
    tracked: 0,
    requirement: 0,
    assigned: 0,
    unallocated: 0,
    completed: 0,
    isWorkingDay: true,
    missing: false,
    ...overrides,
  }
}

describe('aggregatePeriodDays', () => {
  it('returns zeros for an empty window', () => {
    expect(aggregatePeriodDays([])).toEqual({
      tracked: 0,
      requirement: 0,
      assigned: 0,
      unallocated: 0,
      completed: 0,
      remaining: 0,
      workingDays: 0,
      missingDays: 0,
      dayCount: 0,
    })
  })

  it('sums tracked, requirement, assigned, unallocated, and completed', () => {
    const totals = aggregatePeriodDays([
      day({ tracked: 20, requirement: 15, assigned: 12, unallocated: 8, completed: 10 }),
      day({ tracked: 10, requirement: 10, assigned: 6, unallocated: 4, completed: 4 }),
    ])
    expect(totals.tracked).toBe(30)
    expect(totals.requirement).toBe(25)
    expect(totals.assigned).toBe(18)
    expect(totals.unallocated).toBe(12)
    expect(totals.completed).toBe(14)
    expect(totals.dayCount).toBe(2)
  })

  it('sums daily unallocated instead of deriving from totals', () => {
    const totals = aggregatePeriodDays([
      day({ tracked: 100, assigned: 40, unallocated: 5 }),
      day({ tracked: 100, assigned: 30, unallocated: 70 }),
    ])
    expect(totals.unallocated).toBe(75)
    expect(totals.tracked - totals.assigned).toBe(130)
  })

  it('computes remaining as max(0, assigned - completed) over the window', () => {
    expect(
      aggregatePeriodDays([
        day({ assigned: 50, completed: 30 }),
        day({ assigned: 20, completed: 25 }),
      ]).remaining,
    ).toBe(15)
    expect(aggregatePeriodDays([day({ assigned: 5, completed: 20 })]).remaining).toBe(0)
  })

  it('counts working days and missing days', () => {
    const totals = aggregatePeriodDays([
      day({ isWorkingDay: true, missing: false }),
      day({ isWorkingDay: false, missing: false }),
      day({ isWorkingDay: true, missing: true }),
    ])
    expect(totals.workingDays).toBe(2)
    expect(totals.missingDays).toBe(1)
  })
})