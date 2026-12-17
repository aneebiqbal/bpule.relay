/**
 * Seat authority vs real PostgreSQL RLS.
 *
 * Source-code policy assertions cannot prove the database enforces the
 * boundaries. This suite runs against a disposable database and checks the
 * canonical seat authority end to end: a newly assigned operator reads their
 * requirement, a removed operator loses it, a backup never executes, eligibility
 * alone grants nothing, co-seat reads do not recurse, and cross-tenant reads are
 * denied. Historical contribution rows are never mutated by a seat change.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, dbClientFor, serviceDbClient } from '@/lib/db/client'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const ORG = 'cacaca00-0000-4000-8000-000000000001'
const ORG2 = 'cacaca00-0000-4000-8000-000000000002'
const PROFILE = 'cacaca00-0000-4000-8000-000000000011'
const IDENTITY = 'cacaca00-0000-4000-8000-000000000012'
const IDENTITY2 = 'cacaca00-0000-4000-8000-000000000013'
const OPERATOR = 'cacaca00-0000-4000-8000-000000000021'
const COSEAT = 'cacaca00-0000-4000-8000-000000000022'
const OUTSIDER = 'cacaca00-0000-4000-8000-000000000023'
const BACKUP = 'cacaca00-0000-4000-8000-000000000024'
const ALLOCATED = 'cacaca00-0000-4000-8000-000000000025'
const TRANSFERRED = 'cacaca00-0000-4000-8000-000000000026'
const EXPIRED = 'cacaca00-0000-4000-8000-000000000027'
const OPERATOR_AUTH = 'cacaca00-0000-4000-8000-000000000031'
const COSEAT_AUTH = 'cacaca00-0000-4000-8000-000000000032'
const OUTSIDER_AUTH = 'cacaca00-0000-4000-8000-000000000033'
const BACKUP_AUTH = 'cacaca00-0000-4000-8000-000000000034'
const ALLOCATED_AUTH = 'cacaca00-0000-4000-8000-000000000035'
const TRANSFERRED_AUTH = 'cacaca00-0000-4000-8000-000000000036'
const EXPIRED_AUTH = 'cacaca00-0000-4000-8000-000000000037'

let service: ReturnType<typeof serviceDbClient>

async function addPerson(
  client: ReturnType<typeof serviceDbClient>,
  repId: string,
  authId: string,
  name: string,
  orgId: string = ORG,
) {
  await client.raw(
    `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
     values ($1, $2, $3, true, now(), now()) on conflict (id) do nothing`,
    [authId, name, `${name.toLowerCase()}-${RUN}@seat-authority.test`],
  )
  await client.raw(
    `insert into reps (id, organization_id, name, role, timezone, auth_user_id)
     values ($1, $2, $3, 'rep', 'UTC', $4) on conflict (id) do nothing`,
    [repId, orgId, name, authId],
  )
}

describeLive('Seat authority vs RLS (live)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    service = serviceDbClient()

    for (const org of [ORG, ORG2]) {
      await service.raw(
        `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
         values ($1, 'seat-authority', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
         on conflict (id) do nothing`,
        [org],
      )
    }
    for (const [rep, auth, name] of [
      [OPERATOR, OPERATOR_AUTH, 'Operator'],
      [COSEAT, COSEAT_AUTH, 'Co-seat'],
      [OUTSIDER, OUTSIDER_AUTH, 'Outsider'],
      [BACKUP, BACKUP_AUTH, 'Backup'],
      [ALLOCATED, ALLOCATED_AUTH, 'Allocated'],
      [TRANSFERRED, TRANSFERRED_AUTH, 'Transferred'],
      [EXPIRED, EXPIRED_AUTH, 'Expired'],
    ] as const) {
      await addPerson(service, rep, auth, name)
    }

    await service.raw(
      `insert into profiles (id, organization_id, rep_id, platform, label, display_name, full_name, readiness)
       values ($1, $2, $3, 'linkedin', 'Seat authority', 'Seat authority', 'Seat authority', 'ready')
       on conflict (id) do nothing`,
      [PROFILE, ORG, OPERATOR],
    )
    await service.raw(
      `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
       values ($1, $2, 'seat-authority', 'Seat authority', 'linkedin', $3, 'active')
       on conflict (id) do nothing`,
      [IDENTITY, ORG, PROFILE],
    )
    // A second org identity proves the tenant boundary.
    await service.raw(
      `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
       values ($1, $2, 'other-tenant', 'Other tenant', 'linkedin', null, 'active')
       on conflict (id) do nothing`,
      [IDENTITY2, ORG2],
    )

    for (const identity of [IDENTITY, IDENTITY2]) {
      const org = identity === IDENTITY ? ORG : ORG2
      await service.raw(
        `insert into daily_target_plans
           (organization_id, revenue_identity_id, activity_type, target_count, targetable, active, effective_from)
         values ($1, $2, 'connection_request', 30, true, true, '2026-01-01')
         on conflict do nothing`,
        [org, identity],
      )
    }
    const { data: plan } = await service
      .from('daily_target_plans')
      .select('id')
      .eq('organization_id', ORG)
      .eq('revenue_identity_id', IDENTITY)
      .maybeSingle()
    await service.raw(
      `insert into daily_plan_allocations (organization_id, plan_id, rep_id, target_count, active)
       values ($1, $2, $3, 30, true) on conflict do nothing`,
      [ORG, plan!.id as string, OPERATOR],
    )
    // A second allocated executor with an explicit share of the same lane.
    await service.raw(
      `insert into daily_plan_allocations (organization_id, plan_id, rep_id, target_count, active)
        values ($1, $2, $3, 20, true) on conflict do nothing`,
      [ORG, plan!.id as string, ALLOCATED],
    )
    // Expired temporary coverage: not executable, grants no read.
    await service.raw(
      `insert into coverage_assignments
          (organization_id, profile_id, covering_rep_id, effective_from, effective_until, status, created_by)
        values ($1, $2, $3, '2026-11-01', '2026-11-30', 'ACTIVE', $3) on conflict do nothing`,
      [ORG, PROFILE, EXPIRED],
    )
    await service.raw(
      `insert into schedule_overrides
         (organization_id, revenue_identity_id, activity_type, effective_from, effective_until, target_count, reason)
       values ($1, $2, 'connection_request', '2026-01-01', null, 20, 'live test')
       on conflict do nothing`,
      [ORG, IDENTITY],
    )
    // Historical contribution that a seat change must never rewrite.
    await service.raw(
      `insert into daily_accountability
         (organization_id, rep_id, revenue_identity_id, activity_type, target_date, target_count, completed_count, status, closed, source_event_ids)
       values ($1, $2, $3, 'connection_request', '2026-12-17', 30, 12, 'on_track', false, '{live-1}')
       on conflict (rep_id, revenue_identity_id, activity_type, target_date) do nothing`,
      [ORG, OPERATOR, IDENTITY],
    )

    for (const [rep, role] of [
      [OPERATOR, 'OPERATOR'],
      [COSEAT, 'OPERATOR'],
      [BACKUP, 'BACKUP'],
      [ALLOCATED, 'OPERATOR'],
    ] as const) {
      await service.raw(
        `insert into identity_assignments (organization_id, revenue_identity_id, rep_id, role, priority)
         values ($1, $2, $3, $4, 1) on conflict do nothing`,
        [ORG, IDENTITY, rep, role],
      )
    }
  }, 120_000)

  afterAll(async () => {
    await service.raw(`delete from daily_accountability where organization_id = $1`, [ORG])
    await service.raw(`delete from accountability_audit_log where organization_id = $1`, [ORG])
    await service.raw(`delete from coverage_assignments where organization_id = $1`, [ORG])
    await service.raw(`delete from schedule_overrides where organization_id = $1`, [ORG])
    await service.raw(`delete from daily_plan_allocations where organization_id = $1`, [ORG])
    await service.raw(`delete from daily_target_plans where organization_id = any($1)`, [[ORG, ORG2]])
    await service.raw(`delete from identity_assignments where organization_id = $1`, [ORG])
    await service.raw(`delete from profile_coverage where organization_id = $1`, [ORG])
    await service.raw(`delete from revenue_identities where organization_id = any($1)`, [[ORG, ORG2]])
    await service.raw(`delete from profiles where organization_id = $1`, [ORG])
    await service.raw(`delete from reps where id = any($1)`, [[OPERATOR, COSEAT, OUTSIDER, BACKUP, ALLOCATED, TRANSFERRED, EXPIRED]])
    await service.raw(`delete from neon_auth."user" where id = any($1)`, [[OPERATOR_AUTH, COSEAT_AUTH, OUTSIDER_AUTH, BACKUP_AUTH, ALLOCATED_AUTH, TRANSFERRED_AUTH, EXPIRED_AUTH]])
    await service.raw(`delete from organizations where id = any($1)`, [[ORG, ORG2]])
    await closeDbPool()
  })

  it('a newly assigned operator reads the plan, allocation and override', async () => {
    const client = dbClientFor(OPERATOR_AUTH)
    const plan = await client.from('daily_target_plans').select('id').eq('organization_id', ORG).eq('revenue_identity_id', IDENTITY)
    expect(plan.error).toBeNull()
    expect(plan.data).toHaveLength(1)
    const allocation = await client.from('daily_plan_allocations').select('rep_id, target_count').eq('organization_id', ORG)
    expect(allocation.error).toBeNull()
    expect(allocation.data).toContainEqual({ rep_id: OPERATOR, target_count: 30 })
    const override = await client.from('schedule_overrides').select('target_count').eq('organization_id', ORG).eq('revenue_identity_id', IDENTITY)
    expect(override.error).toBeNull()
    expect(override.data).toHaveLength(1)
  })

  it('a rep with no seat reads nothing, even on a profile that exists', async () => {
    const client = dbClientFor(OUTSIDER_AUTH)
    const plan = await client.from('daily_target_plans').select('id').eq('organization_id', ORG)
    expect(plan.error).toBeNull()
    expect(plan.data).toHaveLength(0)
  })

  it('a backup seat never grants execution reads', async () => {
    const client = dbClientFor(BACKUP_AUTH)
    const plan = await client.from('daily_target_plans').select('id').eq('organization_id', ORG)
    expect(plan.error).toBeNull()
    expect(plan.data).toHaveLength(0)
  })

  it('co-seat reads expose teammate seats without recursive RLS', async () => {
    const client = dbClientFor(OPERATOR_AUTH)
    const { data, error } = await client
      .from('identity_assignments')
      .select('rep_id, role')
      .eq('organization_id', ORG)
      .eq('revenue_identity_id', IDENTITY)
    expect(error).toBeNull()
    const reps = (data ?? []).map((row) => row.rep_id)
    expect(reps).toContain(OPERATOR)
    expect(reps).toContain(COSEAT)
  })

  it('cross-tenant reads are denied', async () => {
    const client = dbClientFor(OPERATOR_AUTH)
    const { data, error } = await client
      .from('daily_target_plans')
      .select('id')
      .eq('organization_id', ORG2)
      .eq('revenue_identity_id', IDENTITY2)
    expect(error).toBeNull()
    expect(data).toHaveLength(0)
  })

  it('removing the operator through the canonical writer revokes the requirement read', async () => {
    const { saveResponsibilityChain } = await import('@/lib/profiles/assignment')
    const result = await saveResponsibilityChain(service, {
      orgId: ORG,
      profileId: PROFILE,
      identityId: IDENTITY,
      primaryRepId: null,
      operators: [{ repId: COSEAT, priority: 1 }],
      backups: [],
      actorRepId: OPERATOR,
      auditEventType: 'live_test_removal',
    })
    expect(result.ok).toBe(true)
    const client = dbClientFor(OPERATOR_AUTH)
    const plan = await client.from('daily_target_plans').select('id').eq('organization_id', ORG).eq('revenue_identity_id', IDENTITY)
    expect(plan.error).toBeNull()
    expect(plan.data).toHaveLength(0)
    const allocation = await client.from('daily_plan_allocations').select('id').eq('organization_id', ORG)
    expect(allocation.data).toHaveLength(0)
  })

  it('the canonical writer deactivates a removed operator\'s legacy coverage', async () => {
    // Re-seat the operator with a legacy coverage row, then remove them through
    // the canonical writer. The stale legacy row must not restore the read.
    await service.raw(
      `insert into identity_assignments (organization_id, revenue_identity_id, rep_id, role, priority)
       values ($1, $2, $3, 'OPERATOR', 1) on conflict (revenue_identity_id, rep_id) do nothing`,
      [ORG, IDENTITY, OPERATOR],
    )
    await service.raw(
      `insert into profile_coverage (organization_id, profile_id, rep_id, role, priority, active, created_by)
       values ($1, $2, $3, 'PRIMARY', 1, true, $3) on conflict do nothing`,
      [ORG, PROFILE, OPERATOR],
    )
    const seeded = await dbClientFor(OPERATOR_AUTH).from('daily_target_plans').select('id').eq('organization_id', ORG)
    expect(seeded.data).toHaveLength(1)

    const { saveResponsibilityChain } = await import('@/lib/profiles/assignment')
    const result = await saveResponsibilityChain(service, {
      orgId: ORG,
      profileId: PROFILE,
      identityId: IDENTITY,
      primaryRepId: null,
      operators: [{ repId: COSEAT, priority: 1 }],
      backups: [],
      actorRepId: OPERATOR,
      auditEventType: 'live_test_removal',
    })
    expect(result.ok).toBe(true)

    const { data: coverage } = await service
      .from('profile_coverage')
      .select('active')
      .eq('organization_id', ORG)
      .eq('profile_id', PROFILE)
      .eq('rep_id', OPERATOR)
    expect(coverage?.every((row) => row.active === false)).toBe(true)

    const client = dbClientFor(OPERATOR_AUTH)
    const plan = await client.from('daily_target_plans').select('id').eq('organization_id', ORG).eq('revenue_identity_id', IDENTITY)
    expect(plan.error).toBeNull()
    expect(plan.data).toHaveLength(0)
  })

  it('historical contribution survives a seat change unchanged', async () => {
    const { data, error } = await service
      .from('daily_accountability')
      .select('completed_count, source_event_ids')
      .eq('organization_id', ORG)
      .eq('rep_id', OPERATOR)
      .eq('revenue_identity_id', IDENTITY)
      .maybeSingle()
    expect(error).toBeNull()
    expect(data?.completed_count).toBe(12)
    expect(data?.source_event_ids).toContain('live-1')
  })

  it('an allocated executor reads their own allocation row', async () => {
    // Earlier removal cases legitimately revoke seats; re-seat this executor the
    // way Work Setup does (seat + explicit share) before asserting the read.
    await service.raw(
      `insert into identity_assignments (organization_id, revenue_identity_id, rep_id, role, priority)
       values ($1, $2, $3, 'OPERATOR', 1) on conflict (revenue_identity_id, rep_id) do nothing`,
      [ORG, IDENTITY, ALLOCATED],
    )
    const client = dbClientFor(ALLOCATED_AUTH)
    const { data, error } = await client
      .from('daily_plan_allocations')
      .select('rep_id, target_count')
      .eq('organization_id', ORG)
      .eq('rep_id', ALLOCATED)
    expect(error).toBeNull()
    expect(data).toContainEqual({ rep_id: ALLOCATED, target_count: 20 })
  })

  it('a transferred operator gains the requirement and the source loses it', async () => {
    const { saveResponsibilityChain } = await import('@/lib/profiles/assignment')
    const result = await saveResponsibilityChain(service, {
      orgId: ORG,
      profileId: PROFILE,
      identityId: IDENTITY,
      primaryRepId: null,
      operators: [{ repId: TRANSFERRED, priority: 1 }],
      backups: [],
      actorRepId: TRANSFERRED,
      auditEventType: 'live_test_transfer',
    })
    expect(result.ok).toBe(true)

    const target = await dbClientFor(TRANSFERRED_AUTH)
      .from('daily_target_plans').select('id').eq('organization_id', ORG).eq('revenue_identity_id', IDENTITY)
    expect(target.error).toBeNull()
    expect(target.data).toHaveLength(1)

    const source = await dbClientFor(COSEAT_AUTH)
      .from('daily_target_plans').select('id').eq('organization_id', ORG).eq('revenue_identity_id', IDENTITY)
    expect(source.error).toBeNull()
    expect(source.data).toHaveLength(0)
  })

  it('expired temporary coverage grants neither read nor execution', async () => {
    const client = dbClientFor(EXPIRED_AUTH)
    const plan = await client.from('daily_target_plans').select('id').eq('organization_id', ORG)
    expect(plan.error).toBeNull()
    expect(plan.data).toHaveLength(0)

    const { listExecutableIdentitiesForRep } = await import('@/lib/coverage/access')
    const seen = await listExecutableIdentitiesForRep(service, ORG, EXPIRED, '2026-12-17')
    expect(seen.some((row) => row.id === IDENTITY)).toBe(false)
  })

  it('seats never grant write access to plans or allocations', async () => {
    for (const auth of [ALLOCATED_AUTH, TRANSFERRED_AUTH]) {
      const client = dbClientFor(auth)
      const planWrite = await client.from('daily_target_plans').insert({
        organization_id: ORG,
        revenue_identity_id: IDENTITY,
        activity_type: 'connection_request',
        target_count: 1,
        active: true,
        effective_from: '2026-01-01',
      })
      expect(planWrite.error).not.toBeNull()
      const allocationWrite = await client.from('daily_plan_allocations').insert({
        organization_id: ORG,
        plan_id: 'cacaca00-0000-4000-8000-000000000099',
        rep_id: TRANSFERRED,
        target_count: 1,
      })
      expect(allocationWrite.error).not.toBeNull()
    }
  })

  it('a paused identity is not executable and can be restored', async () => {
    const { setIdentityLifecycle } = await import('@/lib/profiles/lifecycle')
    const { listExecutableIdentitiesForRep } = await import('@/lib/coverage/access')
    const { runWithRequestScope } = await import('@/lib/request-scope')
    const visible = () => runWithRequestScope(() => listExecutableIdentitiesForRep(service, ORG, TRANSFERRED, '2026-12-17'))
    const before = await visible()
    expect(before.some((row) => row.id === IDENTITY)).toBe(true)

    const suspended = await setIdentityLifecycle(service, {
      organizationId: ORG,
      identityId: IDENTITY,
      to: 'SUSPENDED',
      reason: 'live test pause',
      actorRepId: TRANSFERRED,
    })
    expect(suspended.ok, suspended.error ?? 'no error').toBe(true)
    const paused = await visible()
    expect(paused.some((row) => row.id === IDENTITY)).toBe(false)

    const restored = await setIdentityLifecycle(service, {
      organizationId: ORG,
      identityId: IDENTITY,
      to: 'ACTIVE',
      reason: '',
      actorRepId: TRANSFERRED,
    })
    expect(restored.ok).toBe(true)
    const after = await visible()
    expect(after.some((row) => row.id === IDENTITY)).toBe(true)
  })
})
