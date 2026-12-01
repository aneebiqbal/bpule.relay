import { describe, expect, it } from 'vitest'
import { dayVerdict, jobsFromTargets, paceReading, workWindowLabel } from '@/components/rep/daily-jobs'
import type { OperatingPolicy } from '@/lib/org-clock'

describe('daily jobs', () => {
  it('turns targets into one row per job, in the order a BD works', () => {
    // proposal is no longer a standalone target — one Upwork apply = one
    // application (see default-targets.ts). Unknown activity types that are
    // not in ORDER appear as extra rows with a fallback title; here we only
    // supply valid targets so the output is exactly the canonical order.
    const jobs = jobsFromTargets([
      {
        targets: [
          { activityType: 'connection_request', targetCount: 30, completedCount: 0, remaining: 30 },
          { activityType: 'dm', targetCount: 30, completedCount: 2, remaining: 28 },
          { activityType: 'application', targetCount: 10, completedCount: 3, remaining: 7 },
        ],
      },
    ])
    expect(jobs.map((job) => job.key)).toEqual(['connection_request', 'dm', 'application'])
    expect(jobs[0]?.title).toBe('Send connection notes')
    expect(jobs[2]?.title).toBe('Upwork applications')
  })

  it('calls the day won only when every number is covered', () => {
    expect(dayVerdict(3, 0, true).tone).toBe('won')
    expect(dayVerdict(0, 3, true).tone).toBe('start')
    expect(dayVerdict(1, 2, true).title).toBe('2 still open')
    expect(dayVerdict(0, 3, false).tone).toBe('off')
  })

  it('counts down the work window and warns before it opens', () => {
    expect(workWindowLabel(new Date(2026, 8, 26, 8, 0)).text).toBe('Work starts in 1h')
    expect(workWindowLabel(new Date(2026, 8, 26, 10, 30)).running).toBe(true)
    expect(workWindowLabel(new Date(2026, 8, 26, 10, 30)).text).toBe('6h 30m left')
    expect(workWindowLabel(new Date(2026, 8, 26, 18, 0)).text).toBe('Work window is closed')
  })

  it('says how far the day is ahead or behind the clock', () => {
    const noon = new Date(2026, 8, 26, 13, 0)
    expect(paceReading(0, 100, noon).tone).toBe('behind')
    expect(paceReading(80, 100, noon).tone).toBe('ahead')
    expect(paceReading(100, 100, noon).tone).toBe('won')
    expect(paceReading(0, 100, new Date(2026, 8, 26, 8, 0)).tone).toBe('waiting')
  })

  it('uses the organization work window, not a hard-coded 9-17', () => {
    const policy = { workdayStart: '07:30', workdayEnd: '15:30' } as OperatingPolicy
    expect(workWindowLabel(new Date(2026, 8, 26, 7, 0), policy).text).toBe('Work starts in 30m')
    expect(workWindowLabel(new Date(2026, 8, 26, 16, 0), policy).text).toBe('Work window is closed')
    // 12:00 is 60% through a 07:30-15:30 window, so 0/100 is behind the clock.
    expect(paceReading(0, 100, new Date(2026, 8, 26, 12, 0), policy).tone).toBe('behind')
    // The default (no policy) still behaves as 9-17.
    expect(workWindowLabel(new Date(2026, 8, 26, 8, 0)).text).toBe('Work starts in 1h')
  })
})
