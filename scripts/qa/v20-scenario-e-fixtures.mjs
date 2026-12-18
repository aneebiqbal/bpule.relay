/**
 * V20 acceptance scenario E — Fiverr / Contra optimization work.
 *
 * One organization with an administrator and a representative. Two configured
 * marketplace channels (Fiverr, Contra) are attached to one professional
 * identity. The owner assigns platform-specific optimization work through the
 * real drawer; the representative sees it on Today and records completions
 * through the real completion control.
 *
 * Isolated to the `08…` id range; `--clean` removes only those rows and refuses
 * any non-local database.
 *
 *   node scripts/qa/v20-scenario-e-fixtures.mjs
 *   node scripts/qa/v20-scenario-e-fixtures.mjs --clean
 */
import pg from 'pg'
import { hashPassword } from 'better-auth/crypto'

const URL = process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_staging_local'
if (/aivencloud|relay_prod/i.test(URL)) {
  console.error(`refusing a non-local fixture target: ${URL}`)
  process.exit(2)
}

const PASSWORD = 'staging-password-1'
const ORG = '08000000-4000-8000-0000-000000000001'
const ADMIN = '08000000-4000-8000-0000-000000000004'
const REP = '08000000-4000-8000-0000-000000000005'
const PERSON = '08000000-4000-8000-0000-000000000011'
const PROFILE = '08000000-4000-8000-0000-000000000021'
const CHANNEL_FIVERR = '08000000-4000-8000-0000-000000000041'
const CHANNEL_CONTRA = '08000000-4000-8000-0000-000000000042'
const IDENTITY_FIVERR = '08000000-4000-8000-0000-000000000031'
const IDENTITY_CONTRA = '08000000-4000-8000-0000-000000000032'
const ACTIVITY_GIG = '08000000-4000-8000-0000-000000000081'
const ACTIVITY_PORTFOLIO = '08000000-4000-8000-0000-000000000082'

const db = new pg.Client({ connectionString: URL })
await db.connect()

async function clean() {
  await db.query('begin')
  await db.query(`delete from daily_accountability where organization_id = $1`, [ORG])
  await db.query(`delete from daily_plan_allocations where organization_id = $1`, [ORG])
  await db.query(`delete from daily_target_plans where organization_id = $1`, [ORG])
  // Marketplace preparations reference reps with ON DELETE RESTRICT so the
  // approval/apply audit chain survives; remove them before the reps.
  await db.query(`delete from marketplace_preparations where organization_id = $1`, [ORG])
  await db.query(`delete from schedule_overrides where organization_id = $1`, [ORG])
  // Identities reference their channel with `on delete set null`; remove them
  // before the channel so the unique person/channel key never sees two rows
  // collapse onto the legacy enum at once.
  await db.query(`delete from identity_assignments where organization_id = $1`, [ORG])
  await db.query(`delete from revenue_identities where id = any($1)`, [[IDENTITY_FIVERR, IDENTITY_CONTRA]])
  await db.query(`delete from execution_activity_definitions where id = any($1)`, [[ACTIVITY_GIG, ACTIVITY_PORTFOLIO]])
  await db.query(`delete from execution_channels where id = any($1)`, [[CHANNEL_FIVERR, CHANNEL_CONTRA]])
  await db.query(`delete from profiles where id = any($1)`, [[PROFILE, PERSON]])
  await db.query(`delete from voice_profiles where organization_id = $1`, [ORG])
  await db.query(`delete from organization_roles where organization_id = $1`, [ORG])
  await db.query(`delete from reps where id = any($1)`, [[ADMIN, REP]])
  await db.query(`delete from organization_operating_policy where organization_id = $1`, [ORG])
  await db.query(`delete from organizations where id = $1`, [ORG])
  await db.query(`delete from neon_auth.session where "userId" = any($1)`, [[ADMIN, REP]])
  await db.query(`delete from neon_auth.account where "userId" = any($1)`, [[ADMIN, REP]])
  await db.query(`delete from neon_auth."user" where id = any($1)`, [[ADMIN, REP]])
  await db.query('commit')
  console.log('cleaned V20 scenario E fixture rows')
}

async function provision() {
  const hash = await hashPassword(PASSWORD)
  await db.query('begin')

  await db.query(
    `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
     values ($1, 'V20 Scenario E', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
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
    [ADMIN, 'V20 Admin E', 'admin.v20@org-e.test'],
    [REP, 'V20 Rep E', 'rep.v20@org-e.test'],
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
    ['08000000-4000-8000-0000-000000000009', ADMIN, 'OWNER'],
    ['08000000-4000-8000-0000-000000000010', REP, 'MEMBER'],
  ]) {
    await db.query(
      `insert into organization_roles (id, organization_id, person_id, role, granted_by)
       values ($1, $2, $3, $4, $3)
       on conflict (organization_id, person_id) do update set role = $4`,
      [id, ORG, person, role],
    )
  }
  for (const [id, rep] of [
    ['08000000-4000-8000-0000-000000000008', REP],
    ['08000000-4000-8000-0000-000000000018', ADMIN],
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
     values ($1, $2, 'linkedin', 'Madiha · Marketplaces', $3, $4, 'Madiha · Marketplaces', 'Madiha · Marketplaces', 'ready')
     on conflict (id) do update set platform = excluded.platform, person_id = excluded.person_id, display_name = excluded.display_name`,
    [PROFILE, REP, ORG, PERSON],
  )

  for (const [id, slug, name, description] of [
    [CHANNEL_FIVERR, 'fiverr', 'Fiverr', 'Fiverr gig research, preparation, optimization and buyer outcomes.'],
    [CHANNEL_CONTRA, 'contra', 'Contra', 'Contra profile readiness, applications and client outcomes.'],
  ]) {
    await db.query(
      `insert into execution_channels (id, organization_id, slug, name, description, template, operation_mode, enabled, identity_requirements, revision)
       values ($1, $2, $3, $4, $5, $3, 'manual_evidence', true, '{"identity_required":true}', 1)
       on conflict (id) do update set name = excluded.name, slug = excluded.slug, enabled = true`,
      [id, ORG, slug, name, description],
    )
  }
  for (const [id, channelId, key, label, effort] of [
    [ACTIVITY_GIG, CHANNEL_FIVERR, 'gig_optimized', 'Gigs optimized', 20],
    [ACTIVITY_PORTFOLIO, CHANNEL_CONTRA, 'portfolio_project', 'Portfolio projects added', 30],
  ]) {
    await db.query(
      `insert into execution_activity_definitions
         (id, channel_id, organization_id, key, label, description, counting_mode, evidence_policy, targetable, enabled, effort_minutes, recording_modes, version, effective_from)
       values ($1, $2, $3, $4, $5, null, 'approved_manual_external', 'human_confirmation', true, true, $6, '{manual}', 1, '2026-01-01')
       on conflict (id) do update set key = excluded.key, label = excluded.label, targetable = true, enabled = true`,
      [id, channelId, ORG, key, label, effort],
    )
  }

  for (const [id, slug, name, channelId] of [
    [IDENTITY_FIVERR, 'madiha-fiverr', 'Madiha · Fiverr', CHANNEL_FIVERR],
    [IDENTITY_CONTRA, 'madiha-contra', 'Madiha · Contra', CHANNEL_CONTRA],
  ]) {
    await db.query(
      `insert into revenue_identities (id, organization_id, slug, identity_name, channel, channel_id, profile_id, status)
       values ($1, $2, $3, $4, 'other', $5, $6, 'active')
       on conflict (id) do update set channel = 'other', channel_id = $5, profile_id = $6, status = 'active'`,
      [id, ORG, slug, name, channelId, PROFILE],
    )
    await db.query(
      `insert into identity_assignments (id, organization_id, revenue_identity_id, rep_id, assigned_by, role, priority)
       values ($1, $2, $3, $4, $4, 'OPERATOR', 1)
       on conflict (revenue_identity_id, rep_id) do update set role = 'OPERATOR'`,
      [`08000000-4000-8000-0000-00000000006${id === IDENTITY_FIVERR ? 1 : 2}`, ORG, id, REP],
    )
  }

  await db.query('commit')
  console.log(`provisioned V20 scenario E: org ${ORG} · Fiverr + Contra channels on one profile`)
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
