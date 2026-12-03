/**
 * Pure helpers for the V7 daily execution matrix (per-rep × per-day cells).
 */

export type DayMatrixCellStatus = 'off' | 'empty' | 'partial' | 'met' | 'over'

export interface DayMatrixCell {
  date: string
  credited: number
  allocated: number
  isWorkingDay: boolean
  missing: boolean
  status: DayMatrixCellStatus
}

export interface DayMatrixRow {
  repId: string
  repName: string
  cells: DayMatrixCell[]
  totalCredited: number
  totalAllocated: number
}

export interface DayMatrixSummary {
  totalCredited: number
  totalAllocated: number
  cellCount: number
  byStatus: Record<DayMatrixCellStatus, number>
}

export function buildDayMatrixCell(input: {
  date: string
  credited: number
  allocated: number
  isWorkingDay: boolean
  missing: boolean
}): DayMatrixCell {
  const { date, credited, allocated, isWorkingDay, missing } = input

  let status: DayMatrixCellStatus

  if (!isWorkingDay) {
    status = 'off'
  } else if (missing) {
    status = 'empty'
  } else if (allocated === 0 && credited === 0) {
    status = 'empty'
  } else if (allocated === 0 && credited > 0) {
    status = 'over'
  } else if (credited >= allocated) {
    status = 'met'
  } else if (credited > 0) {
    status = 'partial'
  } else {
    status = 'empty'
  }

  return {
    date,
    credited,
    allocated,
    isWorkingDay,
    missing,
    status,
  }
}

export function summarizeMatrix(rows: DayMatrixRow[]): DayMatrixSummary {
  const byStatus: Record<DayMatrixCellStatus, number> = {
    off: 0,
    empty: 0,
    partial: 0,
    met: 0,
    over: 0,
  }

  let totalCredited = 0
  let totalAllocated = 0
  let cellCount = 0

  for (const row of rows) {
    for (const cell of row.cells) {
      cellCount += 1
      byStatus[cell.status] += 1
      totalCredited += cell.credited
      totalAllocated += cell.allocated
    }
  }

  return {
    totalCredited,
    totalAllocated,
    cellCount,
    byStatus,
  }
}