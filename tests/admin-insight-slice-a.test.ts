/**
 * Slice A — data truth.
 *
 * These pin the semantics the admin dashboard and heatmap depend on: what counts
 * as rep-attributable execution, readable research errors, and an honest
 * "not connected" state for Revenue Email.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ACTIVITY_EVENT_TYPES, EXECUTION_EVENT_TYPES } from '@/lib/analytics/aggregates'
import { errorMessage } from '@/lib/content/research/errors'

const ROOT = process.cwd()
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')

describe('execution vs activity event types', () => {
  it('execution counts rep-attributable work only', () => {
    for (const noisy of ['LEAD_EXTRACTED', 'LEAD_SAVED', 'OPPORTUNITY_CREATED', 'LEAD_REFERRED']) {
      expect(EXECUTION_EVENT_TYPES).not.toContain(noisy)
      expect(ACTIVITY_EVENT_TYPES).toContain(noisy)
    }
    for (const worked of ['CONNECTION_SENT', 'DM_SENT', 'FOLLOWUP_SENT', 'REPLY_SENT', 'CLIENT_WON']) {
      expect(EXECUTION_EVENT_TYPES).toContain(worked)
    }
  })

  it('deduplicates the legacy Upwork alias without collapsing other actions', () => {
    const src = read('src/lib/admin/team-history.ts')
    expect(src).toContain("COALESCE(job_id::text, 'upwork:' || lead_id, id::text)")
    expect(src).toContain('ELSE id::text')
  })

  it('builds heatmap day labels from local business dates', () => {
    const src = read('src/lib/admin/team-history.ts')
    expect(src).toContain('addDays(firstDay, i)')
    expect(src).toContain('businessDateRange(firstDay, timezone, reset)')
  })
})

describe('research error rendering', () => {
  it('never shows the legacy [object Object] serialization', () => {
    expect(errorMessage('[object Object]')).toBe('research failed')
    expect(errorMessage({ message: '[object Object]' })).toBe('research failed')
    expect(errorMessage('Provider timeout')).toBe('Provider timeout')
  })
})

describe('bulk profile assignment', () => {
  it('has a manager-gated endpoint that requires a profile', () => {
    const src = read('src/app/api/leads/bulk-refer/route.ts')
    expect(src).toContain('Manager access required.')
    expect(src).toContain('Choose a profile to assign.')
    expect(src).toContain('referLead')
  })
})

describe('revenue email empty state', () => {
  it('reports configured=false instead of empty tabs when no identity is connected', () => {
    const route = read('src/app/api/revenue/email/route.ts')
    expect(route).toContain('configured: false')
    const view = read('src/components/revenue-email-workspace.tsx')
    expect(view).toContain('No sending identity connected')
  })
})
