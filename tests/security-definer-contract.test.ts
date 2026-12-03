/**
 * SEC-02 — the V6.7 SECURITY DEFINER helpers must stay least-privilege.
 *
 * `can_manage_rep_targets` / `can_manage_identity_targets` read membership and
 * coverage tables as the function owner, so a defect there is a tenant-scope
 * escalation. These contracts pin the properties PostgreSQL's own
 * security-definer guidance calls for.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SQL = readFileSync(
  join(process.cwd(), 'supabase/migrations/20261203120000_manager_target_scope.sql'),
  'utf8',
)

describe('manager target helpers — security definer', () => {
  it('pins search_path so unqualified names cannot be redirected', () => {
    expect(SQL).toContain('security definer')
    expect(SQL).toContain('set search_path = public')
    // Both helpers, not just one.
    expect(SQL.match(/set search_path = public/g)).toHaveLength(2)
  })

  it('grants EXECUTE to authenticated only — never PUBLIC', () => {
    expect(SQL).toMatch(/revoke all on function public\.can_manage_rep_targets\(uuid\) from public/i)
    expect(SQL).toMatch(/revoke all on function public\.can_manage_identity_targets\(uuid\) from public/i)
    expect(SQL).toMatch(/grant execute on function public\.can_manage_rep_targets\(uuid\) to authenticated/i)
    expect(SQL).toMatch(/grant execute on function public\.can_manage_identity_targets\(uuid\) to authenticated/i)
    expect(SQL).not.toMatch(/grant\s+execute[\s\S]{0,80}to\s+public/i)
  })

  it('contains no dynamic SQL or string-built identifiers', () => {
    // `$$` here is only PostgreSQL function-body quoting.
    expect(SQL).not.toMatch(/\bexecute\s+(immediate\s+)?['"]/i)
    expect(SQL).not.toMatch(/format\s*\(/i)
    expect(SQL).not.toMatch(/sp_executesql|using\s+unspecified/i)
  })

  it('never widens scope to the whole organization', () => {
    // The only org predicate is the tenant guard inside the membership join.
    expect(SQL).not.toMatch(/is_org_admin\(\)\s*;/i)
    expect(SQL).toMatch(/t\.organization_id = current_org_id\(\)/)
    // Membership must be active and held by the acting rep.
    expect(SQL).toMatch(/managed\.membership_role = 'MANAGER'/)
    expect(SQL).toMatch(/managed\.active/)
    expect(SQL).toMatch(/managed\.person_id = current_rep_id\(\)/)
  })

  it('leaves profile_coverage admin-only (backup config is not a target lane)', () => {
    expect(SQL).not.toMatch(/on profile_coverage/i)
  })
})
