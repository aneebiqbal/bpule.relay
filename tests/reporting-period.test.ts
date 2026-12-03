import { describe, expect, it } from 'vitest'
import {
  parseReportingPeriod,
  periodDays,
  reportingHref,
  shiftPeriod,
} from '@/lib/reporting/period'
import { buildDayMatrixCell, summarizeMatrix, type DayMatrixRow } from '@/lib/reporting/day-matrix'

const BIZ = '2026-12-03'

describe('parseReportingPeriod', () => {
  it('resolves today', () => {
    const p = parseReportingPeriod({ period: 'today' }, BIZ)
    expect(p).toMatchObject({ preset: 'today', from: BIZ, to: BIZ, label: 'Today' })
  })

  it('resolves yesterday and two_days_ago', () => {
    expect(parseReportingPeriod({ period: 'yesterday' }, BIZ)).toMatchObject({
      preset: 'yesterday',
      from: '2026-12-02',
      to: '2026-12-02',
    })
    expect(parseReportingPeriod({ period: 'two_days_ago' }, BIZ)).toMatchObject({
      preset: 'two_days_ago',
      from: '2026-12-01',
      to: '2026-12-01',
    })
  })

  it('resolves last_3 and last_7 inclusive windows', () => {
    expect(parseReportingPeriod({ period: 'last_3' }, BIZ)).toMatchObject({
      preset: 'last_3',
      from: '2026-12-01',
      to: BIZ,
    })
    expect(parseReportingPeriod({ period: 'last_7' }, BIZ)).toMatchObject({
      preset: 'last_7',
      from: '2026-11-27',
      to: BIZ,
    })
    expect(periodDays(parseReportingPeriod({ period: 'last_7' }, BIZ))).toHaveLength(7)
    expect(periodDays(parseReportingPeriod({ period: 'last_3' }, BIZ))).toHaveLength(3)
  })

  it('parses custom and clamps from/to', () => {
    const swapped = parseReportingPeriod(
      { period: 'custom', from: '2026-12-10', to: '2026-12-01' },
      BIZ,
    )
    expect(swapped.from).toBe('2026-12-01')
    expect(swapped.to).toBe('2026-12-03')

    const future = parseReportingPeriod(
      { period: 'custom', from: '2026-11-01', to: '2027-01-01' },
      BIZ,
    )
    expect(future.to).toBe(BIZ)
    expect(future.from).toBe('2026-11-01')
  })

  it('clamps custom span to 90 days', () => {
    const p = parseReportingPeriod(
      { period: 'custom', from: '2025-01-01', to: '2026-12-03' },
      BIZ,
    )
    expect(periodDays(p)).toHaveLength(90)
    expect(p.to).toBe(BIZ)
  })

  it('falls back to today on invalid custom', () => {
    expect(parseReportingPeriod({ period: 'custom' }, BIZ)).toMatchObject({
      preset: 'today',
      from: BIZ,
      to: BIZ,
    })
    expect(parseReportingPeriod({ period: 'custom', from: 'nope', to: BIZ }, BIZ)).toMatchObject({
      preset: 'today',
      from: BIZ,
      to: BIZ,
    })
  })

  it('defaults unknown period to today', () => {
    expect(parseReportingPeriod({ period: 'last_90' }, BIZ)).toMatchObject({
      preset: 'today',
      from: BIZ,
      to: BIZ,
    })
  })
})

describe('periodDays', () => {
  it('lists inclusive calendar dates', () => {
    const days = periodDays({
      preset: 'custom',
      from: '2026-12-01',
      to: '2026-12-03',
      label: 'x',
    })
    expect(days).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
  })
})

describe('shiftPeriod', () => {
  it('shifts window by its length', () => {
    const base = parseReportingPeriod({ period: 'last_7' }, BIZ)
    const earlier = shiftPeriod(base, -1, BIZ)
    expect(earlier.from).toBe('2026-11-20')
    expect(earlier.to).toBe('2026-11-26')
    expect(periodDays(earlier)).toHaveLength(7)

    const back = shiftPeriod(earlier, 1, BIZ)
    expect(back.from).toBe(base.from)
    expect(back.to).toBe(base.to)
  })

  it('clamps forward shift so to does not exceed today', () => {
    const single = parseReportingPeriod({ period: 'today' }, BIZ)
    const next = shiftPeriod(single, 1, BIZ)
    expect(next.to).toBe(BIZ)
    expect(next.from).toBe(BIZ)
  })
})

describe('reportingHref', () => {
  it('merges and drops empty keys', () => {
    expect(
      reportingHref('/dashboard', { period: 'last_7' }, { period: 'today', from: null }),
    ).toBe('/dashboard?period=today')
  })
})

describe('buildDayMatrixCell', () => {
  const base = {
    date: '2026-12-03',
    credited: 0,
    allocated: 0,
    isWorkingDay: true,
    missing: false,
  }

  it('marks non-working days as off', () => {
    expect(buildDayMatrixCell({ ...base, isWorkingDay: false }).status).toBe('off')
  })

  it('marks missing as empty', () => {
    expect(buildDayMatrixCell({ ...base, missing: true, credited: 5, allocated: 5 }).status).toBe(
      'empty',
    )
  })

  it('zero/zero is empty not failed', () => {
    expect(buildDayMatrixCell({ ...base }).status).toBe('empty')
  })

  it('credited without allocation is over', () => {
    expect(buildDayMatrixCell({ ...base, credited: 3, allocated: 0 }).status).toBe('over')
  })

  it('met and partial', () => {
    expect(buildDayMatrixCell({ ...base, credited: 5, allocated: 5 }).status).toBe('met')
    expect(buildDayMatrixCell({ ...base, credited: 2, allocated: 5 }).status).toBe('partial')
    expect(buildDayMatrixCell({ ...base, credited: 0, allocated: 5 }).status).toBe('empty')
  })
})

describe('summarizeMatrix', () => {
  it('aggregates cell totals and status counts', () => {
    const rows: DayMatrixRow[] = [
      {
        repId: 'r1',
        repName: 'Rep',
        totalCredited: 0,
        totalAllocated: 0,
        cells: [
          buildDayMatrixCell({
            date: '2026-12-01',
            credited: 2,
            allocated: 5,
            isWorkingDay: true,
            missing: false,
          }),
          buildDayMatrixCell({
            date: '2026-12-02',
            credited: 0,
            allocated: 0,
            isWorkingDay: false,
            missing: false,
          }),
        ],
      },
    ]
    const s = summarizeMatrix(rows)
    expect(s.totalCredited).toBe(2)
    expect(s.totalAllocated).toBe(5)
    expect(s.cellCount).toBe(2)
    expect(s.byStatus.partial).toBe(1)
    expect(s.byStatus.off).toBe(1)
  })
})