/**
 * ACCT-D8 / ACCT-D9 — "today" is the organization's business day.
 *
 * The admin event drill-down used UTC midnight and the ops `range=today` used
 * UTC midnight, while the heatmap and Rep Today use `businessDateRange`. For a
 * non-UTC organization the drill-down and the Activity/Performance "today"
 * therefore showed a different set of events than the cell they answer for.
 */
import { describe, expect, it } from 'vitest'
import { businessDateRange, orgDate } from '@/lib/org-clock'
import { rangeWindow } from '@/lib/operations/filters'

const POLICY = { timezone: 'Asia/Karachi', dailyResetTime: '00:00' }

describe('organization business-day windows (ACCT-D8/D9)', () => {
  it('puts a 23:30 UTC event on the next business day in Asia/Karachi', () => {
    // 2026-10-17T23:30Z is 2026-10-18 04:30 in Karachi.
    expect(orgDate(new Date('2026-10-17T23:30:00Z'), POLICY.timezone, '00:00')).toBe('2026-10-18')

    const day = businessDateRange('2026-10-18', POLICY.timezone, '00:00')
    const event = new Date('2026-10-17T23:30:00Z')
    expect(event.getTime()).toBeGreaterThanOrEqual(new Date(day.start).getTime())
    expect(event.getTime()).toBeLessThan(new Date(day.end).getTime())
  })

  it('rangeWindow("today") uses the reset time and the organization zone', () => {
    const now = new Date('2026-10-17T23:30:00Z')
    const window = rangeWindow('today', now, POLICY)
    const event = new Date('2026-10-17T23:30:00Z')
    expect(new Date(window.start).toISOString()).toBe(day().start)
    expect(event.getTime()).toBeGreaterThanOrEqual(new Date(window.start).getTime())
    expect(event.getTime()).toBeLessThan(new Date(window.end).getTime())
  })

  it('a non-default reset time shifts the boundary', () => {
    const window = rangeWindow('today', new Date('2026-10-17T05:00:00Z'), {
      timezone: 'Asia/Karachi',
      dailyResetTime: '06:00',
    })
    // A 06:00 reset in Karachi is 01:00Z, so 05:00Z is inside the same business day.
    expect(new Date('2026-10-17T05:00:00Z').getTime()).toBeGreaterThanOrEqual(new Date(window.start).getTime())
    expect(new Date('2026-10-17T05:00:00Z').getTime()).toBeLessThan(new Date(window.end).getTime())
  })

  it('still falls back to a UTC day when no policy is supplied', () => {
    const window = rangeWindow('today', new Date('2026-10-17T23:30:00Z'))
    expect(new Date(window.start).toISOString().endsWith('T00:00:00.000Z')).toBe(true)
  })
})

function day() {
  return businessDateRange('2026-10-18', POLICY.timezone, '00:00')
}
