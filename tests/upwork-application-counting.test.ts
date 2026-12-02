/**
 * D1 — a real Upwork application must reach the Rep heatmap.
 *
 * `UPWORK_APPLICATION_SUBMITTED` is the only live application emitter. The SQL
 * heatmap query counts it (it is in EXECUTION_EVENT_TYPES), but the JavaScript
 * canonicalizer had no entry for it, so every application was counted by the
 * aggregate and then discarded — Rep Performance showed 0 applications while
 * Admin showed the true number.
 */
import { describe, expect, it } from 'vitest'
import { canonicalActionFor, getRepDailyActivity } from '@/lib/performance/activity-model'
import type { DbClient } from '@/lib/db/types'

describe('Upwork application counting (D1)', () => {
  it('canonicalizes the live application emitter to the application lane', () => {
    expect(canonicalActionFor('UPWORK_APPLICATION_SUBMITTED')).toBe('UPWORK_APPLIED')
    // The legacy alias still resolves to the same lane.
    expect(canonicalActionFor('UPWORK_APPLIED')).toBe('UPWORK_APPLIED')
  })

  it('counts an application in the rep heatmap breakdown', async () => {
    const rows = [
      { day: '2026-12-02', action_type: 'UPWORK_APPLICATION_SUBMITTED', n: 1 },
      { day: '2026-12-02', action_type: 'CONNECTION_SENT', n: 2 },
    ]
    const fake = {
      raw: async (sql: string) =>
        String(sql).includes('coverage')
          ? { data: [{ coverage_start: null }], error: null }
          : { data: rows, error: null },
      from: () => ({}),
    } as unknown as DbClient

    const result = await getRepDailyActivity({
      repId: 'rep-1',
      orgId: 'org-1',
      startDate: new Date('2026-12-02T00:00:00Z'),
      endDate: new Date('2026-12-03T00:00:00Z'),
      timezone: 'UTC',
      supabase: fake,
    })

    const day = result.daily.find((row) => row.date === '2026-12-02')
    expect(day?.breakdown.upworkApplications).toBe(1)
    expect(day?.breakdown.connections).toBe(2)
    expect(day?.totalActions).toBe(3)
  })

  it('still treats a prepared-but-unsubmitted proposal as tracked-only, not an application', () => {
    expect(canonicalActionFor('UPWORK_PROPOSAL_PREPARED')).toBeNull()
  })
})
