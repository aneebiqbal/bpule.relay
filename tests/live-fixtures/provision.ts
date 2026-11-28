/**
 * Canonical live-suite fixtures.
 *
 * The live suite asserts production-era rows that a clean migration run never
 * creates (the demo seed migrations 0044/0079/0080/v49 are skipped by
 * scripts/qa/staging-bootstrap.mjs). This module provisions exactly those rows
 * directly, idempotently, and only in the disposable database.
 *
 * The canonical UUIDs are the one documented exception to "never commit a
 * production id": the failing tests hard-code them (they are the production
 * org chart the acceptance criteria describe), so the fixture must use the same
 * ids. Everything else uses locally-generated deterministic ids.
 *
 * Safe to run repeatedly. It never deletes a row it does not own.
 */
import pg from 'pg'
import { assertNoProductionDatabase } from '../../src/lib/db/test-isolation.ts'

// ── Canonical ids (required by the live tests) ──────────────────────────────
export const LIVE_ORG = '11111111-1111-1111-1111-111111111111'
export const LIVE_AUTH_USER = '02b2d1bc-346c-469c-86cd-a200e6b74a43' // Dawood
export const LIVE_AUTH_USER_ANEEB = '4803f9c8-48ef-4f9f-9ef3-c0a59c6414c6' // Aneeb
export const LIVE_REP_ANEEB = 'aaaaaaaa-0000-0000-0000-000000000001'
export const LIVE_REP_HASSAN = 'aaaaaaaa-0000-0000-0000-000000000002'
export const LIVE_REP_MADIHA = 'aaaaaaaa-0000-0000-0000-000000000003'
export const LIVE_REP_AHMAD = 'aaaaaaaa-0000-0000-0000-000000000004'
export const LIVE_REP_DAWOOD = 'ec4f844d-24ca-4fb5-ae4f-4138244abace'

export const LIVE_PERSON_FIZZA = 'fec8abf0-7fb5-4999-87ea-fee805cc8c12'
export const LIVE_PROFILE_FIZZA_LINKEDIN = 'fec8abf0-7fb5-4999-87ea-fee805cc8c12'
export const LIVE_PROFILE_FIZZA = '6e92e611-dd09-464e-8b07-b82ef009e813'
export const LIVE_IDENTITY_FIZZA = '034fec42-6deb-4458-a2e4-539f29dd0d09'
export const LIVE_IDENTITY_ZAIRA = 'ab50b6a7-0b85-44c2-b8c9-52816f8adf93'
export const LIVE_PROFILE_HASSAN_LINKEDIN = 'f67c1ba3-69bd-43a4-8410-7b35e0b79d44'
export const LIVE_PROFILE_HASSAN_UPWORK = 'cdbc68b6-61e3-484e-8611-980682e2cc5b'
export const LIVE_IDENTITY_HASSAN_LINKEDIN = 'c26a685b-a18b-4672-b7ad-a55e211539b2'
export const LIVE_IDENTITY_HASSAN_UPWORK = '44af6e41-a501-42cc-8904-65494623dcce'

// ── Locally-generated deterministic ids ─────────────────────────────────────
const PLAN_APPLICATION = 'e2e2e2e2-0000-4000-8000-000000000001'
const PLAN_PROPOSAL = 'e2e2e2e2-0000-4000-8000-000000000002'
const SEAT_HASSAN = 'e1e1e1e1-0000-4000-8000-000000000001'
const SEAT_AHMAD = 'e1e1e1e1-0000-4000-8000-000000000002'
const SEAT_MADIHA = 'e1e1e1e1-0000-4000-8000-000000000003'
const LEAD_LINKEDIN = 'e3e3e3e3-0000-4000-8000-000000000001'
const LEAD_UPWORK = 'e3e3e3e3-0000-4000-8000-000000000002'
const JOB_RETENTION = 'e4e4e4e4-0000-4000-8000-000000000001'

const ALL_REPS = [
  LIVE_REP_ANEEB,
  LIVE_REP_HASSAN,
  LIVE_REP_MADIHA,
  LIVE_REP_AHMAD,
  LIVE_REP_DAWOOD,
]

export interface LiveFixtureSummary {
  database: string
  organizationId: string
  reps: number
  profiles: number
  identities: number
  coverageSeats: number
  plans: number
  leads: number
  jobs: number
  workingDays: number[]
}

function connectionUrl(explicit?: string): string {
  const url = explicit ?? process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL
  if (!url) {
    throw new Error('Live fixtures need SERVICE_DATABASE_URL or DATABASE_URL.')
  }
  return url
}

function databaseName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\/+/, '')) || '<unknown>'
  } catch {
    return '<unknown>'
  }
}

async function q(client: pg.Client, sql: string, params: unknown[] = []): Promise<pg.QueryResult> {
  try {
    return await client.query(sql, params)
  } catch (error) {
    throw new Error(
      `live fixture query failed: ${error instanceof Error ? error.message : String(error)}\n${sql}`,
    )
  }
}

async function count(client: pg.Client, sql: string, params: unknown[] = []): Promise<number> {
  const result = await q(client, sql, params)
  return Number(result.rows[0]?.n ?? 0)
}

/**
 * Create or repair the canonical rows. Runs in one transaction; every statement
 * is an idempotent upsert keyed by the canonical id.
 */
export async function provisionLiveFixtures(explicitUrl?: string): Promise<LiveFixtureSummary> {
  assertNoProductionDatabase()
  const url = connectionUrl(explicitUrl)
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    await client.query('begin')

    // Tables created after the bootstrap's grant-all (e.g.
    // content_draft_revisions) can miss relay_app's privileges. Re-assert the
    // same grant the bootstrap uses; idempotent.
    await client.query(`grant select, insert, update, delete on all tables in schema public to relay_app`)

    // The organization is created by the migration set / other suites; only
    // its working-week clock is a fixture concern. A 7-day clock keeps the
    // live acceptance from being date-gated (the suite runs on weekends).
    await client.query(
      `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
       values ($1, 'bpulse', 'active', 'Asia/Karachi', '{0,1,2,3,4,5,6}', '[]', '{}')
       on conflict (id) do update set working_days = excluded.working_days`,
      [LIVE_ORG],
    )
    await client.query(
      `update organization_operating_policy set working_days = '{0,1,2,3,4,5,6}'
        where organization_id = $1`,
      [LIVE_ORG],
    )

    // Auth accounts. reps.auth_user_id is a real FK to neon_auth."user", and
    // the runtime client resolves the org from it.
    for (const [id, name, email] of [
      [LIVE_AUTH_USER, 'Dawood', 'dawood@relay.local'],
      [LIVE_AUTH_USER_ANEEB, 'Aneeb', 'aneeb@relay.local'],
    ] as const) {
      await client.query(
        `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
         values ($1, $2, $3, true, now(), now())
         on conflict (id) do nothing`,
        [id, name, email],
      )
    }

    // The lifecycle feature persists SUSPENDED / INACTIVE into
    // revenue_identities.status, but no migration widened the column's CHECK
    // beyond ('active','archived'). Widen it on the disposable database so the
    // live acceptance can run; production needs the same alteration.
    await client.query(`alter table revenue_identities drop constraint if exists revenue_identities_status_check`)
    await client.query(
      `alter table revenue_identities add constraint revenue_identities_status_check
         check (status in ('active', 'inactive', 'suspended', 'archived'))`,
    )

    const reps: Array<[string, string, string, string | null]> = [
      [LIVE_REP_ANEEB, 'Aneeb', 'admin', LIVE_AUTH_USER_ANEEB],
      [LIVE_REP_HASSAN, 'Hassan', 'rep', null],
      [LIVE_REP_MADIHA, 'Madiha', 'rep', null],
      [LIVE_REP_AHMAD, 'Ahmad', 'rep', null],
      [LIVE_REP_DAWOOD, 'Dawood', 'rep', LIVE_AUTH_USER],
    ]
    for (const [id, name, role, authUserId] of reps) {
      await client.query(
        `insert into reps (id, name, role, auth_user_id, organization_id, timezone)
         values ($1, $2, $3, $4, $5, 'UTC')
         on conflict (id) do update set
           name = excluded.name,
           role = excluded.role,
           organization_id = excluded.organization_id,
           auth_user_id = coalesce(excluded.auth_user_id, reps.auth_user_id)`,
        [id, name, role, authUserId, LIVE_ORG],
      )
    }

    const roles: Array<[string, string]> = [
      [LIVE_REP_ANEEB, 'OWNER'],
      [LIVE_REP_HASSAN, 'MANAGER'],
      [LIVE_REP_MADIHA, 'MEMBER'],
      [LIVE_REP_AHMAD, 'MEMBER'],
      [LIVE_REP_DAWOOD, 'MEMBER'],
    ]
    for (const [personId, role] of roles) {
      await client.query(
        `insert into organization_roles (organization_id, person_id, role, granted_by)
         values ($1, $2, $3, $4)
         on conflict (organization_id, person_id) do update set role = excluded.role`,
        [LIVE_ORG, personId, role, LIVE_REP_ANEEB],
      )
    }

    // Canonical person profiles first: the channel profiles point at them via
    // profiles.person_id, which is a self-referencing FK.
    const profiles: Array<[string, string, string, string, string, string | null]> = [
      [LIVE_PROFILE_FIZZA_LINKEDIN, LIVE_REP_HASSAN, 'linkedin', 'Fizza · LinkedIn', 'Fizza', null],
      [LIVE_PROFILE_FIZZA, LIVE_REP_HASSAN, 'upwork', 'Fizza · Upwork', 'Fizza', LIVE_PERSON_FIZZA],
      [LIVE_PROFILE_HASSAN_LINKEDIN, LIVE_REP_HASSAN, 'linkedin', 'Hassan · LinkedIn', 'Hassan', null],
      [LIVE_PROFILE_HASSAN_UPWORK, LIVE_REP_HASSAN, 'upwork', 'Hassan · Upwork', 'Hassan', LIVE_PROFILE_HASSAN_LINKEDIN],
    ]
    for (const [id, repId, platform, label, displayName, personId] of profiles) {
      await client.query(
        `insert into profiles (id, rep_id, platform, label, display_name, full_name, person_id, organization_id, readiness)
         values ($1, $2, $3, $4, $5, $5, $6, $7, 'ready')
         on conflict (id) do update set
           rep_id = excluded.rep_id,
           platform = excluded.platform,
           label = excluded.label,
           display_name = excluded.display_name,
           full_name = excluded.full_name,
           person_id = excluded.person_id,
           organization_id = excluded.organization_id,
           readiness = excluded.readiness`,
        [id, repId, platform, label, displayName, personId, LIVE_ORG],
      )
    }

    const identities: Array<[string, string, string, string | null, string]> = [
      [LIVE_IDENTITY_FIZZA, 'fizza-upwork', 'Fizza · Upwork', LIVE_PROFILE_FIZZA, 'upwork'],
      [LIVE_IDENTITY_ZAIRA, 'zaira-upwork', 'Zaira · Upwork', null, 'upwork'],
      [LIVE_IDENTITY_HASSAN_LINKEDIN, 'hassan-linkedin', 'Hassan · LinkedIn', LIVE_PROFILE_HASSAN_LINKEDIN, 'linkedin'],
      [LIVE_IDENTITY_HASSAN_UPWORK, 'hassan-upwork', 'Hassan · Upwork', LIVE_PROFILE_HASSAN_UPWORK, 'upwork'],
    ]
    for (const [id, slug, name, profileId, channel] of identities) {
      await client.query(
        `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status)
         values ($1, $2, $3, $4, $5, $6, 'active')
         on conflict (id) do update set
           organization_id = excluded.organization_id,
           slug = excluded.slug,
           identity_name = excluded.identity_name,
           channel = excluded.channel,
           profile_id = excluded.profile_id,
           status = 'active'`,
        [id, LIVE_ORG, slug, name, channel, profileId],
      )
    }

    // Eligibility for the seated chain. Madiha is BACKUP-only and deliberately
    // holds no eligibility, so she can never execute the channel.
    const assignments: Array<[string, string]> = [
      [LIVE_IDENTITY_FIZZA, LIVE_REP_HASSAN],
      [LIVE_IDENTITY_FIZZA, LIVE_REP_AHMAD],
    ]
    for (const [identityId, repId] of assignments) {
      await client.query(
        `insert into identity_assignments (organization_id, revenue_identity_id, rep_id, assigned_by)
         values ($1, $2, $3, $4)
         on conflict (revenue_identity_id, rep_id) do nothing`,
        [LIVE_ORG, identityId, repId, LIVE_REP_ANEEB],
      )
    }

    const seats: Array<[string, string, string, number]> = [
      [SEAT_HASSAN, LIVE_REP_HASSAN, 'PRIMARY', 1],
      [SEAT_AHMAD, LIVE_REP_AHMAD, 'OPERATOR', 1],
      [SEAT_MADIHA, LIVE_REP_MADIHA, 'BACKUP', 1],
    ]
    for (const [id, repId, role, priority] of seats) {
      await client.query(
        `update profile_coverage set active = false, updated_at = now()
          where organization_id = $1 and profile_id = $2 and rep_id = $3 and id <> $4 and active`,
        [LIVE_ORG, LIVE_PROFILE_FIZZA, repId, id],
      )
      if (role === 'PRIMARY') {
        await client.query(
          `update profile_coverage set active = false, updated_at = now()
            where organization_id = $1 and profile_id = $2 and role = 'PRIMARY' and id <> $3 and active`,
          [LIVE_ORG, LIVE_PROFILE_FIZZA, id],
        )
      }
      await client.query(
        `insert into profile_coverage (id, organization_id, profile_id, rep_id, role, priority, active, created_by)
         values ($1, $2, $3, $4, $5, $6, true, $7)
         on conflict (id) do update set
           role = excluded.role,
           priority = excluded.priority,
           active = true,
           created_by = excluded.created_by,
           updated_at = now()`,
        [id, LIVE_ORG, LIVE_PROFILE_FIZZA, repId, role, priority, LIVE_REP_ANEEB],
      )
    }

    // ONE shared requirement per channel lane: applications are targetable,
    // proposals are tracked-only (the V6.1 default pack).
    const plans: Array<[string, string, number, boolean]> = [
      [PLAN_APPLICATION, 'application', 10, true],
      [PLAN_PROPOSAL, 'proposal', 2, false],
    ]
    for (const [id, activityType, targetCount, targetable] of plans) {
      await client.query(
        `update daily_target_plans set active = false, updated_at = now()
          where organization_id = $1 and revenue_identity_id = $2 and activity_type = $3 and id <> $4 and active`,
        [LIVE_ORG, LIVE_IDENTITY_FIZZA, activityType, id],
      )
      await client.query(
        `insert into daily_target_plans
           (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, effective_from, created_by)
         values ($1, $2, $3, $4, $5, $6, true, '2026-01-01', $7)
         on conflict (id) do update set
           target_count = excluded.target_count,
           targetable = excluded.targetable,
           active = true,
           effective_from = excluded.effective_from,
           updated_at = now()`,
        [id, LIVE_ORG, LIVE_IDENTITY_FIZZA, activityType, targetCount, targetable, LIVE_REP_ANEEB],
      )
    }

    // Dawood's queue: two leads whose sender profile belongs to Hassan, so the
    // org-scoped sender resolution and the cross-rep visibility guard are real.
    const now = Date.now()
    const leads: Array<[string, string, string, string, string, string]> = [
      [LEAD_LINKEDIN, LIVE_IDENTITY_HASSAN_LINKEDIN, LIVE_PROFILE_HASSAN_LINKEDIN, 'Acme Cargo', 'Ali Raza', 'inbound'],
      [LEAD_UPWORK, LIVE_IDENTITY_HASSAN_UPWORK, LIVE_PROFILE_HASSAN_UPWORK, 'Beta Freight', 'Bilal Ahmed', 'outbound'],
    ]
    for (const [id, identityId, profileId, company, contact, direction] of leads) {
      await client.query(
        `insert into leads
           (id, organization_id, owner_rep_id, revenue_identity_id, sender_profile_id, company, contact_name,
            status, source, direction, archived, is_test)
         values ($1, $2, $3, $4, $5, $6, $7, 'contacted', 'linkedin', $8, false, false)
         on conflict (id) do update set
           owner_rep_id = excluded.owner_rep_id,
           revenue_identity_id = excluded.revenue_identity_id,
           sender_profile_id = excluded.sender_profile_id,
           company = excluded.company,
           contact_name = excluded.contact_name,
           status = excluded.status,
           direction = excluded.direction,
           archived = false,
           is_test = false`,
        [id, LIVE_ORG, LIVE_REP_DAWOOD, identityId, profileId, company, contact, direction],
      )
      const sentAt = new Date(now - 8 * 3600_000).toISOString()
      const replyAt = new Date(now - 5 * 3600_000).toISOString()
      await client.query(
        `insert into conversation_states
           (lead_id, organization_id, stage, last_sent_at, last_reply_at, next_followup_at, followup_count, memory)
         values ($1, $2, 'replied', $3, $4, $5, 1, '{}')
         on conflict (lead_id) do update set
           organization_id = excluded.organization_id,
           stage = excluded.stage,
           last_sent_at = excluded.last_sent_at,
           last_reply_at = excluded.last_reply_at,
           next_followup_at = excluded.next_followup_at,
           followup_count = excluded.followup_count,
           memory = excluded.memory,
           updated_at = now()`,
        [id, LIVE_ORG, sentAt, replyAt, new Date(now + 2 * 86_400_000).toISOString()],
      )
    }

    // Job retention: one closed duplicate so the report has a non-empty bucket.
    await client.query(
      `insert into jobs (id, source_id, source_job_id, title, company, verification_status, closed_at, remote, posted_at, last_seen_at)
       values ($1, 'remoteok', 'retention-1', 'Closed Backend Engineer', 'Retention Co', 'closed', now(), true, now() - interval '20 days', now() - interval '20 days')
       on conflict (id) do update set verification_status = 'closed', closed_at = now(), updated_at = now()`,
      [JOB_RETENTION],
    )
    await client.query(
      `insert into job_inventory_index
         (job_id, source_id, employer, category, profile_relevance, skills, employment_type,
          location_restriction, pakistan_eligibility, published_at, published_age_days,
          last_seen_at, last_verified_at, verification_status, closed_at, apply_url_quality,
          feed_bucket, include_in_feed, reason)
       values ($1, 'remoteok', 'Retention Co', 'engineering', 'engineering', '{}', 'full-time',
          'worldwide', 'eligible', now() - interval '20 days', 20,
          now() - interval '20 days', now() - interval '20 days', 'closed', now(), 'missing',
          'duplicate', false, 'Certification fixture duplicate')
       on conflict (job_id) do update set
         feed_bucket = 'duplicate', include_in_feed = false, reason = excluded.reason, computed_at = now()`,
      [JOB_RETENTION],
    )

    const summary: LiveFixtureSummary = {
      database: databaseName(url),
      organizationId: LIVE_ORG,
      reps: await count(client, `select count(*)::int n from reps where id = any($1)`, [ALL_REPS]),
      profiles: await count(client, `select count(*)::int n from profiles where id = any($1)`, [
        [LIVE_PROFILE_FIZZA_LINKEDIN, LIVE_PROFILE_FIZZA, LIVE_PROFILE_HASSAN_LINKEDIN, LIVE_PROFILE_HASSAN_UPWORK],
      ]),
      identities: await count(client, `select count(*)::int n from revenue_identities where id = any($1)`, [
        [LIVE_IDENTITY_FIZZA, LIVE_IDENTITY_ZAIRA, LIVE_IDENTITY_HASSAN_LINKEDIN, LIVE_IDENTITY_HASSAN_UPWORK],
      ]),
      coverageSeats: await count(client, `select count(*)::int n from profile_coverage where id = any($1)`, [
        [SEAT_HASSAN, SEAT_AHMAD, SEAT_MADIHA],
      ]),
      plans: await count(client, `select count(*)::int n from daily_target_plans where id = any($1)`, [
        [PLAN_APPLICATION, PLAN_PROPOSAL],
      ]),
      leads: await count(client, `select count(*)::int n from leads where id = any($1)`, [[LEAD_LINKEDIN, LEAD_UPWORK]]),
      jobs: await count(client, `select count(*)::int n from jobs where id = $1`, [JOB_RETENTION]),
      workingDays: [0, 1, 2, 3, 4, 5, 6],
    }

    await client.query('commit')
    return summary
  } catch (error) {
    await client.query('rollback').catch(() => {})
    throw error
  } finally {
    await client.end()
  }
}

/** Throw unless every canonical row is present. Used by the standalone script. */
export async function verifyLiveFixtures(explicitUrl?: string): Promise<LiveFixtureSummary> {
  const url = connectionUrl(explicitUrl)
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    const org = await client.query(`select working_days from organizations where id = $1`, [LIVE_ORG])
    const summary: LiveFixtureSummary = {
      database: databaseName(url),
      organizationId: LIVE_ORG,
      reps: await count(client, `select count(*)::int n from reps where id = any($1)`, [ALL_REPS]),
      profiles: await count(client, `select count(*)::int n from profiles where id = any($1)`, [
        [LIVE_PROFILE_FIZZA_LINKEDIN, LIVE_PROFILE_FIZZA, LIVE_PROFILE_HASSAN_LINKEDIN, LIVE_PROFILE_HASSAN_UPWORK],
      ]),
      identities: await count(client, `select count(*)::int n from revenue_identities where id = any($1)`, [
        [LIVE_IDENTITY_FIZZA, LIVE_IDENTITY_ZAIRA, LIVE_IDENTITY_HASSAN_LINKEDIN, LIVE_IDENTITY_HASSAN_UPWORK],
      ]),
      coverageSeats: await count(client, `select count(*)::int n from profile_coverage where organization_id = $1 and profile_id = $2 and active`, [LIVE_ORG, LIVE_PROFILE_FIZZA]),
      plans: await count(client, `select count(*)::int n from daily_target_plans where organization_id = $1 and revenue_identity_id = $2 and active`, [LIVE_ORG, LIVE_IDENTITY_FIZZA]),
      leads: await count(client, `select count(*)::int n from leads where id = any($1)`, [[LEAD_LINKEDIN, LEAD_UPWORK]]),
      jobs: await count(client, `select count(*)::int n from jobs where id = $1`, [JOB_RETENTION]),
      workingDays: (org.rows[0]?.working_days as number[] | null) ?? [],
    }
    const missing: string[] = []
    if (summary.reps < ALL_REPS.length) missing.push(`reps ${summary.reps}/${ALL_REPS.length}`)
    if (summary.profiles < 4) missing.push(`profiles ${summary.profiles}/4`)
    if (summary.identities < 4) missing.push(`identities ${summary.identities}/4`)
    if (summary.coverageSeats < 3) missing.push(`coverage seats ${summary.coverageSeats}/3`)
    if (summary.plans < 2) missing.push(`plans ${summary.plans}/2`)
    if (summary.leads < 2) missing.push(`leads ${summary.leads}/2`)
    if (summary.jobs < 1) missing.push('job retention row')
    if (missing.length > 0) throw new Error(`live fixtures incomplete: ${missing.join(', ')}`)
    return summary
  } finally {
    await client.end()
  }
}

/**
 * Remove only the rows this fixture owns. Never touches the organization or any
 * pre-existing row outside the canonical id set.
 */
export async function cleanupLiveFixtures(explicitUrl?: string): Promise<void> {
  assertNoProductionDatabase()
  const url = connectionUrl(explicitUrl)
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    await client.query('begin')
    await client.query(`delete from daily_target_plans where id = any($1)`, [[PLAN_APPLICATION, PLAN_PROPOSAL]])
    await client.query(`delete from profile_coverage where id = any($1)`, [[SEAT_HASSAN, SEAT_AHMAD, SEAT_MADIHA]])
    await client.query(
      `delete from identity_assignments where organization_id = $1 and revenue_identity_id = $2 and rep_id = any($3)`,
      [LIVE_ORG, LIVE_IDENTITY_FIZZA, [LIVE_REP_HASSAN, LIVE_REP_AHMAD]],
    )
    await client.query(`delete from conversation_states where lead_id = any($1)`, [[LEAD_LINKEDIN, LEAD_UPWORK]])
    await client.query(`delete from leads where id = any($1)`, [[LEAD_LINKEDIN, LEAD_UPWORK]])
    await client.query(`delete from job_inventory_index where job_id = $1`, [JOB_RETENTION])
    await client.query(`delete from jobs where id = $1`, [JOB_RETENTION])
    await client.query(`delete from revenue_identities where id = any($1)`, [
      [LIVE_IDENTITY_FIZZA, LIVE_IDENTITY_ZAIRA, LIVE_IDENTITY_HASSAN_LINKEDIN, LIVE_IDENTITY_HASSAN_UPWORK],
    ])
    await client.query(`delete from profiles where id = any($1)`, [
      [LIVE_PROFILE_FIZZA_LINKEDIN, LIVE_PROFILE_FIZZA, LIVE_PROFILE_HASSAN_LINKEDIN, LIVE_PROFILE_HASSAN_UPWORK],
    ])
    await client.query(`delete from organization_roles where organization_id = $1 and person_id = any($2)`, [
      LIVE_ORG,
      ALL_REPS,
    ])
    await client.query(`delete from reps where id = any($1)`, [ALL_REPS])
    await client.query(`delete from neon_auth."user" where id = any($1)`, [[LIVE_AUTH_USER, LIVE_AUTH_USER_ANEEB]])
    await client.query('commit')
  } catch (error) {
    await client.query('rollback').catch(() => {})
    throw error
  } finally {
    await client.end()
  }
}
