/**
 * Last-privileged-person guard (Team → People writes).
 *
 * Deactivating the last active owner/admin must be refused. The canonical role
 * source is `organization_roles`; `reps.role` is only a bootstrap fallback, so
 * a guard that reads `reps.role` can be bypassed by a rep whose fallback column
 * was never updated. These tests pin the canonical read and both role names.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROUTE = readFileSync(join(process.cwd(), 'src/app/api/team/people/route.ts'), 'utf8')

describe('last owner/admin deactivate guard', () => {
  it('reads the canonical organization_roles table for the guard', () => {
    expect(ROUTE).toContain("from('organization_roles')")
  })

  it('counts both OWNER and ADMIN as privileged keepers', () => {
    expect(ROUTE).toMatch(/\.in\('role',\s*\['OWNER',\s*'ADMIN'\]\)/)
  })

  it('excludes the rep being deactivated before deciding', () => {
    expect(ROUTE).toContain('id !== repId')
  })

  it('refuses with a business message, not a generic failure', () => {
    expect(ROUTE).toMatch(/at least one active owner or admin/)
  })
})
