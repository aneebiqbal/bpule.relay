/**
 * Aggregate org-level daily populations across a reporting window (V7 dashboards).
 * Sums counts; does not average percentages.
 */

export interface PeriodDayPopulation {
  tracked: number
  requirement: number
  assigned: number
  unallocated: number
  completed: number
  isWorkingDay: boolean
  missing: boolean
}

export interface PeriodTotals {
  tracked: number
  requirement: number
  assigned: number
  unallocated: number
  completed: number
  remaining: number
  workingDays: number
  missingDays: number
  dayCount: number
}

export function aggregatePeriodDays(days: PeriodDayPopulation[]): PeriodTotals {
  let tracked = 0
  let requirement = 0
  let assigned = 0
  let unallocated = 0
  let completed = 0
  let workingDays = 0
  let missingDays = 0

  for (const day of days) {
    tracked += day.tracked
    requirement += day.requirement
    assigned += day.assigned
    unallocated += day.unallocated
    completed += day.completed
    if (day.isWorkingDay) workingDays += 1
    if (day.missing) missingDays += 1
  }

  return {
    tracked,
    requirement,
    assigned,
    unallocated,
    completed,
    remaining: Math.max(0, assigned - completed),
    workingDays,
    missingDays,
    dayCount: days.length,
  }
}