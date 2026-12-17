/**
 * V20 acceptance scenario B — a configured channel renders its own name.
 *
 * One organization with an administrator and a representative. The org owns a
 * custom channel ("Partner Research") with two targetable activities, attached
 * to a revenue identity whose legacy enum is `other`. The representative must
 * see the configured channel name on Today, never the "Other" fallback.
 *
 * Isolated: every id lives in the `0e…` range; `--clean` removes only those
 * rows. Refuses any non-local database.
 *
 *   node scripts/qa/v20-scenario-b-fixtures.mjs
 *   node scripts/qa/v20-scenario-b-fixtures.mjs --clean
 */
import pg from 'pg'
import { hashPassword } from 'better-auth/crypto'

const URL = process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_staging_local'
if (/aivencloud|relay_prod/i.test(URL)) {
  console.error(`refusing a non-local fixture target: ${URL}`)
  process.exit(2)
}

const PASSWORD = 'staging-password-1'
const ORG = '0e000000-4000-8000-0000-000000000001'
const ADMIN = '0e000000-4000-8000-0000-000000000004'
const REP = '0e000000-4000-8000-0000-000000000005'
const OPERATOR = '0e000000-4000-8000-0000-000000000006'
const PERSON = '0e000000-4000-8000-0000-000000000011'
const PROFILE = '0e000000-4000-8000-0000-000000000021'
const PROFILE2 = '0e000000-4000-8000-0000-000000000022'
const IDENTITY = '0e000000-4000-8000-0000-000000000031'
const IDENTITY2 = '0e000000-4000-8000-0000-000000000032'
const CHANNEL = '0e000000-4000-8000-0000-000000000041'
const PLAN = '0e000000-4000-8000-0000-000000000051'
const PLAN2 = '0e000000-4000-8000-0000-000000000052'
const ASSIGNMENT = '0e000000-4000-8000-0000-000000000061'
const ASSIGNMENT2 = '0e000000-4000-8000-0000-000000000062'
const ASSIGNMENT3 = '0e000000-4000-8000-0000-000000000063'
const ACCOUNTABILITY = '0e000000-4000-8000-0000-000000000071'
const ACCOUNTABILITY2 = '0e000000-4000-8000-0000-000000000072'
const ACTIVITY_RESEARCH = '0e000000-4000-8000-0000-000000000081'
const ACTIVITY_PROPOSAL = '0e000000-4000-8000-0000-000000000082'

const db = new pg.Client({ connectionString: URL })
await db.connect()

async function clean() {
  await db.query('begin')
  await db.query(`delete from execution_activity_aliases where activity_definition_id = any($1)`, [[ACTIVITY_RESEARCH, ACTIVITY_PROPOSAL]])
  await db.query(`delete from execution_activity_definitions where id = any($1)`, [[ACTIVITY_RESEARCH, ACTIVITY_PROPOSAL]])
  await db.query(`delete from execution_channels where id = $1`, [CHANNEL])
  await db.query(`delete from daily_accountability where id = any($1)`, [[ACCOUNTABILITY, ACCOUNTABILITY2]])
  await db.query(`delete from daily_target_plans where id = any($1)`, [[PLAN, PLAN2]])
  await db.query(`delete from identity_assignments where id = any($1)`, [[ASSIGNMENT, ASSIGNMENT2, ASSIGNMENT3]])
  await db.query(`delete from revenue_identities where id = any($1)`, [[IDENTITY, IDENTITY2]])
  await db.query(`delete from profiles where id = any($1)`, [[PROFILE, PROFILE2, PERSON]])
  await db.query(`delete from voice_profiles where organization_id = $1`, [ORG])
  await db.query(`delete from organization_roles where organization_id = $1`, [ORG])
  await db.query(`delete from reps where id = any($1)`, [[ADMIN, REP, OPERATOR]])
  await db.query(`delete from organization_operating_policy where organization_id = $1`, [ORG])
  await db.query(`delete from organizations where id = $1`, [ORG])
  await db.query(`delete from neon_auth.session where "userId" = any($1)`, [[ADMIN, REP, OPERATOR]])
  await db.query(`delete from neon_auth.account where "userId" = any($1)`, [[ADMIN, REP, OPERATOR]])
  await db.query(`delete from neon_auth."user" where id = any($1)`, [[ADMIN, REP, OPERATOR]])
  await db.query('commit')
  console.log('cleaned V20 scenario B fixture rows')
}

async function provision() {
  const today = new Date().toISOString().slice(0, 10)
  const hash = await hashPassword(PASSWORD)
  await db.query('begin')

  await db.query(
    `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
     values ($1, 'V20 Scenario B', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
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
    [ADMIN, 'V20 Admin', 'admin.v20@org-b.test'],
    [REP, 'V20 Rep', 'rep.v20@org-b.test'],
    [OPERATOR, 'V20 Operator', 'op.v20@org-b.test'],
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
  await db.query(
    `insert into organization_roles (id, organization_id, person_id, role, granted_by)
     values ($1, $2, $3, 'OWNER', $3)
     on conflict (organization_id, person_id) do update set role = 'OWNER'`,
    ['0e000000-4000-8000-0000-000000000009', ORG, ADMIN],
  )
  await db.query(
    `insert into organization_roles (id, organization_id, person_id, role, granted_by)
     values ($1, $2, $3, 'MEMBER', $3)
     on conflict (organization_id, person_id) do update set role = 'MEMBER'`,
    ['0e000000-4000-8000-0000-000000000010', ORG, REP],
  )
  await db.query(
    `insert into organization_roles (id, organization_id, person_id, role, granted_by)
     values ($1, $2, $3, 'MEMBER', $3)
     on conflict (organization_id, person_id) do update set role = 'MEMBER'`,
    ['0e000000-4000-8000-0000-000000000020', ORG, OPERATOR],
  )
  await db.query(
    `insert into voice_profiles (id, rep_id, organization_id, style_card, sample_source, calibrated_at)
     values ($1, $2, $3, '{}', 'quiz', now())
     on conflict (rep_id) do nothing`,
    ['0e000000-4000-8000-0000-000000000008', REP, ORG],
  )
  await db.query(
    `insert into voice_profiles (id, rep_id, organization_id, style_card, sample_source, calibrated_at)
     values ($1, $2, $3, '{}', 'quiz', now())
     on conflict (rep_id) do nothing`,
    ['0e000000-4000-8000-0000-000000000018', ADMIN, ORG],
  )
  await db.query(
    `insert into voice_profiles (id, rep_id, organization_id, style_card, sample_source, calibrated_at)
     values ($1, $2, $3, '{}', 'quiz', now())
     on conflict (rep_id) do nothing`,
    ['0e000000-4000-8000-0000-000000000028', OPERATOR, ORG],
  )

  await db.query(
    `insert into profiles (id, platform, label, organization_id, person_id, display_name, full_name, readiness)
     values ($1, 'linkedin', 'Muhammad Aneeb', $2, null, 'Muhammad Aneeb', 'Muhammad Aneeb', 'ready')
     on conflict (id) do update set display_name = excluded.display_name, full_name = excluded.full_name, person_id = null`,
    [PERSON, ORG],
  )
  await db.query(
    `insert into profiles (id, rep_id, platform, label, organization_id, person_id, display_name, full_name, readiness)
     values ($1, $2, 'linkedin', 'Muhammad Aneeb · Partner Research', $3, $4, 'Muhammad Aneeb · Partner Research', 'Muhammad Aneeb · Partner Research', 'ready')
     on conflict (id) do update set platform = excluded.platform, person_id = excluded.person_id, display_name = excluded.display_name`,
    [PROFILE, REP, ORG, PERSON],
  )

  // The custom channel the administrator created — org-scoped, stable id.
  await db.query(
    `insert into execution_channels (id, organization_id, slug, name, description, template, operation_mode, enabled, identity_requirements, revision)
     values ($1, $2, 'partner-research', 'Partner Research', 'Qualified agency research and confirmed introductions.', 'custom', 'manual_evidence', true, '{"identity_required":true}', 1)
     on conflict (id) do update set name = excluded.name, slug = excluded.slug, enabled = true`,
    [CHANNEL, ORG],
  )
  for (const [id, key, label, effort] of [
    [ACTIVITY_RESEARCH, 'agency_researched', 'Agencies researched', 3],
    [ACTIVITY_PROPOSAL, 'collaboration_proposal', 'Collaboration proposals prepared', 20],
  ]) {
    await db.query(
      `insert into execution_activity_definitions
         (id, channel_id, organization_id, key, label, description, counting_mode, evidence_policy, targetable, enabled, effort_minutes, recording_modes, version, effective_from)
       values ($1, $2, $3, $4, $5, null, 'distinct_prospect', 'internal_record', true, true, $6, '{manual}', 1, '2026-01-01')
       on conflict (id) do update set key = excluded.key, label = excluded.label, targetable = true, enabled = true`,
      [id, CHANNEL, ORG, key, label, effort],
    )
  }

  await db.query(
    `insert into revenue_identities (id, organization_id, slug, identity_name, channel, channel_id, profile_id, status)
     values ($1, $2, 'aneeb-partner-research', 'Muhammad Aneeb · Partner Research', 'other', $3, $4, 'active')
     on conflict (id) do update set channel = 'other', channel_id = $3, profile_id = $4, status = 'active'`,
    [IDENTITY, ORG, CHANNEL, PROFILE],
  )
  await db.query(
    `insert into identity_assignments (id, organization_id, revenue_identity_id, rep_id, assigned_by, role, priority)
     values ($1, $2, $3, $4, $4, 'PRIMARY', 1)
     on conflict (revenue_identity_id, rep_id) do update set role = 'PRIMARY'`,
    [ASSIGNMENT, ORG, IDENTITY, REP],
  )
  await db.query(
    `insert into daily_target_plans (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, effective_from, created_by)
     values ($1, $2, $3, 'agency_researched', 10, true, true, '2026-01-01', $4)
     on conflict (id) do update set target_count = 10, activity_type = 'agency_researched', targetable = true, active = true`,
    [PLAN, ORG, IDENTITY, REP],
  )
  await db.query(
    `insert into daily_accountability (id, organization_id, rep_id, revenue_identity_id, activity_type, target_date, target_count, completed_count, status, closed, source_event_ids)
     values ($1, $2, $3, $4, 'agency_researched', $5, 10, 3, 'on_track', false, '{}')
     on conflict (id) do update set completed_count = 3, target_count = 10, target_date = $5`,
    [ACCOUNTABILITY, ORG, REP, IDENTITY, today],
  )

  // A shared executable lane: the same identity has a primary and an operator
  // seat, so the lane requirement is the profile's, not one rep's personal target.
  await db.query(
    `insert into profiles (id, rep_id, platform, label, organization_id, person_id, display_name, full_name, readiness)
     values ($1, $2, 'linkedin', 'Muhammad Aneeb · Email', $3, $4, 'Muhammad Aneeb · Email', 'Muhammad Aneeb · Email', 'ready')
     on conflict (id) do update set platform = excluded.platform, person_id = excluded.person_id, display_name = excluded.display_name`,
    [PROFILE2, REP, ORG, PERSON],
  )
  await db.query(
    `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
     values ($1, $2, 'aneeb-email', 'Muhammad Aneeb · Email', 'email', $3, 'active')
     on conflict (id) do update set channel = 'email', profile_id = $3, status = 'active'`,
    [IDENTITY2, ORG, PROFILE2],
  )
  await db.query(
    `insert into identity_assignments (id, organization_id, revenue_identity_id, rep_id, assigned_by, role, priority)
     values ($1, $2, $3, $4, $4, 'PRIMARY', 1)
     on conflict (revenue_identity_id, rep_id) do update set role = 'PRIMARY'`,
    [ASSIGNMENT3, ORG, IDENTITY2, REP],
  )
  await db.query(
    `insert into identity_assignments (id, organization_id, revenue_identity_id, rep_id, assigned_by, role, priority)
     values ($1, $2, $3, $4, $4, 'OPERATOR', 2)
     on conflict (revenue_identity_id, rep_id) do update set role = 'OPERATOR'`,
    [ASSIGNMENT2, ORG, IDENTITY2, OPERATOR],
  )
  await db.query(
    `insert into daily_target_plans (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, effective_from, created_by)
     values ($1, $2, $3, 'email', 30, true, true, '2026-01-01', $4)
     on conflict (id) do update set target_count = 30, activity_type = 'email', targetable = true, active = true`,
    [PLAN2, ORG, IDENTITY2, REP],
  )
  await db.query(
    `insert into daily_accountability (id, organization_id, rep_id, revenue_identity_id, activity_type, target_date, target_count, completed_count, status, closed, source_event_ids)
     values ($1, $2, $3, $4, 'email', $5, 30, 0, 'on_track', false, '{}')
     on conflict (id) do update set completed_count = 0, target_count = 30, target_date = $5`,
    [ACCOUNTABILITY2, ORG, REP, IDENTITY2, today],
  )

  await db.query('commit')
  console.log(`provisioned V20 scenario B: org ${ORG} · channel Partner Research · 3/10 · shared Email lane`)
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
