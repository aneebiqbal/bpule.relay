/**
 * V17 accountability lifecycle contracts.
 *
 * The daily BD lifecycle depends on three invariants that are easy to regress:
 *   - recurring work obeys the organization's working-day schedule,
 *   - manual and system-recorded progress stay distinguishable,
 *   - target edits never rewrite historical accountability.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { shouldGenerateTemplateForDate } from '@/lib/tasks/assignment'
import { isManualCredit } from '@/lib/rep-day/completed-activities'
import { DEFAULT_POLICY, type OperatingPolicy } from '@/lib/org-clock'

const ROOT = process.cwd()
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

const POLICY: OperatingPolicy = {
  ...DEFAULT_POLICY,
  organizationId: 'org-1',
  timezone: 'UTC',
  // Monday–Friday, like the staging fixture.
  workingDays: [1, 2, 3, 4, 5],
}

describe('working-day schedule', () => {
  it('a non-working day generates no recurring work, even for DAILY', () => {
    // 2026-12-12 is a Saturday.
    expect(shouldGenerateTemplateForDate('DAILY', '2026-12-12', POLICY)).toBe(false)
    expect(shouldGenerateTemplateForDate('WEEKDAYS', '2026-12-12', POLICY)).toBe(false)
    expect(shouldGenerateTemplateForDate('DAILY', '2026-12-14', POLICY)).toBe(true)
  })

  it('without a policy the pattern alone decides (backward compatible)', () => {
    expect(shouldGenerateTemplateForDate('DAILY', '2026-12-12')).toBe(true)
    expect(shouldGenerateTemplateForDate('WEEKDAYS', '2026-12-12')).toBe(false)
  })

  it('materialization passes the organization policy into the gate', () => {
    const source = read('src/lib/tasks/assignment.ts')
    const fn = source.slice(source.indexOf('export async function materializeRecurringTasks'))
    const body = fn.slice(0, fn.indexOf('\nexport function dueDateParts'))
    expect(body).toMatch(/shouldGenerateTemplateForDate\(row\.recurrence, date, policy\)/)
  })
})

describe('manual vs system progress', () => {
  it('system credits are recognized by every canonical prefix', () => {
    expect(isManualCredit(['activity:lead-1:msg-1:id-1'])).toBe(false)
    expect(isManualCredit(['reply:msg-1:id-1'])).toBe(false)
    expect(isManualCredit(['prospect_capture:cap-1'])).toBe(false)
    expect(isManualCredit(['canonical:lead-1:msg-1'])).toBe(false)
  })

  it('rep-logged credits are manual, including an empty source list', () => {
    expect(isManualCredit(['manual:id-1:proposal:2026-12-12'])).toBe(true)
    expect(isManualCredit([])).toBe(true)
    expect(isManualCredit(null)).toBe(true)
  })

  it('a mixed row is manual when any credit is rep-logged', () => {
    expect(isManualCredit(['activity:lead-1:msg-1:id-1', 'manual:id-1:dm:2026-12-12'])).toBe(true)
  })
})

describe('historical accountability', () => {
  it('no owned writer rewrites daily_accountability on a target edit', () => {
    const source = read('src/lib/tasks/assignment.ts')
    const fn = source.slice(source.indexOf('export function planTaskEdit'))
    const body = fn.slice(0, fn.indexOf('\n// ── Templates'))
    expect(body).not.toMatch(/daily_accountability/)
    expect(body).toMatch(/Deliberately no quantity_completed/)
  })
})
