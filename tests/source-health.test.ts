import { describe, expect, it } from 'vitest'
import { sourceHealth, type SourceHealthRow } from '@/lib/job-discovery/service'

function row(patch: Partial<SourceHealthRow> = {}): SourceHealthRow {
  return {
    id: 's1',
    name: 'Greenhouse',
    kind: 'ats',
    enabled: true,
    interval_secs: 3600,
    cursor: null,
    last_run_at: '2026-12-18T10:00:00.000Z',
    last_ok_at: '2026-12-18T10:00:00.000Z',
    last_error: null,
    consecutive_failures: 0,
    jobCount: 12,
    ...patch,
  }
}

describe('sourceHealth', () => {
  it('distinguishes a clean sync that found nothing from a real sync', () => {
    expect(sourceHealth(row({ jobsFound: 0, lastRunStatus: 'ok' })).state).toBe('ok_empty')
    expect(sourceHealth(row({ jobsFound: 4, jobsInserted: 1, jobsUpdated: 3 })).state).toBe('ok')
  })

  it('distinguishes partial provider failure from all-failed', () => {
    expect(sourceHealth(row({ lastRunStatus: 'partial', lastRunError: '3 records rejected' })).state).toBe('partial')
    const failed = sourceHealth(row({ lastRunStatus: 'failed', lastRunError: 'ENOTFOUND' }))
    expect(failed.state).toBe('failed')
    expect(failed.hint).toContain('ENOTFOUND')
  })

  it('treats a source that never ran as its own state', () => {
    const health = sourceHealth(row({ last_run_at: null, lastRunStartedAt: null, lastRunStatus: null }))
    expect(health.state).toBe('never_run')
    expect(health.label).toBe('Never run')
  })

  it('reports a disabled source even if it has a prior successful run', () => {
    expect(sourceHealth(row({ enabled: false })).state).toBe('disabled')
  })

  it('never presents a failed run as a clean sync', () => {
    const health = sourceHealth(row({ lastRunStatus: 'failed', jobsFound: 0 }))
    expect(health.state).toBe('failed')
    expect(health.state).not.toBe('ok_empty')
  })
})
