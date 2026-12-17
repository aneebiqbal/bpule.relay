import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The canonical seat authority is `identity_assignments`; `profile_coverage` is
 * legacy. A target/allocation read policy that only accepts the legacy table
 * makes a newly assigned operator blind to their own requirement (Team shows
 * the lane, Today shows "No target"). These assertions pin the policy contract.
 */
const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations/20261217000000_seat_authority_target_reads.sql'),
  'utf8',
)
// `schedule_overrides` is created by the later 20261225000000, so its select
// policy lives there; the earlier migration must not forward-reference it.
const overrideMigration = readFileSync(
  join(process.cwd(), 'supabase/migrations/20261225000000_v16_schedule_overrides.sql'),
  'utf8',
)

describe('seat authority for target reads', () => {
  it('grants plan reads through canonical identity seats', () => {
    const planPolicy = migration.slice(migration.indexOf('on daily_target_plans'))
    expect(planPolicy).toContain('identity_assignments')
    expect(planPolicy).toContain("ia.role in ('PRIMARY', 'OPERATOR')")
    expect(planPolicy).toContain('current_rep_id()')
  })

  it('grants allocation reads through canonical identity seats', () => {
    const allocationPolicy = migration.slice(migration.indexOf('on daily_plan_allocations'))
    expect(allocationPolicy).toContain('identity_assignments')
    expect(allocationPolicy).toContain("ia.role in ('PRIMARY', 'OPERATOR')")
    expect(allocationPolicy).toContain('current_rep_id()')
  })

  it('still accepts the legacy coverage seat so existing profiles keep working', () => {
    expect(migration).toContain('profile_coverage')
    expect(migration).toContain('pc.active')
  })

  it('grants schedule and override reads through canonical identity seats', () => {
    const schedulePolicy = migration.slice(migration.indexOf('on responsibility_schedules'))
    expect(schedulePolicy).toContain('identity_assignments')
    expect(schedulePolicy).toContain("ia.role in ('PRIMARY', 'OPERATOR')")

    const overridePolicy = overrideMigration.slice(overrideMigration.indexOf('on schedule_overrides'))
    expect(overridePolicy).toContain('identity_assignments')
    expect(overridePolicy).toContain("ia.role in ('PRIMARY', 'OPERATOR')")
    expect(migration).not.toMatch(/on\s+schedule_overrides/i)
  })
})
