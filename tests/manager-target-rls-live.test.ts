/**
 * ACCT-SEC — Manager target authorization must match the database.
 *
 * The routes authorize `can(ctx, 'MANAGE_TEAM_TARGETS')` and MANAGER holds that
 * capability, but the write policies on daily_target_plans /
 * daily_plan_allocations required `is_org_admin()`. A manager's save was
 * therefore authorized by the application and rejected by RLS, rolling the
 * whole Work Setup request back.
 *
 * The migration narrows the grant to reps the manager actively manages. These
 * tests prove the four boundaries against real PostgreSQL RLS.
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
const ORG = 'dadada00-0000-4000-8000-000000000001'
const ORG_OUT = 'dadada00-0000-4000-8000-000000000002'
const TEAM = 'dadada00-0000-4000-8000-000000000003'
const MANAGER = 'dadada00-0000-4000-8000-000000000011'
const MEMBER = 'dadada00-0000-4000-8000-000000000012'
const OUTSIDER = 'dadada00-0000-4000-8000-000000000013'
const MANAGER_AUTH = 'dadada00-0000-4000-8000-000000000021'
const MEMBER_AUTH = 'dadada00-0000-4000-8000-000000000022'
const OUTSIDER_AUTH = 'dadada00-0000-4000-8000-000000000023'
const PROFILE_IN = 'dadada00-0000-4000-8000-000000000031'
const IDENTITY_IN = 'dadada00-0000-4000-8000-000000000032'
const PROFILE_OUT = 'dadada00-0000-4000-8000-000000000033'
const IDENTITY_OUT = 'dadada00-0000-4000-8000-000000000034'

let service: ReturnType<typeof serviceDbClient>

async function insertPlan(client: ReturnType<typeof serviceDbClient>, orgId: string, identityId: string) {
  const { error } = await client.from('daily_target_plans').insert({
    organization_id: orgId,
    revenue_identity_id: identityId,
    activity_type: 'dm',
    target_count: 10,
    active: true,
    effective_from: '2026-01-01',
  })
  return error
}

describeLive('Manager target scope vs RLS (ACCT-SEC)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    service = serviceDbClient()

    for (const org of [ORG, ORG_OUT]) {
      await service.raw(
        `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
         values ($1, 'target-scope', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
         on conflict (id) do nothing`,
        [org],
      )
    }

    const people: Array<[string, string, string]> = [
      [MANAGER, 'Manager', MANAGER_AUTH],
      [MEMBER, 'Member', MEMBER_AUTH],
      [OUTSIDER, 'Outsider', OUTSIDER_AUTH],
    ]
    for (const [repId, name, authId] of people) {
      await service.raw(
        `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
         values ($1, $2, $3, true, now(), now()) on conflict (id) do nothing`,
        [authId, name, `${name.toLowerCase()}-${RUN}@target-scope.test`],
      )
      await service.raw(
        `insert into reps (id, organization_id, name, role, timezone, auth_user_id)
         values ($1, $2, $3, 'rep', 'UTC', $4) on conflict (id) do nothing`,
        [repId, ORG, name, authId],
      )
    }
    // The manager manages one team that contains the member.
    await service.raw(
      `insert into teams (id, organization_id, name) values ($1, $2, 'Scope Team') on conflict (id) do nothing`,
      [TEAM, ORG],
    )
    await service.raw(
      `insert into team_memberships (team_id, person_id, membership_role, active)
       values ($1,$2,'MANAGER',true), ($1,$3,'MEMBER',true)
       on conflict (team_id, person_id) do nothing`,
      [TEAM, MANAGER, MEMBER],
    )

    // In-scope identity: profile seated by the managed member.
    await service.raw(
      `insert into profiles (id, organization_id, rep_id, platform, label, display_name, full_name, readiness)
       values ($1,$2,$3,'linkedin','In scope','In scope','In scope','ready') on conflict (id) do nothing`,
      [PROFILE_IN, ORG, MEMBER],
    )
    await service.raw(
      `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
       values ($1,$2,'in-scope','In scope','linkedin',$3,'active') on conflict (id) do nothing`,
      [IDENTITY_IN, ORG, PROFILE_IN],
    )
    await service.raw(
      `insert into profile_coverage (organization_id, profile_id, rep_id, role, priority, active, created_by)
       values ($1,$2,$3,'PRIMARY',1,true,$4) on conflict do nothing`,
      [ORG, PROFILE_IN, MEMBER, MANAGER],
    )

    // Out-of-scope identity: seated by a rep the manager does not manage.
    await service.raw(
      `insert into profiles (id, organization_id, rep_id, platform, label, display_name, full_name, readiness)
       values ($1,$2,$3,'linkedin','Out of scope','Out of scope','Out of scope','ready') on conflict (id) do nothing`,
      [PROFILE_OUT, ORG, OUTSIDER],
    )
    await service.raw(
      `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
       values ($1,$2,'out-scope','Out of scope','linkedin',$3,'active') on conflict (id) do nothing`,
      [IDENTITY_OUT, ORG, PROFILE_OUT],
    )
    await service.raw(
      `insert into profile_coverage (organization_id, profile_id, rep_id, role, priority, active, created_by)
       values ($1,$2,$3,'PRIMARY',1,true,$4) on conflict do nothing`,
      [ORG, PROFILE_OUT, OUTSIDER, MANAGER],
    )
  })

  afterAll(async () => {
    await service.raw(`delete from daily_plan_allocations where organization_id = $1`, [ORG])
    await service.raw(`delete from daily_target_plans where organization_id = $1`, [ORG])
    await service.raw(`delete from profile_coverage where organization_id = $1`, [ORG])
    await service.raw(`delete from revenue_identities where organization_id = $1`, [ORG])
    await service.raw(`delete from profiles where organization_id = $1`, [ORG])
    await service.raw(`delete from team_memberships where team_id = $1`, [TEAM])
    await service.raw(`delete from teams where id = $1`, [TEAM])
    await service.raw(`delete from organization_roles where organization_id = $1`, [ORG])
    await service.raw(`delete from reps where id = any($1)`, [[MANAGER, MEMBER, OUTSIDER]])
    await service.raw(`delete from neon_auth."user" where id = any($1)`, [[MANAGER_AUTH, MEMBER_AUTH, OUTSIDER_AUTH]])
    await service.raw(`delete from organizations where id = $1`, [ORG])
    await closeDbPool()
  })

  it('a manager can write a plan for a rep they manage', async () => {
    const error = await insertPlan(dbClientFor(MANAGER_AUTH), ORG, IDENTITY_IN)
    expect(error).toBeNull()
  })

  it('a manager cannot write a plan outside their team', async () => {
    const error = await insertPlan(dbClientFor(MANAGER_AUTH), ORG, IDENTITY_OUT)
    expect(error).not.toBeNull()
  })

  it('a member cannot write any plan', async () => {
    const error = await insertPlan(dbClientFor(MEMBER_AUTH), ORG, IDENTITY_IN)
    expect(error).not.toBeNull()
  })

  it('cross-organization writes fail', async () => {
    const error = await insertPlan(dbClientFor(MANAGER_AUTH), ORG_OUT, IDENTITY_IN)
    expect(error).not.toBeNull()
  })

  it('a manager can allocate work for a managed rep on a managed plan', async () => {
    const manager = dbClientFor(MANAGER_AUTH)
    const { data: plan } = await manager
      .from('daily_target_plans')
      .select('id')
      .eq('organization_id', ORG)
      .eq('revenue_identity_id', IDENTITY_IN)
      .maybeSingle()
    expect(plan).not.toBeNull()

    const { error } = await manager.from('daily_plan_allocations').insert({
      organization_id: ORG,
      plan_id: plan!.id,
      rep_id: MEMBER,
      target_count: 4,
    })
    expect(error).toBeNull()
  })

  it('the helpers are SECURITY DEFINER, search_path-pinned, and not PUBLIC-executable', async () => {
    const rows = await service.raw(
      `select p.proname,
              pg_get_userbyid(p.proowner) as owner,
              p.prosecdef,
              p.proconfig,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
              has_function_privilege('public', p.oid, 'EXECUTE') as public_exec
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.proname in ('can_manage_rep_targets','can_manage_identity_targets')`,
    )
    expect(rows.error).toBeNull()
    const helpers = rows.data as Array<{
      proname: string
      owner: string
      prosecdef: boolean
      proconfig: string[] | null
      auth_exec: boolean
      public_exec: boolean
    }>
    expect(helpers).toHaveLength(2)
    for (const helper of helpers) {
      expect(helper.prosecdef).toBe(true)
      expect(helper.proconfig).toContain('search_path=public')
      expect(helper.auth_exec).toBe(true)
      expect(helper.public_exec).toBe(false)
      // Never owned by an application role.
      expect(helper.owner).not.toBe('authenticated')
      expect(helper.owner).not.toBe('relay_app')
    }
  })

  it('a member cannot administer another rep’s targets, and losing the seat revokes the manager', async () => {
    // MEMBER holds no MANAGER membership, so the helper is false for them.
    const memberClient = dbClientFor(MEMBER_AUTH)
    const denied = await memberClient.from('daily_target_plans').insert({
      organization_id: ORG,
      revenue_identity_id: IDENTITY_IN,
      activity_type: 'connection_request',
      target_count: 1,
      active: true,
      effective_from: '2026-01-01',
    })
    expect(denied.error).not.toBeNull()

    // Remove the manager's seat: the scope must shrink with it.
    await service.raw(`delete from team_memberships where team_id = $1 and person_id = $2`, [TEAM, MANAGER])
    const manager = dbClientFor(MANAGER_AUTH)
    const after = await manager.from('daily_target_plans').insert({
      organization_id: ORG,
      revenue_identity_id: IDENTITY_IN,
      activity_type: 'proposal',
      target_count: 1,
      active: true,
      effective_from: '2026-01-01',
    })
    expect(after.error).not.toBeNull()
  })
})
