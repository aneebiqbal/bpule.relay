import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A rep must be able to read the other seats on an identity they work. Without
 * it every shared-lane rule that counts seats treats the lane as solo and the
 * rep's personal target becomes the whole lane instead of their allocation.
 *
 * The membership test must run in a security-definer function: a subquery on
 * `identity_assignments` inside its own select policy recurses.
 */
const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations/20261235000000_seat_authority_coseat_reads.sql'),
  'utf8',
)

describe('seat authority for co-operator reads', () => {
  it('grants seat reads through a security-definer membership helper', () => {
    expect(migration).toContain('create or replace function public.has_executing_seat')
    expect(migration).toContain('security definer')
    expect(migration).toContain("ia.role in ('PRIMARY', 'OPERATOR')")
    expect(migration).toContain('public.current_rep_id()')
    expect(migration).toContain('on public.identity_assignments for select')
    expect(migration).toContain('public.has_executing_seat(revenue_identity_id)')
  })

  it('does not self-reference the table inside its own policy', () => {
    const policy = migration.slice(migration.indexOf('create policy "ia_select"'))
    expect(policy).not.toContain('from identity_assignments mine')
  })

  it('keeps the existing manager/admin visibility scope', () => {
    expect(migration).toContain('public.can_see_rep(rep_id)')
  })

  it('does not widen writes or cross-tenant reads', () => {
    expect(migration).not.toContain('for insert')
    expect(migration).not.toContain('for update')
    expect(migration).toContain('organization_id = (select public.current_org_id())')
  })
})
