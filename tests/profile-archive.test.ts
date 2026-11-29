/**
 * Profile-channel archive contract.
 *
 * Archiving retires a channel without erasing history: the profile gets
 * `archived_at` and its non-archived identities become `archived`. Unarchive
 * restores both. Both actions are admin-only.
 */
import { describe, expect, it } from 'vitest'
import { createFakeSupabase } from './helpers/fake-supabase'
import { SupabaseStore } from '@/lib/store/supabase-store'
import type { Rep, Organization } from '@/lib/domain/types'

const ORG_ID = 'org-test'
const PROFILE_ID = 'profile-1'

function makeRep(role: Rep['role'] = 'admin'): Rep {
  return { id: 'rep-1', name: 'Admin', role, organizationId: ORG_ID, createdAt: '2026-01-01T00:00:00.000Z', timezone: 'UTC' }
}

function makeOrg(): Organization {
  return {
    id: ORG_ID,
    name: 'Test Org',
    plan: 'active',
    billingCustomerId: null,
    timezone: 'UTC',
    workingDays: [1, 2, 3, 4, 5],
    holidays: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

function seed() {
  return createFakeSupabase({
    profiles: [{ id: PROFILE_ID, organization_id: ORG_ID, rep_id: 'rep-1', platform: 'linkedin', archived_at: null }],
    revenue_identities: [
      { id: 'id-1', organization_id: ORG_ID, profile_id: PROFILE_ID, channel: 'linkedin', status: 'active' },
      { id: 'id-2', organization_id: ORG_ID, profile_id: PROFILE_ID, channel: 'upwork', status: 'archived' },
    ],
  })
}

describe('profile channel archive', () => {
  it('archives the profile and its non-archived identities', async () => {
    const fake = seed()
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg(), null, true)

    await store.archiveProfileAdmin(PROFILE_ID)

    const profile = fake.tables.profiles.find((row) => row.id === PROFILE_ID)
    expect(profile?.archived_at).toBeTruthy()
    const identities = fake.tables.revenue_identities.filter((row) => row.profile_id === PROFILE_ID)
    expect(identities.find((row) => row.id === 'id-1')?.status).toBe('archived')
    expect(identities.find((row) => row.id === 'id-2')?.status).toBe('archived')
  })

  it('unarchives the profile and reactivates identities that were archived', async () => {
    const fake = seed()
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg(), null, true)

    await store.archiveProfileAdmin(PROFILE_ID)
    await store.unarchiveProfileAdmin(PROFILE_ID)

    const profile = fake.tables.profiles.find((row) => row.id === PROFILE_ID)
    expect(profile?.archived_at).toBeNull()
    const identities = fake.tables.revenue_identities.filter((row) => row.profile_id === PROFILE_ID)
    expect(identities.every((row) => row.status === 'active')).toBe(true)
  })

  it('refuses a caller without the management capability', async () => {
    const fake = seed()
    const store = new SupabaseStore(makeRep('rep'), fake.client as never, makeOrg(), null, false)

    await expect(store.archiveProfileAdmin(PROFILE_ID)).rejects.toThrow(/Admin only/)
    await expect(store.unarchiveProfileAdmin(PROFILE_ID)).rejects.toThrow(/Admin only/)
  })
})
