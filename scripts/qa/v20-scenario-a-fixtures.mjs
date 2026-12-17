/**
 * V20 acceptance scenario A — one representative, four assigned channel lanes.
 *
 *   Muhammad Aneeb · LinkedIn   connection_request 30, completed 18
 *   Hassan Saulat  · Upwork     application        10, completed  6
 *   Muhammad Aneeb · Email      email              30, completed 12
 *   Hassan Saulat  · Direct     application        20, completed  5
 *
 * Isolated: every id lives in the `0f…` range and the script only upserts or
 * deletes those rows. It never resets another fixture's data. Refuses any
 * non-local database.
 *
 *   node scripts/qa/v20-scenario-a-fixtures.mjs
 *   node scripts/qa/v20-scenario-a-fixtures.mjs --clean
 */
import pg from 'pg'
import { hashPassword } from 'better-auth/crypto'

const URL = process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_staging_local'
if (/aivencloud|relay_prod/i.test(URL)) {
  console.error(`refusing a non-local fixture target: ${URL}`)
  process.exit(2)
}

const PASSWORD = 'staging-password-1'
const ORG = '0f000000-4000-8000-0000-000000000001'
const REP = '0f000000-4000-8000-0000-000000000004'
const PERSON_ANEEB = '0f000000-4000-8000-0000-000000000011'
const PERSON_HASSAN = '0f000000-4000-8000-0000-000000000012'

const PROFILES = [
  ['0f000000-4000-8000-0000-000000000021', 'linkedin', 'Muhammad Aneeb · LinkedIn', PERSON_ANEEB],
  // profiles.platform is constrained to linkedin|upwork; the channel lives on
  // the revenue identity, so email / direct-apply reuse a permitted platform.
  ['0f000000-4000-8000-0000-000000000022', 'linkedin', 'Muhammad Aneeb · Email', PERSON_ANEEB],
  ['0f000000-4000-8000-0000-000000000023', 'upwork', 'Hassan Saulat · Upwork', PERSON_HASSAN],
  ['0f000000-4000-8000-0000-000000000024', 'linkedin', 'Hassan Saulat · Direct Apply', PERSON_HASSAN],
]

const IDENTITIES = [
  ['0f000000-4000-8000-0000-000000000031', 'aneeb-linkedin', 'Muhammad Aneeb · LinkedIn', 'linkedin', PROFILES[0][0], 'connection_request', 30, 18],
  ['0f000000-4000-8000-0000-000000000032', 'aneeb-email', 'Muhammad Aneeb · Email', 'email', PROFILES[1][0], 'email', 30, 12],
  ['0f000000-4000-8000-0000-000000000033', 'hassan-upwork', 'Hassan Saulat · Upwork', 'upwork', PROFILES[2][0], 'application', 10, 6],
  ['0f000000-4000-8000-0000-000000000034', 'hassan-direct-apply', 'Hassan Saulat · Direct Apply', 'direct_apply', PROFILES[3][0], 'application', 20, 5],
]

const PLAN_IDS = IDENTITIES.map((_, index) => `0f000000-4000-8000-0000-0000000001${String(index + 1).padStart(2, '0')}`)
const ASSIGNMENT_IDS = IDENTITIES.map((_, index) => `0f000000-4000-8000-0000-0000000002${String(index + 1).padStart(2, '0')}`)
const ACCOUNTABILITY_IDS = IDENTITIES.map((_, index) => `0f000000-4000-8000-0000-0000000003${String(index + 1).padStart(2, '0')}`)

const db = new pg.Client({ connectionString: URL })
await db.connect()

async function clean() {
  await db.query('begin')
  await db.query(`delete from daily_accountability where id = any($1)`, [ACCOUNTABILITY_IDS])
  await db.query(`delete from daily_target_plans where id = any($1)`, [PLAN_IDS])
  await db.query(`delete from identity_assignments where id = any($1)`, [ASSIGNMENT_IDS])
  await db.query(`delete from revenue_identities where id = any($1)`, [IDENTITIES.map((row) => row[0])])
  await db.query(`delete from profiles where id = any($1)`, [[...PROFILES.map((row) => row[0]), PERSON_ANEEB, PERSON_HASSAN]])
  await db.query(`delete from voice_profiles where organization_id = $1 and rep_id = $2`, [ORG, REP])
  await db.query(`delete from organization_roles where organization_id = $1 and person_id = $2`, [ORG, REP])
  await db.query(`delete from reps where id = $1`, [REP])
  await db.query(`delete from organization_operating_policy where organization_id = $1`, [ORG])
  await db.query(`delete from organizations where id = $1`, [ORG])
  await db.query(`delete from neon_auth.session where "userId" = $1`, [REP])
  await db.query(`delete from neon_auth.account where "userId" = $1`, [REP])
  await db.query(`delete from neon_auth."user" where id = $1`, [REP])
  await db.query('commit')
  console.log('cleaned V20 scenario A fixture rows')
}

async function provision() {
  const today = new Date().toISOString().slice(0, 10)
  const hash = await hashPassword(PASSWORD)
  await db.query('begin')

  await db.query(
    `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
     values ($1, 'V20 Scenario A', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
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
     values ($1, 'V20 Rep', 'rep.v20@org-a.test', true, now(), now())
     on conflict (id) do update set email = excluded.email`,
    [REP],
  )
  await db.query(
    `insert into neon_auth.account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
     values ($1, $2, 'credential', $3, $4, now(), now())
     on conflict ("accountId", "providerId") do update set password = excluded.password`,
    [REP, REP, REP, hash],
  )
  await db.query(
    `insert into reps (id, name, role, auth_user_id, organization_id, timezone, active)
     values ($1, 'V20 Rep', 'rep', $1, $2, 'UTC', true)
     on conflict (id) do update set auth_user_id = $1, organization_id = $2, role = 'rep', active = true`,
    [REP, ORG],
  )
  await db.query(
    `insert into organization_roles (id, organization_id, person_id, role, granted_by)
     values ($1, $2, $3, 'MEMBER', $3)
     on conflict (organization_id, person_id) do update set role = 'MEMBER'`,
    ['0f000000-4000-8000-0000-000000000009', ORG, REP],
  )
  await db.query(
    `insert into voice_profiles (id, rep_id, organization_id, style_card, sample_source, calibrated_at)
     values ($1, $2, $3, '{}', 'quiz', now())
     on conflict (rep_id) do nothing`,
    ['0f000000-4000-8000-0000-000000000008', REP, ORG],
  )

  // Canonical person profiles: the channel profiles point at these via person_id.
  for (const [id, name] of [
    [PERSON_ANEEB, 'Muhammad Aneeb'],
    [PERSON_HASSAN, 'Hassan Saulat'],
  ]) {
    await db.query(
      `insert into profiles (id, platform, label, organization_id, person_id, display_name, full_name, readiness)
       values ($1, 'linkedin', $2, $3, null, $2, $2, 'ready')
       on conflict (id) do update set display_name = excluded.display_name, full_name = excluded.full_name, person_id = null`,
      [id, name, ORG],
    )
  }
  for (const [id, platform, label, personId] of PROFILES) {
    await db.query(
      `insert into profiles (id, rep_id, platform, label, organization_id, person_id, display_name, full_name, readiness)
       values ($1, $2, $3, $4, $5, $6, $7, $7, 'ready')
       on conflict (id) do update set platform = excluded.platform, person_id = excluded.person_id,
         display_name = excluded.display_name, full_name = excluded.full_name, rep_id = excluded.rep_id`,
      [id, REP, platform, label, ORG, personId, label],
    )
  }
  for (const [id, slug, name, channel, profileId] of IDENTITIES) {
    await db.query(
      `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
       values ($1, $2, $3, $4, $5, $6, 'active')
       on conflict (id) do update set slug = excluded.slug, identity_name = excluded.identity_name,
         channel = excluded.channel, profile_id = excluded.profile_id, status = 'active'`,
      [id, ORG, slug, name, channel, profileId],
    )
  }
  for (const [index, [identityId, , , , , activityType, targetCount, completedCount]] of IDENTITIES.entries()) {
    await db.query(
      `insert into identity_assignments (id, organization_id, revenue_identity_id, rep_id, assigned_by, role, priority)
       values ($1, $2, $3, $4, $4, 'PRIMARY', 1)
       on conflict (revenue_identity_id, rep_id) do update set role = 'PRIMARY', priority = 1`,
      [ASSIGNMENT_IDS[index], ORG, identityId, REP],
    )
    await db.query(
      `insert into daily_target_plans (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, effective_from, created_by)
       values ($1, $2, $3, $4, $5, true, true, '2026-01-01', $6)
       on conflict (id) do update set target_count = excluded.target_count, activity_type = excluded.activity_type,
         targetable = true, active = true, effective_from = excluded.effective_from`,
      [PLAN_IDS[index], ORG, identityId, activityType, targetCount, REP],
    )
    await db.query(
      `insert into daily_accountability (id, organization_id, rep_id, revenue_identity_id, activity_type, target_date, target_count, completed_count, status, closed, source_event_ids)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'on_track', false, '{}')
       on conflict (id) do update set completed_count = excluded.completed_count, target_count = excluded.target_count,
         target_date = excluded.target_date, activity_type = excluded.activity_type`,
      [ACCOUNTABILITY_IDS[index], ORG, REP, identityId, activityType, today, targetCount, completedCount],
    )
  }

  await db.query('commit')
  console.log(`provisioned V20 scenario A: rep ${REP} · 4 lanes · ${today}`)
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
