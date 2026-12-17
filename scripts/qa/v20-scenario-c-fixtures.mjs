/**
 * V20 acceptance scenario C — safe assignment removal through the real admin UI.
 *
 * One organization, an administrator and a representative. The representative
 * holds two channels:
 *   A — no recorded work        → hard delete is allowed
 *   B — 5 completed records     → only "end future work" is allowed
 *
 * Isolated to the `0c…` id range; `--clean` removes only those rows and refuses
 * any non-local database.
 *
 *   node scripts/qa/v20-scenario-c-fixtures.mjs
 *   node scripts/qa/v20-scenario-c-fixtures.mjs --clean
 */
import pg from 'pg'
import { hashPassword } from 'better-auth/crypto'

const URL = process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_staging_local'
if (/aivencloud|relay_prod/i.test(URL)) {
  console.error(`refusing a non-local fixture target: ${URL}`)
  process.exit(2)
}

const PASSWORD = 'staging-password-1'
const ORG = '0c000000-4000-8000-0000-000000000001'
const ADMIN = '0c000000-4000-8000-0000-000000000004'
const REP = '0c000000-4000-8000-0000-000000000005'
const PERSON = '0c000000-4000-8000-0000-000000000011'
const PROFILE_A = '0c000000-4000-8000-0000-000000000021'
const PROFILE_B = '0c000000-4000-8000-0000-000000000022'
const IDENTITY_A = '0c000000-4000-8000-0000-000000000031'
const IDENTITY_B = '0c000000-4000-8000-0000-000000000032'
const PLAN_A = '0c000000-4000-8000-0000-000000000051'
const PLAN_B = '0c000000-4000-8000-0000-000000000052'
const ASSIGN_A = '0c000000-4000-8000-0000-000000000061'
const ASSIGN_B = '0c000000-4000-8000-0000-000000000062'
const ACCOUNT_B = '0c000000-4000-8000-0000-000000000071'

const db = new pg.Client({ connectionString: URL })
await db.connect()

async function clean() {
  await db.query('begin')
  await db.query(`delete from daily_accountability where id = any($1)`, [[ACCOUNT_B]])
  await db.query(`delete from daily_target_plans where id = any($1)`, [[PLAN_A, PLAN_B]])
  await db.query(`delete from identity_assignments where id = any($1)`, [[ASSIGN_A, ASSIGN_B]])
  await db.query(`delete from revenue_identities where id = any($1)`, [[IDENTITY_A, IDENTITY_B]])
  await db.query(`delete from profiles where id = any($1)`, [[PROFILE_A, PROFILE_B, PERSON]])
  await db.query(`delete from voice_profiles where organization_id = $1`, [ORG])
  await db.query(`delete from organization_roles where organization_id = $1`, [ORG])
  await db.query(`delete from reps where id = any($1)`, [[ADMIN, REP]])
  await db.query(`delete from organization_operating_policy where organization_id = $1`, [ORG])
  await db.query(`delete from organizations where id = $1`, [ORG])
  await db.query(`delete from neon_auth.session where "userId" = any($1)`, [[ADMIN, REP]])
  await db.query(`delete from neon_auth.account where "userId" = any($1)`, [[ADMIN, REP]])
  await db.query(`delete from neon_auth."user" where id = any($1)`, [[ADMIN, REP]])
  await db.query('commit')
  console.log('cleaned V20 scenario C fixture rows')
}

async function provision() {
  const today = new Date().toISOString().slice(0, 10)
  const hash = await hashPassword(PASSWORD)
  await db.query('begin')

  await db.query(
    `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
     values ($1, 'V20 Scenario C', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
     on conflict (id) do update set working_days = excluded.working_days`,
    [ORG],
  )
  await db.query(
    `insert into organization_operating_policy (organization_id, timezone, working_days)
     values ($1, 'UTC', '{0,1,2,3,4,5,6}')
     on conflict (organization_id) do update set working_days = excluded.working_days, timezone = excluded.timezone`,
    [ORG],
  )

  for (const [id, name, email] of [
    [ADMIN, 'V20 Admin C', 'admin.v20@org-c.test'],
    [REP, 'V20 Rep C', 'rep.v20@org-c.test'],
  ]) {
    await db.query(
      `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       values ($1, $2, $3, true, now(), now())
       on conflict (id) do update set email = excluded.email`,
      [id, name, email],
    )
    await db.query(
      `insert into neon_auth.account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
       values ($1, $2, 'credential', $2, $3, now(), now())
       on conflict ("accountId", "providerId") do update set password = excluded.password`,
      [id, id, hash],
    )
    await db.query(
      `insert into reps (id, name, role, auth_user_id, organization_id, timezone, active)
       values ($1, $2, 'rep', $1, $3, 'UTC', true)
       on conflict (id) do update set auth_user_id = $1, organization_id = $3, active = true`,
      [id, name, ORG],
    )
  }
  for (const [id, person, role] of [
    ['0c000000-4000-8000-0000-000000000009', ADMIN, 'OWNER'],
    ['0c000000-4000-8000-0000-000000000010', REP, 'MEMBER'],
  ]) {
    await db.query(
      `insert into organization_roles (id, organization_id, person_id, role, granted_by)
       values ($1, $2, $3, $4, $3)
       on conflict (organization_id, person_id) do update set role = $4`,
      [id, ORG, person, role],
    )
  }
  for (const [id, rep] of [
    ['0c000000-4000-8000-0000-000000000008', REP],
    ['0c000000-4000-8000-0000-000000000018', ADMIN],
  ]) {
    await db.query(
      `insert into voice_profiles (id, rep_id, organization_id, style_card, sample_source, calibrated_at)
       values ($1, $2, $3, '{}', 'quiz', now())
       on conflict (rep_id) do nothing`,
      [id, rep, ORG],
    )
  }

  await db.query(
    `insert into profiles (id, platform, label, organization_id, person_id, display_name, full_name, readiness)
     values ($1, 'linkedin', 'Madiha', $2, null, 'Madiha', 'Madiha', 'ready')
     on conflict (id) do update set display_name = excluded.display_name, full_name = excluded.full_name, person_id = null`,
    [PERSON, ORG],
  )
  await db.query(
    `insert into profiles (id, rep_id, platform, label, organization_id, person_id, display_name, full_name, readiness)
     values ($1, $2, 'linkedin', 'Madiha · LinkedIn', $3, $4, 'Madiha · LinkedIn', 'Madiha · LinkedIn', 'ready')
     on conflict (id) do update set platform = excluded.platform, person_id = excluded.person_id, display_name = excluded.display_name`,
    [PROFILE_A, REP, ORG, PERSON],
  )
  await db.query(
    `insert into profiles (id, rep_id, platform, label, organization_id, person_id, display_name, full_name, readiness)
     values ($1, $2, 'linkedin', 'Madiha · Email', $3, $4, 'Madiha · Email', 'Madiha · Email', 'ready')
     on conflict (id) do update set platform = excluded.platform, person_id = excluded.person_id, display_name = excluded.display_name`,
    [PROFILE_B, REP, ORG, PERSON],
  )

  // A: unstarted — no accountability row at all.
  await db.query(
    `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
     values ($1, $2, 'madiha-linkedin', 'Madiha · LinkedIn', 'linkedin', $3, 'active')
     on conflict (id) do update set channel = 'linkedin', profile_id = $3, status = 'active'`,
    [IDENTITY_A, ORG, PROFILE_A],
  )
  await db.query(
    `insert into identity_assignments (id, organization_id, revenue_identity_id, rep_id, assigned_by, role, priority)
     values ($1, $2, $3, $4, $4, 'OPERATOR', 1)
     on conflict (revenue_identity_id, rep_id) do update set role = 'OPERATOR'`,
    [ASSIGN_A, ORG, IDENTITY_A, REP],
  )
  await db.query(
    `insert into daily_target_plans (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, effective_from, created_by)
     values ($1, $2, $3, 'connection_request', 30, true, true, '2026-01-01', $4)
     on conflict (id) do update set target_count = 30, active = true, effective_until = null`,
    [PLAN_A, ORG, IDENTITY_A, REP],
  )

  // B: recorded history — 5 completed, so deletion must be refused.
  await db.query(
    `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
     values ($1, $2, 'madiha-email', 'Madiha · Email', 'email', $3, 'active')
     on conflict (id) do update set channel = 'email', profile_id = $3, status = 'active'`,
    [IDENTITY_B, ORG, PROFILE_B],
  )
  await db.query(
    `insert into identity_assignments (id, organization_id, revenue_identity_id, rep_id, assigned_by, role, priority)
     values ($1, $2, $3, $4, $4, 'OPERATOR', 1)
     on conflict (revenue_identity_id, rep_id) do update set role = 'OPERATOR'`,
    [ASSIGN_B, ORG, IDENTITY_B, REP],
  )
  await db.query(
    `insert into daily_target_plans (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, effective_from, created_by)
     values ($1, $2, $3, 'email', 30, true, true, '2026-01-01', $4)
     on conflict (id) do update set target_count = 30, active = true, effective_until = null`,
    [PLAN_B, ORG, IDENTITY_B, REP],
  )
  await db.query(
    `insert into daily_accountability (id, organization_id, rep_id, revenue_identity_id, activity_type, target_date, target_count, completed_count, status, closed, source_event_ids)
     values ($1, $2, $3, $4, 'email', $5, 30, 5, 'on_track', false, '{}')
     on conflict (id) do update set completed_count = 5, target_count = 30, target_date = $5`,
    [ACCOUNT_B, ORG, REP, IDENTITY_B, today],
  )

  await db.query('commit')
  console.log(`provisioned V20 scenario C: org ${ORG} · unstarted LinkedIn lane · history Email lane`)
}

try {
  if (process.argv.includes('--clean')) await clean()
  else await provision()
} catch (error) {
  await db.query('rollback').catch(() => {})
  console.error(error)
  process.exitCode = 1
} finally {
  await db.end()
}
