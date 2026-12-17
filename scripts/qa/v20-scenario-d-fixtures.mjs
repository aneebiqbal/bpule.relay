/**
 * V20 acceptance scenario D — Direct Apply submission is credited once.
 *
 * One organization and a representative with a Direct Apply channel lane. A
 * captured job exists; confirming the application must credit the canonical
 * daily ledger exactly once, and preparing it must never credit a submission.
 *
 * Isolated to the `09…` id range; `--clean` removes only those rows and refuses
 * any non-local database.
 *
 *   node scripts/qa/v20-scenario-d-fixtures.mjs
 *   node scripts/qa/v20-scenario-d-fixtures.mjs --clean
 */
import pg from 'pg'
import { hashPassword } from 'better-auth/crypto'

const URL = process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_staging_local'
if (/aivencloud|relay_prod/i.test(URL)) {
  console.error(`refusing a non-local fixture target: ${URL}`)
  process.exit(2)
}

const PASSWORD = 'staging-password-1'
const ORG = '09000000-4000-8000-0000-000000000001'
const REP = '09000000-4000-8000-0000-000000000005'
const PERSON = '09000000-4000-8000-0000-000000000011'
const PROFILE = '09000000-4000-8000-0000-000000000021'
const IDENTITY = '09000000-4000-8000-0000-000000000031'
const PLAN = '09000000-4000-8000-0000-000000000051'
const ACCOUNT = '09000000-4000-8000-0000-000000000071'
const JOB = '09000000-4000-8000-0000-000000000091'
const SOURCE = '09-v20-scenario-d'

const db = new pg.Client({ connectionString: URL })
await db.connect()

async function clean() {
  await db.query('begin')
  await db.query(`delete from applications where job_id = $1`, [JOB])
  await db.query(`delete from daily_accountability where id = $1`, [ACCOUNT])
  await db.query(`delete from daily_target_plans where id = $1`, [PLAN])
  await db.query(`delete from identity_assignments where organization_id = $1`, [ORG])
  await db.query(`delete from revenue_identities where id = $1`, [IDENTITY])
  await db.query(`delete from jobs where id = $1`, [JOB])
  await db.query(`delete from job_sources where id = $1`, [SOURCE])
  await db.query(`delete from profiles where id = any($1)`, [[PROFILE, PERSON]])
  await db.query(`delete from voice_profiles where organization_id = $1`, [ORG])
  await db.query(`delete from organization_roles where organization_id = $1`, [ORG])
  await db.query(`delete from reps where id = any($1)`, [[REP]])
  await db.query(`delete from organization_operating_policy where organization_id = $1`, [ORG])
  await db.query(`delete from organizations where id = $1`, [ORG])
  await db.query(`delete from neon_auth.session where "userId" = any($1)`, [[REP]])
  await db.query(`delete from neon_auth.account where "userId" = any($1)`, [[REP]])
  await db.query(`delete from neon_auth."user" where id = any($1)`, [[REP]])
  await db.query('commit')
  console.log('cleaned V20 scenario D fixture rows')
}

async function provision() {
  const today = new Date().toISOString().slice(0, 10)
  const hash = await hashPassword(PASSWORD)
  await db.query('begin')

  await db.query(
    `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
     values ($1, 'V20 Scenario D', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
     on conflict (id) do update set working_days = excluded.working_days`,
    [ORG],
  )
  await db.query(
    `insert into organization_operating_policy (organization_id, timezone, working_days)
     values ($1, 'UTC', '{0,1,2,3,4,5,6}')
     on conflict (organization_id) do update set working_days = excluded.working_days, timezone = excluded.timezone`,
    [ORG],
  )

  await db.query(
    `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
     values ($1, 'V20 Rep D', 'rep.v20@org-d.test', true, now(), now())
     on conflict (id) do update set email = excluded.email`,
    [REP],
  )
  await db.query(
    `insert into neon_auth.account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
     values ($1, $2, 'credential', $2, $3, now(), now())
     on conflict ("accountId", "providerId") do update set password = excluded.password`,
    [REP, REP, hash],
  )
  await db.query(
    `insert into reps (id, name, role, auth_user_id, organization_id, timezone, active)
     values ($1, 'V20 Rep D', 'rep', $1, $2, 'UTC', true)
     on conflict (id) do update set auth_user_id = $1, organization_id = $2, active = true`,
    [REP, ORG],
  )
  await db.query(
    `insert into organization_roles (id, organization_id, person_id, role, granted_by)
     values ($1, $2, $3, 'MEMBER', $3)
     on conflict (organization_id, person_id) do update set role = 'MEMBER'`,
    ['09000000-4000-8000-0000-000000000010', ORG, REP],
  )
  await db.query(
    `insert into voice_profiles (id, rep_id, organization_id, style_card, sample_source, calibrated_at)
     values ($1, $2, $3, '{}', 'quiz', now())
     on conflict (rep_id) do nothing`,
    ['09000000-4000-8000-0000-000000000008', REP, ORG],
  )

  await db.query(
    `insert into profiles (id, platform, label, organization_id, person_id, display_name, full_name, readiness)
     values ($1, 'linkedin', 'Daniyal', $2, null, 'Daniyal', 'Daniyal', 'ready')
     on conflict (id) do update set display_name = excluded.display_name, full_name = excluded.full_name, person_id = null`,
    [PERSON, ORG],
  )
  await db.query(
    `insert into profiles (id, rep_id, platform, label, organization_id, person_id, display_name, full_name, readiness)
     values ($1, $2, 'linkedin', 'Daniyal · Direct Apply', $3, $4, 'Daniyal · Direct Apply', 'Daniyal · Direct Apply', 'ready')
     on conflict (id) do update set platform = excluded.platform, person_id = excluded.person_id, display_name = excluded.display_name`,
    [PROFILE, REP, ORG, PERSON],
  )

  await db.query(
    `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
     values ($1, $2, 'daniyal-direct-apply', 'Daniyal · Direct Apply', 'direct_apply', $3, 'active')
     on conflict (id) do update set channel = 'direct_apply', profile_id = $3, status = 'active'`,
    [IDENTITY, ORG, PROFILE],
  )
  await db.query(
    `insert into identity_assignments (id, organization_id, revenue_identity_id, rep_id, assigned_by, role, priority)
     values ($1, $2, $3, $4, $4, 'OPERATOR', 1)
     on conflict (revenue_identity_id, rep_id) do update set role = 'OPERATOR'`,
    ['09000000-4000-8000-0000-000000000061', ORG, IDENTITY, REP],
  )
  await db.query(
    `insert into daily_target_plans (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, effective_from, created_by)
     values ($1, $2, $3, 'application_submitted', 20, true, true, '2026-01-01', $4)
     on conflict (id) do update set target_count = 20, active = true, effective_until = null`,
    [PLAN, ORG, IDENTITY, REP],
  )
  await db.query(
    `insert into daily_accountability (id, organization_id, rep_id, revenue_identity_id, activity_type, target_date, target_count, completed_count, status, closed, source_event_ids)
     values ($1, $2, $3, $4, 'application_submitted', $5, 20, 0, 'on_track', false, '{}')
     on conflict (id) do update set completed_count = 0, target_count = 20, target_date = $5, source_event_ids = '{}'`,
    [ACCOUNT, ORG, REP, IDENTITY, today],
  )

  await db.query(
    `insert into job_sources (id, name, kind, enabled, interval_secs)
     values ($1, 'V20 Scenario D', 'manual', true, 3600)
     on conflict (id) do nothing`,
    [SOURCE],
  )
  await db.query(
    `insert into jobs (id, source_id, source_job_id, title, company, apply_url, source_url, verification_status)
     values ($1, $2, 'job-1', 'Senior Engineer', 'Acme', 'https://acme.test/apply', 'https://acme.test/job', 'verified_open')
     on conflict (id) do nothing`,
    [JOB, SOURCE],
  )

  await db.query('commit')
  console.log(`provisioned V20 scenario D: org ${ORG} · Direct Apply lane 0/20 · one captured job`)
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
