import { describe, expect, it } from 'vitest'
import { buildDayMatrixCell, summarizeMatrix } from '@/lib/reporting/day-matrix'
import { parseReportingPeriod, periodDays } from '@/lib/reporting/period'

describe('V7 execution matrix contracts', () => {
  it('period last_7 yields seven inclusive days ending on business today', () => {
    const period = parseReportingPeriod({ period: 'last_7' }, '2026-12-03')
    expect(periodDays(period)).toEqual([
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
    ])
  })

  it('does not treat unallocated credited work as a personal failure', () => {
    const cell = buildDayMatrixCell({
      date: '2026-12-03',
      credited: 4,
      allocated: 0,
      isWorkingDay: true,
      missing: false,
    })
    expect(cell.status).toBe('over')
  })

  it('marks non-working days as off even with zero credit', () => {
    const cell = buildDayMatrixCell({
      date: '2026-12-06',
      credited: 0,
      allocated: 5,
      isWorkingDay: false,
      missing: false,
    })
    expect(cell.status).toBe('off')
  })

  it('summarizeMatrix totals credited and allocated across rows', () => {
    const summary = summarizeMatrix([
      {
        repId: 'a',
        repName: 'A',
        totalCredited: 3,
        totalAllocated: 5,
        cells: [
          buildDayMatrixCell({ date: '2026-12-01', credited: 1, allocated: 2, isWorkingDay: true, missing: false }),
          buildDayMatrixCell({ date: '2026-12-02', credited: 2, allocated: 3, isWorkingDay: true, missing: false }),
        ],
      },
    ])
    expect(summary.totalCredited).toBe(3)
    expect(summary.totalAllocated).toBe(5)
    expect(summary.byStatus.partial).toBe(2)
  })
})
