/**
 * Seat authority vs real PostgreSQL RLS (Workforce OS P0 certification).
 *
 * The read policies on daily_target_plans / daily_plan_allocations /
 * responsibility_schedules / schedule_overrides accept two seat authorities:
 * canonical `identity_assignments` (PRIMARY/OPERATOR) and legacy
 * `profile_coverage`. These cases prove the boundary in both directions:
 *
 *   - a canonical seat grants read access with no legacy row (the original defect);
 *   - a backup seat never receives an executable requirement;
 *   - removing a seat revokes access and cannot be resurrected by a stale active
 *     legacy coverage row (the writer deactivates it);
 *   - a legacy-only profile still works (compatibility path preserved);
 *   - inactive/expired seats grant nothing;
 *   - cross-tenant reads and all writes stay denied.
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
const ORG = 'dadada00-0000-4000-8000-000000000b01'
const ORG2 = 'dadada00-0000-4000-8000-000000000b02'

const PRIMARY = 'dadada00-0000-4000-8000-000000000b11'
const SHARED = 'dadada00-0000-4000-8000-000000000b12'
const ALLOCATED = 'dadada00-0000-4000-8000-000000000b13'
const BACKUP = 'dadada00-0000-4000-8000-000000000b14'
const REMOVED = 'dadada00-0000-4000-8000-000000000b15'
const STALE = 'dadada00-0000-4000-8000-000000000b16'
const INACTIVE_COV = 'dadada00-0000-4000-8000-000000000b17'
const EXPIRED = 'dadada00-0000-4000-8000-000000000b18'
const OUTSIDER = 'dadada00-0000-4000-8000-000000000b19'
const CROSS = 'dadada00-0000-4000-8000-000000000b1a'

const AUTH: Record<string, string> = {
  [PRIMARY]: 'dadada00-0000-4000-8000-000000000b21',
  [SHARED]: 'dadada00-0000-4000-8000-000000000b22',
  [ALLOCATED]: 'dadada00-0000-4000-8000-000000000b23',
  [BACKUP]: 'dadada00-0000-4000-8000-000000000b24',
  [REMOVED]: 'dadada00-0000-4000-8000-000000000b25',
  [STALE]: 'dadada00-0000-4000-8000-000000000b26',
  [INACTIVE_COV]: 'dadada00-0000-4000-8000-000000000b27',
  [EXPIRED]: 'dadada00-0000-4000-8000-000000000b28',
  [OUTSIDER]: 'dadada00-0000-4000-8000-000000000b29',
  [CROSS]: 'dadada00-0000-4000-8000-000000000b2a',
}

const PROFILE = 'dadada00-0000-4000-8000-000000000b31'
const IDENTITY = 'dadada00-0000-4000-8000-000000000b32'
const PROFILE2 = 'dadada00-0000-4000-8000-000000000b33'
const IDENTITY2 = 'dadada00-0000-4000-8000-000000000b34'
const PLAN = 'dadada00-0000-4000-8000-000000000b41'

let service: ReturnType<typeof serviceDbClient>

async function addRep(repId: string, orgId: string, name: string) {
  const authId = AUTH[repId]
  await service.raw(
    `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
     values ($1, $2, $3, true, now(), now()) on conflict (id) do nothing`,
    [authId, name, `${name.toLowerCase()}-${RUN}@seat-authority.test`],
  )
  await service.raw(
    `insert into reps (id, organization_id, name, role, timezone, auth_user_id)
     values ($1, $2, $3, 'rep', 'Asia/Karachi', $4) on conflict (id) do nothing`,
    [repId, orgId, name, authId],
  )
  await service.raw(
    `insert into organization_roles (organization_id, person_id, role) values ($1, $2, 'MEMBER')
     on conflict do nothing`,
    [orgId, repId],
  )
}

async function readCount(authId: string, table: string, orgId: string) {
  const { data, error } = await dbClientFor(authId).from(table).select('*').eq('organization_id', orgId)
  expect(error).toBeNull()
  return (data ?? []).length
}

describeLive('Seat authority RLS (Workforce OS)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    service = serviceDbClient()

    for (const org of [ORG, ORG2]) {
      await service.raw(
        `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
         values ($1, 'seat-authority', 'active', 'Asia/Karachi', '{0,1,2,3,4,5,6}', '[]', '{}')
         on conflict (id) do nothing`,
        [org],
      )
    }

    for (const [repId, name] of [
      [PRIMARY, 'Primary Operator'],
      [SHARED, 'Shared Executor'],
      [ALLOCATED, 'Allocated Executor'],
      [BACKUP, 'Backup Operator'],
      [REMOVED, 'Removed Operator'],
      [STALE, 'Legacy Only'],
      [INACTIVE_COV, 'Inactive Legacy'],
      [EXPIRED, 'Expired Coverage'],
      [OUTSIDER, 'Unauthorized Employee'],
    ] as Array<[string, string]>) {
      await addRep(repId, ORG, name)
    }
    await addRep(CROSS, ORG2, 'Cross Tenant')

    // In-scope profile + email identity, seated canonically with one allocation.
    await service.raw(
      `insert into profiles (id, organization_id, rep_id, platform, label, display_name, full_name, readiness)
       values ($1,$2,$3,'linkedin','Seat authority','Seat authority','Seat authority','ready') on conflict (id) do nothing`,
      [PROFILE, ORG, PRIMARY],
    )
    await service.raw(
      `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
       values ($1,$2,'seat-authority','Seat authority','email',$3,'active') on conflict (id) do nothing`,
      [IDENTITY, ORG, PROFILE],
    )
    for (const [repId, role] of [
      [PRIMARY, 'PRIMARY'],
      [SHARED, 'OPERATOR'],
      [ALLOCATED, 'OPERATOR'],
      [BACKUP, 'BACKUP'],
      [REMOVED, 'OPERATOR'],
    ] as Array<[string, string]>) {
      await service.raw(
        `insert into identity_assignments (organization_id, revenue_identity_id, rep_id, role, priority, assigned_by)
         values ($1,$2,$3,$4,1,$5) on conflict (revenue_identity_id, rep_id) do nothing`,
        [ORG, IDENTITY, repId, role, PRIMARY],
      )
    }

    await service.raw(
      `insert into daily_target_plans (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, effective_from)
       values ($1,$2,$3,'email',30,true,true,'2026-12-01') on conflict (id) do nothing`,
      [PLAN, ORG, IDENTITY],
    )
    await service.raw(
      `insert into daily_plan_allocations (organization_id, plan_id, rep_id, target_count, active, created_by)
       values ($1,$2,$3,30,true,$4) on conflict do nothing`,
      [ORG, PLAN, ALLOCATED, PRIMARY],
    )
    await service.raw(
      `insert into schedule_overrides (organization_id, revenue_identity_id, activity_type, effective_from, effective_until, target_count, reason, created_by)
       values ($1,$2,'email','2026-12-01',null,30,'plan',$3) on conflict do nothing`,
      [ORG, IDENTITY, PRIMARY],
    )
    await service.raw(
      `insert into responsibility_schedules (organization_id, profile_id, rep_id, start_time, end_time, days_of_week, timezone, effective_from, active, created_by)
       values ($1,$2,$3,'09:00','17:00','{1,2,3,4,5}','Asia/Karachi','2026-12-01',true,$4) on conflict do nothing`,
      [ORG, PROFILE, PRIMARY, PRIMARY],
    )

    // Legacy-only seats: active compatibility path and an inactive (stale) one.
    for (const [repId, active] of [[STALE, true], [INACTIVE_COV, false]] as Array<[string, boolean]>) {
      await service.raw(
        `insert into profile_coverage (organization_id, profile_id, rep_id, role, priority, active, created_by)
         values ($1,$2,$3,'OPERATOR',1,$4,$5) on conflict do nothing`,
        [ORG, PROFILE, repId, active, PRIMARY],
      )
    }
    // Expired temporary coverage: not executable today.
    await service.raw(
      `insert into coverage_assignments (organization_id, profile_id, covering_rep_id, effective_from, effective_until, status, created_by)
       values ($1,$2,$3,'2026-11-01','2026-11-30','ACTIVE',$4) on conflict do nothing`,
      [ORG, PROFILE, EXPIRED, PRIMARY],
    )

    // Cross-tenant profile seated by the ORG2 rep, plus an ORG1 identity they must not see.
    await service.raw(
      `insert into profiles (id, organization_id, rep_id, platform, label, display_name, full_name, readiness)
       values ($1,$2,$3,'linkedin','Cross tenant','Cross tenant','Cross tenant','ready') on conflict (id) do nothing`,
      [PROFILE2, ORG2, CROSS],
    )
    await service.raw(
      `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
       values ($1,$2,'cross-tenant','Cross tenant','email',$3,'active') on conflict (id) do nothing`,
      [IDENTITY2, ORG2, PROFILE2],
    )
    await service.raw(
      `insert into identity_assignments (organization_id, revenue_identity_id, rep_id, role, priority, assigned_by)
       values ($1,$2,$3,'OPERATOR',1,$3) on conflict (revenue_identity_id, rep_id) do nothing`,
      [ORG2, IDENTITY2, CROSS],
    )
    await service.raw(
      `insert into daily_target_plans (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, effective_from)
       values ($1,$2,$3,'email',10,true,true,'2026-12-01') on conflict (id) do nothing`,
      ['dadada00-0000-4000-8000-000000000b42', ORG2, IDENTITY2],
    )
  }, 180_000)

  afterAll(async () => {
    for (const org of [ORG, ORG2]) {
      await service.raw(`delete from schedule_overrides where organization_id = $1`, [org])
      await service.raw(`delete from responsibility_schedules where organization_id = $1`, [org])
      await service.raw(`delete from daily_plan_allocations where organization_id = $1`, [org])
      await service.raw(`delete from daily_target_plans where organization_id = $1`, [org])
      await service.raw(`delete from coverage_assignments where organization_id = $1`, [org])
      await service.raw(`delete from profile_coverage where organization_id = $1`, [org])
      await service.raw(`delete from identity_assignments where organization_id = $1`, [org])
      await service.raw(`delete from revenue_identities where organization_id = $1`, [org])
      await service.raw(`delete from profiles where organization_id = $1`, [org])
      await service.raw(`delete from organization_roles where organization_id = $1`, [org])
      await service.raw(`delete from reps where organization_id = $1`, [org])
      await service.raw(`delete from organizations where id = $1`, [org])
    }
    const ids = Object.values(AUTH)
    await service.raw(`delete from neon_auth."user" where id = any($1)`, [ids])
    await closeDbPool()
  }, 180_000)

  it('a canonical primary operator reads the plan, allocation, schedule and override', async () => {
    await expect(readCount(AUTH[PRIMARY], 'daily_target_plans', ORG)).resolves.toBeGreaterThan(0)
    await expect(readCount(AUTH[PRIMARY], 'daily_plan_allocations', ORG)).resolves.toBeGreaterThan(0)
    await expect(readCount(AUTH[PRIMARY], 'schedule_overrides', ORG)).resolves.toBeGreaterThan(0)
    await expect(readCount(AUTH[PRIMARY], 'responsibility_schedules', ORG)).resolves.toBeGreaterThan(0)
  })

  it('a shared canonical executor reads the lane without receiving it as a personal requirement', async () => {
    await expect(readCount(AUTH[SHARED], 'daily_target_plans', ORG)).resolves.toBeGreaterThan(0)
    // Read permission is not execution permission: the coverage engine decides.
    const executable = await dbClientFor(AUTH[SHARED])
      .from('identity_assignments')
      .select('role')
      .eq('organization_id', ORG)
      .eq('revenue_identity_id', IDENTITY)
    expect((executable.data ?? []).some((row) => row.role === 'BACKUP')).toBe(false)
  })

  it('an allocated executor reads their own allocation row', async () => {
    const { data } = await dbClientFor(AUTH[ALLOCATED])
      .from('daily_plan_allocations')
      .select('rep_id, target_count')
      .eq('organization_id', ORG)
      .eq('plan_id', PLAN)
    expect(data).toContainEqual({ rep_id: ALLOCATED, target_count: 30 })
  })

  it('a backup seat reads no executable requirement', async () => {
    await expect(readCount(AUTH[BACKUP], 'daily_target_plans', ORG)).resolves.toBe(0)
    await expect(readCount(AUTH[BACKUP], 'daily_plan_allocations', ORG)).resolves.toBe(0)
    await expect(readCount(AUTH[BACKUP], 'schedule_overrides', ORG)).resolves.toBe(0)
  })

  it('removing a seat revokes access even when a legacy coverage row stays active', async () => {
    // Seed an active legacy row for the removed rep, then remove the canonical seat.
    await service.raw(
      `insert into profile_coverage (organization_id, profile_id, rep_id, role, priority, active, created_by)
       values ($1,$2,$3,'OPERATOR',1,true,$4) on conflict do nothing`,
      [ORG, PROFILE, REMOVED, PRIMARY],
    )
    // Canonical removal: the writer must also deactivate the stale legacy row.
    const { saveResponsibilityChain } = await import('@/lib/profiles/assignment')
    await saveResponsibilityChain(service, {
      orgId: ORG,
      profileId: PROFILE,
      identityId: IDENTITY,
      primaryRepId: PRIMARY,
      operators: [
        { repId: SHARED, priority: 1 },
        { repId: ALLOCATED, priority: 2 },
      ],
      backups: [{ repId: BACKUP, priority: 1 }],
      actorRepId: PRIMARY,
      auditEventType: 'identity_operator_removed',
      ensureTargets: false,
    })

    const legacy = await service.from('profile_coverage').select('active')
      .eq('organization_id', ORG).eq('profile_id', PROFILE).eq('rep_id', REMOVED)
    expect((legacy.data ?? []).every((row) => row.active === false)).toBe(true)
    await expect(readCount(AUTH[REMOVED], 'daily_target_plans', ORG)).resolves.toBe(0)
    await expect(readCount(AUTH[REMOVED], 'daily_plan_allocations', ORG)).resolves.toBe(0)
  })

  it('a legacy-only profile keeps working, and inactive legacy coverage grants nothing', async () => {
    await expect(readCount(AUTH[STALE], 'daily_target_plans', ORG)).resolves.toBeGreaterThan(0)
    await expect(readCount(AUTH[INACTIVE_COV], 'daily_target_plans', ORG)).resolves.toBe(0)
  })

  it('expired temporary coverage grants no access', async () => {
    await expect(readCount(AUTH[EXPIRED], 'daily_target_plans', ORG)).resolves.toBe(0)
  })

  it('an unauthorized employee reads nothing', async () => {
    await expect(readCount(AUTH[OUTSIDER], 'daily_target_plans', ORG)).resolves.toBe(0)
    await expect(readCount(AUTH[OUTSIDER], 'daily_plan_allocations', ORG)).resolves.toBe(0)
  })

  it('cross-tenant reads are denied', async () => {
    await expect(readCount(AUTH[CROSS], 'daily_target_plans', ORG)).resolves.toBe(0)
    await expect(readCount(AUTH[CROSS], 'daily_target_plans', ORG2)).resolves.toBeGreaterThan(0)
  })

  it('seats never grant write access to plans or allocations', async () => {
    for (const authId of [AUTH[PRIMARY], AUTH[SHARED], AUTH[ALLOCATED]]) {
      const client = dbClientFor(authId)
      const planWrite = await client.from('daily_target_plans').insert({
        organization_id: ORG,
        revenue_identity_id: IDENTITY,
        activity_type: 'email',
        target_count: 1,
        active: true,
        effective_from: '2026-12-01',
      })
      expect(planWrite.error).not.toBeNull()
      const allocationWrite = await client.from('daily_plan_allocations').insert({
        organization_id: ORG,
        plan_id: PLAN,
        rep_id: ALLOCATED,
        target_count: 1,
      })
      expect(allocationWrite.error).not.toBeNull()
    }
  })
})
