/**
 * RELAY V20.4 — profile optimization lifecycle and permissions.
 *
 * Proves the full Assigned → In progress → Prepared → Review → Approved → Applied
 * workflow against real PostgreSQL, that rejection requires a reason and opens a
 * revision, that version history is append-only, and that a rep cannot approve
 * their own work.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AuthContext } from '@/lib/auth/organization'
import { closeDbPool, serviceDbClient } from '@/lib/db/client'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'
import {
  createOptimizationItem,
  listOptimizationVersions,
  transitionOptimizationItem,
} from '@/lib/operations/profile-optimization'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const ORG = 'dadada00-0000-4000-8000-0000000000b1'
const ADMIN = 'dadada00-0000-4000-8000-0000000000b2'
const REP = 'dadada00-0000-4000-8000-0000000000b3'
const MANAGER = 'dadada00-0000-4000-8000-0000000000b8'
const PROFILE = 'dadada00-0000-4000-8000-0000000000b4'
const IDENTITY = 'dadada00-0000-4000-8000-0000000000b5'
const CHANNEL = 'dadada00-0000-4000-8000-0000000000b6'

let service: ReturnType<typeof serviceDbClient>

function actor(role: 'ADMIN' | 'REP', repId: string): AuthContext {
  return {
    repId,
    orgId: ORG,
    orgName: 'optimization-live',
    organizationRole: role,
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set(role === 'ADMIN' ? ['MANAGE_TEAM_TARGETS', 'MANAGE_REVENUE_IDENTITIES'] : []),
    isOwner: role === 'ADMIN',
    isAdmin: role === 'ADMIN',
    isManager: role === 'ADMIN',
    isMember: true,
  }
}

describeLive('Profile optimization (V20.4)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    service = serviceDbClient()
    await service.raw(
      `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
       values ($1, 'optimization-live', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
       on conflict (id) do nothing`,
      [ORG],
    )
    await service.raw(
      `insert into reps (id, organization_id, name, role, timezone) values ($1, $2, 'Opt Admin', 'admin', 'UTC'), ($3, $2, 'Opt Rep', 'rep', 'UTC'), ($4, $2, 'Opt Manager', 'manager', 'UTC') on conflict (id) do nothing`,
      [ADMIN, ORG, REP, MANAGER],
    )
    await service.raw(
      `insert into profiles (id, organization_id, platform, display_name) values ($1, $2, 'linkedin', 'Opt Person') on conflict (id) do nothing`,
      [PROFILE, ORG],
    )
    await service.raw(
      `insert into execution_channels (id, organization_id, slug, name, template, operation_mode, enabled)
       values ($1, $2, 'linkedin', 'LinkedIn', 'linkedin', 'manual_evidence', true) on conflict (id) do nothing`,
      [CHANNEL, ORG],
    )
    await service.raw(
      `insert into revenue_identities (id, organization_id, slug, identity_name, profile_id, channel, channel_id, status)
       values ($1, $2, 'opt-identity', 'Opt Identity', $3, 'linkedin', $4, 'active') on conflict (id) do nothing`,
      [IDENTITY, ORG, PROFILE, CHANNEL],
    )
  })

  afterAll(async () => {
    await service.raw(`delete from profile_optimization_versions where organization_id = $1`, [ORG])
    await service.raw(`delete from profile_optimization_items where organization_id = $1`, [ORG])
    await closeDbPool()
  })

  it('walks the full lifecycle and writes append-only versions', async () => {
    const item = await createOptimizationItem(service, actor('ADMIN', ADMIN), {
      profileId: PROFILE,
      channelId: CHANNEL,
      revenueIdentityId: IDENTITY,
      fieldKey: 'headline',
      currentValue: 'Engineer',
      proposedValue: 'Staff Engineer · Platform',
      evidence: 'Led the tenant portal rebuild',
      repId: REP,
    })
    expect(item.status).toBe('ASSIGNED')

    const steps: Array<[string, 'ADMIN' | 'REP', string, Record<string, unknown>?]> = [
      ['start', 'REP', REP, {}],
      ['prepare', 'REP', REP, {}],
      ['submit', 'REP', REP, {}],
      ['approve', 'ADMIN', ADMIN, {}],
      ['apply', 'REP', REP, {}],
    ]
    let current = item
    for (const [action, role, repId, extra] of steps) {
      current = await transitionOptimizationItem(service, actor(role, repId), current.id, { action, ...extra })
    }
    expect(current.status).toBe('APPLIED')
    expect(current.applied_at).toBeTruthy()
    expect(current.revision).toBe(item.revision + steps.length)

    const versions = await listOptimizationVersions(service, actor('ADMIN', ADMIN), item.id)
    expect(versions.length).toBe(steps.length + 1)
    expect(versions.at(-1)?.status).toBe('APPLIED')

    await service.raw(`delete from profile_optimization_versions where organization_id = $1`, [ORG])
    await service.raw(`delete from profile_optimization_items where organization_id = $1`, [ORG])
  })

  it('rejects with a reason, reopens a revision, and refuses self-approval', async () => {
    const item = await createOptimizationItem(service, actor('ADMIN', ADMIN), {
      profileId: PROFILE,
      channelId: CHANNEL,
      fieldKey: 'about',
      currentValue: 'Nothing',
      proposedValue: 'A better about',
      repId: REP,
    })
    await transitionOptimizationItem(service, actor('REP', REP), item.id, { action: 'start' })
    await transitionOptimizationItem(service, actor('REP', REP), item.id, { action: 'prepare' })
    await transitionOptimizationItem(service, actor('REP', REP), item.id, { action: 'submit' })

    await expect(
      transitionOptimizationItem(service, actor('ADMIN', ADMIN), item.id, { action: 'reject' }),
    ).rejects.toThrow(/reason/i)

    const rejected = await transitionOptimizationItem(service, actor('ADMIN', ADMIN), item.id, {
      action: 'reject',
      reason: 'Add measurable outcomes',
    })
    expect(rejected.status).toBe('REJECTED')

    const revised = await transitionOptimizationItem(service, actor('REP', REP), item.id, {
      action: 'revise',
      proposedValue: 'A better about with measurable outcomes',
    })
    expect(revised.status).toBe('IN_PROGRESS')
    expect(revised.proposed_value).toContain('measurable')

    // A rep cannot approve their own work, even from REVIEW.
    await transitionOptimizationItem(service, actor('REP', REP), revised.id, { action: 'prepare' })
    await transitionOptimizationItem(service, actor('REP', REP), revised.id, { action: 'submit' })
    await expect(
      transitionOptimizationItem(service, actor('REP', REP), revised.id, { action: 'approve' }),
    ).rejects.toThrow(/not allowed/i)

    await service.raw(`delete from profile_optimization_versions where organization_id = $1`, [ORG])
    await service.raw(`delete from profile_optimization_items where organization_id = $1`, [ORG])
  })

  it('refuses self-approval even when the assignee is a manager', async () => {
    const item = await createOptimizationItem(service, actor('ADMIN', ADMIN), {
      profileId: PROFILE,
      channelId: CHANNEL,
      fieldKey: 'headline',
      currentValue: 'Engineer',
      proposedValue: 'Staff Engineer',
      repId: MANAGER,
    })
    await transitionOptimizationItem(service, actor('ADMIN', MANAGER), item.id, { action: 'start' })
    await transitionOptimizationItem(service, actor('ADMIN', MANAGER), item.id, { action: 'prepare' })
    await transitionOptimizationItem(service, actor('ADMIN', MANAGER), item.id, { action: 'submit' })
    await expect(
      transitionOptimizationItem(service, actor('ADMIN', MANAGER), item.id, { action: 'approve' }),
    ).rejects.toThrow(/cannot approve or reject your own/i)

    await service.raw(`delete from profile_optimization_versions where organization_id = $1`, [ORG])
    await service.raw(`delete from profile_optimization_items where organization_id = $1`, [ORG])
  })

  it('refuses an unknown field and a non-manager assignment', async () => {
    await expect(
      createOptimizationItem(service, actor('ADMIN', ADMIN), {
        profileId: PROFILE,
        channelId: CHANNEL,
        fieldKey: 'not_a_field',
        repId: REP,
      }),
    ).rejects.toThrow(/not a valid optimization field/i)

    await expect(
      createOptimizationItem(service, actor('REP', REP), {
        profileId: PROFILE,
        fieldKey: 'headline',
        repId: REP,
      }),
    ).rejects.toThrow(/only managers/i)
  })
})
