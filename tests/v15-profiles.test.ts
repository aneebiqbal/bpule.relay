/**
 * V15 profile management contracts.
 *
 * Pins the compact create form, inline assignment, the optional-operator write
 * and the canonical read authority. Source-level assertions are deliberate:
 * these are the exact strings the shared contract tests already rely on.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { profileCoverageStatus } from '@/lib/profiles/display'

const ROOT = process.cwd()
const read = (relative: string) => readFileSync(path.join(ROOT, relative), 'utf8')

describe('PROFILE_COVERAGE_STATUS', () => {
  it('a primary owner wins over backups', () => {
    expect(profileCoverageStatus({ primaryRepName: 'Ada', backups: [{ repId: 'r2' }] })).toEqual({
      tone: 'success',
      label: 'Primary',
    })
  })

  it('a profile with only backups is backup-only, never called assigned', () => {
    expect(profileCoverageStatus({ primaryRepName: null, backups: [{ repId: 'r2' }] })).toEqual({
      tone: 'info',
      label: 'Backup only',
    })
  })

  it('no primary and no backups is unassigned', () => {
    expect(profileCoverageStatus({ primaryRepName: null, backups: [] })).toEqual({
      tone: 'warning',
      label: 'Unassigned',
    })
    expect(profileCoverageStatus({ primaryRepName: undefined, backups: undefined })).toEqual({
      tone: 'warning',
      label: 'Unassigned',
    })
  })
})

describe('COMPACT_CREATE_FORM', () => {
  const wizard = read('src/components/team/add-profile-wizard.tsx')

  it('is one form on the canonical endpoint, not the six-step wizard', () => {
    expect(wizard).toContain('/api/team/profile-onboarding')
    expect(wizard).toContain('/api/profile-intelligence/batch')
    expect(wizard).not.toMatch(/const STEPS/)
    expect(wizard).not.toMatch(/key: 'targets'/)
  })

  it('shows the required compact fields and hides the rest behind Advanced', () => {
    for (const field of ['Name', 'Professional role', 'Company', 'Profile URL', 'Primary operator', 'Backup operator']) {
      expect(wizard, field).toContain(field)
    }
    expect(wizard).toMatch(/Advanced/)
    // Both operators are optional: the profile can exist unassigned.
    expect(wizard).toContain('Unassigned — assign later')
  })

  it('seeds targets from the canonical pack, not a private copy', () => {
    expect(wizard).toMatch(/defaultTargetsForChannel/)
    expect(wizard).not.toMatch(/CHANNEL_TARGETS/)
  })
})

describe('INLINE_ASSIGNMENT_FROM_TEAM', () => {
  it('the profiles table assigns primary and backup inline through the canonical writer', () => {
    const table = read('src/components/team/team-profiles-table.tsx')
    expect(table).toContain('/api/team/profiles/${profile.profileId}/coverage')
    expect(table).toContain('Primary operator for')
    expect(table).toContain('Assign a backup to')
    expect(table).toContain('profileCoverageStatus')
    // The existing per-channel management stays reachable.
    expect(table).toMatch(/channelDetails\.map/)
    expect(table).toMatch(/ManagePeopleDialog/)
  })
})

describe('PROFILE_EXISTS_BEFORE_OPERATOR', () => {
  it('the onboarding write makes the operator optional and keeps one profile insert', () => {
    const route = read('src/app/api/team/profile-onboarding/route.ts')
    expect(route).toContain('rep_id: repId || null')
    expect(route).toContain('backupRepId')
    expect(route).not.toContain("if (!repId) return NextResponse.json({ error: 'repId is required.' }")
    expect(route).toContain('assignBackupResponsibility')
    expect(route.match(/from\('profiles'\)[\s\S]*?\.insert\(/g)).toHaveLength(1)
  })

  it('a migration drops the NOT NULL owner constraint with a unique prefix', () => {
    const migrations = readdirSync(path.join(ROOT, 'supabase/migrations'))
    const file = migrations.find((name) => name.includes('v15_profiles_optional_owner'))
    expect(file, 'migration file').toBeTruthy()
    const prefix = file!.match(/^(\d+)_/)![1]
    expect(migrations.filter((name) => name.startsWith(`${prefix}_`))).toHaveLength(1)
    expect(read(`supabase/migrations/${file}`)).toContain('alter column rep_id drop not null')
  })
})

describe('PROFILE_CONCEPT_MODEL_DOCUMENTED', () => {
  it('docs/v15/profiles.md keeps the six concepts distinct', () => {
    const doc = path.join(ROOT, 'docs/v15/profiles.md')
    expect(existsSync(doc), 'docs/v15/profiles.md').toBe(true)
    const markdown = readFileSync(doc, 'utf8')
    for (const concept of ['Login user', 'Employee', 'Professional sending identity', 'Primary operator', 'Backup operator', 'External channel account']) {
      expect(markdown, concept).toContain(concept)
    }
  })
})
