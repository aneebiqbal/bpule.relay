/**
 * V20.4 acceptance scenario G — reusable work templates through the real UI.
 *
 * Establishes one organization, an owner, two representatives and two channel
 * identities. It deliberately does NOT create a template or any requirement:
 * those are what the browser journey is testing.
 *
 * Isolated to the `0g…` id range; `--clean` removes only those rows.
 *
 *   node scripts/qa/v20-scenario-g-fixtures.mjs
 *   node scripts/qa/v20-scenario-g-fixtures.mjs --clean
 */
import pg from 'pg'
import { hashPassword } from 'better-auth/crypto'

const URL = process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_staging_local'
if (/aivencloud|relay_prod/i.test(URL)) {
  console.error(`refusing a non-local fixture target: ${URL}`)
  process.exit(2)
}

const PASSWORD = 'staging-password-1'
const ORG = '07000000-4000-8000-0000-000000000001'
const ADMIN = '07000000-4000-8000-0000-000000000004'
const REP_A = '07000000-4000-8000-0000-000000000005'
const REP_B = '07000000-4000-8000-0000-000000000006'
const PERSON = '07000000-4000-8000-0000-000000000011'
const PROFILE_A = '07000000-4000-8000-0000-000000000021'
const PROFILE_B = '07000000-4000-8000-0000-000000000022'
const IDENTITY_A = '07000000-4000-8000-0000-000000000031'
const IDENTITY_B = '07000000-4000-8000-0000-000000000032'
const CHANNEL = '07000000-4000-8000-0000-000000000041'

const db = new pg.Client({ connectionString: URL })
await db.connect()

async function clean() {
  await db.query('begin')
  await db.query(`delete from daily_plan_allocations where organization_id = $1`, [ORG])
  await db.query(`delete from daily_target_plans where organization_id = $1`, [ORG])
  await db.query(`delete from identity_assignments where organization_id = $1`, [ORG])
  await db.query(`delete from revenue_identities where organization_id = $1`, [ORG])
  await db.query(`delete from execution_activity_definitions where organization_id = $1`, [ORG])
  await db.query(`delete from execution_channels where id = $1`, [CHANNEL])
  await db.query(`delete from work_templates where organization_id = $1`, [ORG])
  await db.query(`delete from profiles where organization_id = $1`, [ORG])
  await db.query(`delete from voice_profiles where organization_id = $1`, [ORG])
  await db.query(`delete from organization_roles where organization_id = $1`, [ORG])
  await db.query(`delete from reps where id = any($1)`, [[ADMIN, REP_A, REP_B]])
  await db.query(`delete from organization_operating_policy where organization_id = $1`, [ORG])
  await db.query(`delete from organizations where id = $1`, [ORG])
  await db.query(`delete from neon_auth.session where "userId" = any($1)`, [[ADMIN, REP_A, REP_B]])
  await db.query(`delete from neon_auth.account where "userId" = any($1)`, [[ADMIN, REP_A, REP_B]])
  await db.query(`delete from neon_auth."user" where id = any($1)`, [[ADMIN, REP_A, REP_B]])
  await db.query('commit')
  console.log('cleaned V20.4 scenario G fixture rows')
}

async function provision() {
  const hash = await hashPassword(PASSWORD)
  await db.query('begin')
  await db.query(
    `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
     values ($1, 'V20.4 Scenario G', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
     on conflict (id) do update set working_days = excluded.working_days`,
    [ORG],
  )
  await db.query(
    `insert into organization_operating_policy (organization_id, timezone, working_days)
     values ($1, 'UTC', '{0,1,2,3,4,5,6}')
     on conflict (organization_id) do update set working_days = excluded.working_days, timezone = excluded.timezone`,
    [ORG],
  )

  const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  for (const [id, name, email] of [
    [ADMIN, 'V20.4 Admin G', `admin.v204-${RUN}@org-g.test`],
    [REP_A, 'V20.4 Rep A', `repa.v204-${RUN}@org-g.test`],
    [REP_B, 'V20.4 Rep B', `repb.v204-${RUN}@org-g.test`],
  ]) {
    await db.query(
      `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       values ($1, $2, $3, true, now(), now()) on conflict (id) do update set email = excluded.email`,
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
    ['07000000-4000-8000-0000-000000000009', ADMIN, 'OWNER'],
    ['07000000-4000-8000-0000-00000000000a', REP_A, 'MEMBER'],
    ['07000000-4000-8000-0000-00000000000b', REP_B, 'MEMBER'],
  ]) {
    await db.query(
      `insert into organization_roles (id, organization_id, person_id, role, granted_by)
       values ($1, $2, $3, $4, $3)
       on conflict (organization_id, person_id) do update set role = $4`,
      [id, ORG, person, role],
    )
  }
  // The shell requires a voice profile for every signed-in rep; without one the
  // layout redirects to /onboarding and no admin surface is reachable.
  for (const [id, rep] of [
    ['07000000-4000-8000-0000-000000000008', REP_A],
    ['07000000-4000-8000-0000-000000000018', REP_B],
    ['07000000-4000-8000-0000-000000000019', ADMIN],
  ]) {
    await db.query(
      `insert into voice_profiles (id, rep_id, organization_id, style_card, sample_source, calibrated_at)
       values ($1, $2, $3, '{}', 'quiz', now()) on conflict (rep_id) do nothing`,
      [id, rep, ORG],
    )
  }
  // Two distinct people: the V20 unique key is one active identity per
  // (person, channel), so a shared person could not hold the same channel twice.
  for (const [profileId, label] of [[PROFILE_A, 'Template Person · A'], [PROFILE_B, 'Template Person · B']]) {
    await db.query(
      `insert into profiles (id, platform, label, organization_id, person_id, display_name, full_name, readiness)
       values ($1, 'linkedin', $2, $3, null, $2, $2, 'ready')
       on conflict (id) do update set person_id = null, display_name = excluded.display_name`,
      [profileId, label, ORG],
    )
  }

  await db.query(
    `insert into execution_channels (id, organization_id, slug, name, template, operation_mode, enabled)
     values ($1, $2, 'scenario-g', 'Scenario G Channel', 'custom', 'manual_evidence', true)
     on conflict (id) do update set enabled = true`,
    [CHANNEL, ORG],
  )
  await db.query(
    `insert into execution_activity_definitions
       (channel_id, organization_id, key, label, counting_mode, evidence_policy, targetable, enabled, effort_minutes, recording_modes)
     values ($1, $2, 'dm', 'DMs', 'completed_task', 'internal_record', true, true, 3, '{manual}')
     on conflict do nothing`,
    [CHANNEL, ORG],
  )

  for (const [identityId, profileId, slug] of [
    [IDENTITY_A, PROFILE_A, 'template-person-a'],
    [IDENTITY_B, PROFILE_B, 'template-person-b'],
  ]) {
    await db.query(
      `insert into revenue_identities (id, organization_id, slug, identity_name, channel, channel_id, profile_id, status)
       values ($1, $2, $3, $3, 'other', $4, $5, 'active')
       on conflict (id) do update set channel_id = $4, profile_id = $5, status = 'active'`,
      [identityId, ORG, slug, CHANNEL, profileId],
    )
  }

  await db.query('commit')
  // The browser journey reads these; a fresh run must not reuse stale emails.
  const fs = await import('node:fs')
  fs.mkdirSync('artifacts/v20-scenario-g', { recursive: true })
  fs.writeFileSync('artifacts/v20-scenario-g/emails.json', JSON.stringify({
    admin: `admin.v204-${RUN}@org-g.test`,
    repA: `repa.v204-${RUN}@org-g.test`,
    repB: `repb.v204-${RUN}@org-g.test`,
  }, null, 2))
  console.log('provisioned V20.4 scenario G fixture')
}

if (process.argv.includes('--clean')) await clean()
else await provision()
await db.end()
