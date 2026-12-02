/**
 * Studio RLS — adversarial certification against the disposable database.
 *
 * The assertions themselves live in `supabase/tests/studio_rls.sql` so they can
 * be run by hand with psql. This suite provisions two isolated organizations
 * (OWNER / ADMIN / MANAGER / MEMBER in org A, one MEMBER in org B), then executes
 * that SQL as the runtime role with `app.current_user_id` set to each rep. Every
 * run is wrapped in a rolled-back transaction, so the attempted cross-org
 * writes can never persist.
 *
 * Skips loudly when no disposable database is configured.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditTableRls } from '@/lib/db/rls-audit'
import { serviceDbClient } from '@/lib/db/client'

const SQL_PATH = fileURLToPath(new URL('../supabase/tests/studio_rls.sql', import.meta.url))
const SQL = readFileSync(SQL_PATH, 'utf8')

const ORG_A = 'a0a0a0a0-0000-4000-8000-000000000001'
const ORG_B = 'a0a0a0a0-0000-4000-8000-000000000002'
const REP_OWNER = 'a0a0a0a0-0000-4000-8000-000000000011'
const REP_ADMIN = 'a0a0a0a0-0000-4000-8000-000000000012'
const REP_MANAGER = 'a0a0a0a0-0000-4000-8000-000000000013'
const REP_MEMBER = 'a0a0a0a0-0000-4000-8000-000000000014'
const REP_B = 'a0a0a0a0-0000-4000-8000-000000000021'
const ORG_A_REPS = [REP_OWNER, REP_ADMIN, REP_MANAGER, REP_MEMBER]
const ALL_REPS = [...ORG_A_REPS, REP_B]

const PERSONA_MANAGER = 'a0a0a0a0-0000-4000-8000-000000000031'
const PERSONA_MEMBER = 'a0a0a0a0-0000-4000-8000-000000000032'
const PERSONA_B = 'a0a0a0a0-0000-4000-8000-000000000033'
const PROFILE_MANAGER = 'a0a0a0a0-0000-4000-8000-000000000041'
const PROFILE_MEMBER = 'a0a0a0a0-0000-4000-8000-000000000042'
const PROFILE_B = 'a0a0a0a0-0000-4000-8000-000000000043'
const DRAFT_MANAGER = 'a0a0a0a0-0000-4000-8000-000000000051'
const DRAFT_MEMBER = 'a0a0a0a0-0000-4000-8000-000000000052'
const DRAFT_B = 'a0a0a0a0-0000-4000-8000-000000000053'
const REVISION_MANAGER = 'a0a0a0a0-0000-4000-8000-000000000061'
const REVISION_MEMBER = 'a0a0a0a0-0000-4000-8000-000000000063'
const REVISION_B = 'a0a0a0a0-0000-4000-8000-000000000062'
const MEMORY_MANAGER = 'a0a0a0a0-0000-4000-8000-000000000071'
const MEMORY_MEMBER = 'a0a0a0a0-0000-4000-8000-000000000073'
const MEMORY_B = 'a0a0a0a0-0000-4000-8000-000000000072'
const BRIEF_MANAGER = 'a0a0a0a0-0000-4000-8000-000000000081'
const BRIEF_B = 'a0a0a0a0-0000-4000-8000-000000000082'
const IDEA_MANAGER = 'a0a0a0a0-0000-4000-8000-000000000091'
const IDEA_B = 'a0a0a0a0-0000-4000-8000-000000000092'
const REVIEW_EVENT_MANAGER = 'a0a0a0a0-0000-4000-8000-0000000000a1'
const REVIEW_EVENT_B = 'a0a0a0a0-0000-4000-8000-0000000000a2'
const IMAGE_LOG_MANAGER = 'a0a0a0a0-0000-4000-8000-0000000000b1'
const IMAGE_LOG_B = 'a0a0a0a0-0000-4000-8000-0000000000b2'
const IMAGE_RESERVATION_MANAGER = 'a0a0a0a0-0000-4000-8000-0000000000c1'
const IMAGE_RESERVATION_B = 'a0a0a0a0-0000-4000-8000-0000000000c2'

const AUDITED_TABLES = [
  'content_personas',
  'content_profiles',
  'content_drafts',
  'content_draft_revisions',
  'content_memories',
  'daily_content_ideas',
  'content_draft_review_events',
  'content_image_generation_logs',
  'content_image_reservations',
  'content_image_daily_counters',
] as const

const hasDisposableDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' && (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)

if (!hasDisposableDb) {
  console.warn(
    '[studio-rls-adversarial] SKIPPING: no disposable database configured. ' +
      'Set RELAY_TEST_DATABASE=1 and SERVICE_DATABASE_URL / DATABASE_URL.',
  )
}

const describeLive = hasDisposableDb ? describe : describe.skip

function ownerUrl(): string {
  const url = process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL
  if (!url) throw new Error('RLS fixture needs SERVICE_DATABASE_URL or DATABASE_URL.')
  return url
}

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('RLS fixture needs DATABASE_URL (the relay_app connection).')
  return url
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

async function provisionRlsFixture(): Promise<void> {
  const client = new pg.Client({ connectionString: ownerUrl() })
  await client.connect()
  try {
    await client.query('begin')

    // 0021_multi_tenant_rls.sql drops these legacy FOR ALL policies. The
    // disposable bootstrap's dependency retry can apply 0019 after 0021, which
    // leaves them behind; they carry no organization predicate. Drop them so
    // the certification runs against the canonical schema.
    for (const [table, policy] of [
      ['content_drafts', 'content_drafts_persona_owner'],
      ['content_pillars', 'content_pillars_persona_owner'],
      ['content_history', 'content_history_persona_owner'],
    ] as const) {
      await client.query(`drop policy if exists ${policy} on ${table}`)
    }

    for (const [id, name, timezone] of [
      [ORG_A, 'RLS Org A', 'UTC'],
      [ORG_B, 'RLS Org B', 'UTC'],
    ] as const) {
      await client.query(
        `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
         values ($1, $2, 'active', $3, '{1,2,3,4,5}', '[]', '{}')
         on conflict (id) do nothing`,
        [id, name, timezone],
      )
    }

    for (const rep of ALL_REPS) {
      await client.query(
        `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
         values ($1, $2, $3, true, now(), now())
         on conflict (id) do nothing`,
        [rep, `RLS ${rep.slice(-2)}`, `${rep}@rls.local`],
      )
      const org = ORG_A_REPS.includes(rep) ? ORG_A : ORG_B
      await client.query(
        `insert into reps (id, name, role, auth_user_id, organization_id, timezone)
         values ($1, 'RLS Rep', 'rep', $1, $2, 'UTC')
         on conflict (id) do update set auth_user_id = $1, organization_id = $2`,
        [rep, org],
      )
    }

    const roles: Array<[string, string]> = [
      [REP_OWNER, 'OWNER'],
      [REP_ADMIN, 'ADMIN'],
      [REP_MANAGER, 'MANAGER'],
      [REP_MEMBER, 'MEMBER'],
      [REP_B, 'MEMBER'],
    ]
    for (const [rep, role] of roles) {
      const org = ORG_A_REPS.includes(rep) ? ORG_A : ORG_B
      await client.query(
        `insert into organization_roles (organization_id, person_id, role, granted_by)
         values ($1, $2, $3, $4)
         on conflict (organization_id, person_id) do update set role = excluded.role`,
        [org, rep, role, REP_OWNER],
      )
    }

    const personas: Array<[string, string, string]> = [
      [PERSONA_MANAGER, REP_MANAGER, ORG_A],
      [PERSONA_MEMBER, REP_MEMBER, ORG_A],
      [PERSONA_B, REP_B, ORG_B],
    ]
    for (const [id, rep, org] of personas) {
      await client.query(
        `insert into content_personas (id, rep_id, display_name, organization_id, platforms)
         values ($1, $2, 'RLS Persona', $3, '{}')
         on conflict (id) do update set rep_id = excluded.rep_id, organization_id = excluded.organization_id`,
        [id, rep, org],
      )
    }

    const profiles: Array<[string, string, string]> = [
      [PROFILE_MANAGER, PERSONA_MANAGER, ORG_A],
      [PROFILE_MEMBER, PERSONA_MEMBER, ORG_A],
      [PROFILE_B, PERSONA_B, ORG_B],
    ]
    for (const [id, persona, org] of profiles) {
      await client.query(
        `insert into content_profiles (id, organization_id, persona_id) values ($1, $2, $3)
         on conflict (id) do update set organization_id = excluded.organization_id, persona_id = excluded.persona_id`,
        [id, org, persona],
      )
    }

    const drafts: Array<[string, string, string]> = [
      [DRAFT_MANAGER, PERSONA_MANAGER, ORG_A],
      [DRAFT_MEMBER, PERSONA_MEMBER, ORG_A],
      [DRAFT_B, PERSONA_B, ORG_B],
    ]
    for (const [id, persona, org] of drafts) {
      await client.query(
        `insert into content_drafts (id, organization_id, persona_id, source_material, platform)
         values ($1, $2, $3, 'RLS fixture source', 'linkedin')
         on conflict (id) do update set organization_id = excluded.organization_id, persona_id = excluded.persona_id`,
        [id, org, persona],
      )
    }

    const revisions: Array<[string, string, string]> = [
      [REVISION_MANAGER, DRAFT_MANAGER, ORG_A],
      [REVISION_MEMBER, DRAFT_MEMBER, ORG_A],
      [REVISION_B, DRAFT_B, ORG_B],
    ]
    for (const [id, draft, org] of revisions) {
      await client.query(
        `insert into content_draft_revisions (id, organization_id, draft_id, caption)
         values ($1, $2, $3, 'RLS fixture revision')
         on conflict (id) do update set organization_id = excluded.organization_id, draft_id = excluded.draft_id`,
        [id, org, draft],
      )
    }

    const memories: Array<[string, string, string]> = [
      [MEMORY_MANAGER, PERSONA_MANAGER, ORG_A],
      [MEMORY_MEMBER, PERSONA_MEMBER, ORG_A],
      [MEMORY_B, PERSONA_B, ORG_B],
    ]
    for (const [id, persona, org] of memories) {
      await client.query(
        `insert into content_memories (id, organization_id, persona_id, memory_type, content)
         values ($1, $2, $3, 'topic_covered', 'RLS fixture memory')
         on conflict (id) do update set organization_id = excluded.organization_id, persona_id = excluded.persona_id`,
        [id, org, persona],
      )
    }

    const briefs: Array<[string, string, string]> = [
      [BRIEF_MANAGER, PERSONA_MANAGER, ORG_A],
      [BRIEF_B, PERSONA_B, ORG_B],
    ]
    for (const [id, persona, org] of briefs) {
      await client.query(
        `insert into daily_content_briefs (id, organization_id, persona_id, local_date)
         values ($1, $2, $3, $4)
         on conflict (id) do update set organization_id = excluded.organization_id, persona_id = excluded.persona_id`,
        [id, org, persona, today()],
      )
    }

    const ideas: Array<[string, string, string, string]> = [
      [IDEA_MANAGER, BRIEF_MANAGER, PERSONA_MANAGER, ORG_A],
      [IDEA_B, BRIEF_B, PERSONA_B, ORG_B],
    ]
    for (const [id, brief, persona, org] of ideas) {
      await client.query(
        `insert into daily_content_ideas (id, brief_id, organization_id, persona_id, idea_type, title)
         values ($1, $2, $3, $4, 'recommended', 'RLS fixture idea')
         on conflict (id) do update set organization_id = excluded.organization_id, persona_id = excluded.persona_id`,
        [id, brief, org, persona],
      )
    }

    const reviewEvents: Array<[string, string, string]> = [
      [REVIEW_EVENT_MANAGER, DRAFT_MANAGER, ORG_A],
      [REVIEW_EVENT_B, DRAFT_B, ORG_B],
    ]
    for (const [id, draft, org] of reviewEvents) {
      await client.query(
        `insert into content_draft_review_events (id, organization_id, draft_id, actor_id, action)
         values ($1, $2, $3, $4, 'assign')
         on conflict (id) do update set organization_id = excluded.organization_id, draft_id = excluded.draft_id`,
        [id, org, draft, REP_OWNER],
      )
    }

    const imageLogs: Array<[string, string]> = [
      [IMAGE_LOG_MANAGER, ORG_A],
      [IMAGE_LOG_B, ORG_B],
    ]
    for (const [id, org] of imageLogs) {
      await client.query(
        `insert into content_image_generation_logs (id, organization_id, provider, model, status, prompt_hash)
         values ($1, $2, 'fixture', 'fixture-model', 'succeeded', $3)
         on conflict (id) do update set organization_id = excluded.organization_id`,
        [id, org, `hash-${id}`],
      )
    }

    const reservations: Array<[string, string]> = [
      [IMAGE_RESERVATION_MANAGER, ORG_A],
      [IMAGE_RESERVATION_B, ORG_B],
    ]
    for (const [id, org] of reservations) {
      await client.query(
        `insert into content_image_reservations (id, organization_id, prompt_hash, day, status)
         values ($1, $2, $3, $4, 'committed')
         on conflict (id) do update set organization_id = excluded.organization_id`,
        [id, org, `hash-${id}`, today()],
      )
    }

    for (const org of [ORG_A, ORG_B]) {
      await client.query(
        `insert into content_image_daily_counters (organization_id, day, reserved_count)
         values ($1, $2, 1)
         on conflict (organization_id, day) do update set reserved_count = 1`,
        [org, today()],
      )
    }

    await client.query('commit')
  } catch (error) {
    await client.query('rollback').catch(() => {})
    throw error
  } finally {
    await client.end()
  }
}

async function cleanupRlsFixture(): Promise<void> {
  const client = new pg.Client({ connectionString: ownerUrl() })
  await client.connect()
  try {
    await client.query(`delete from organizations where id = any($1)`, [[ORG_A, ORG_B]])
    await client.query(`delete from neon_auth."user" where id = any($1)`, [ALL_REPS])
  } finally {
    await client.end()
  }
}

/** Run the SQL assertions as one rep, in a rolled-back transaction. */
async function runRlsSqlAs(repId: string): Promise<void> {
  const client = new pg.Client({ connectionString: runtimeUrl() })
  await client.connect()
  try {
    const who = await client.query('select current_user as user')
    expect(who.rows[0].user).toBe('relay_app')
    await client.query('begin')
    await client.query('select set_config($1, $2, true)', ['app.current_user_id', repId])
    await client.query(SQL)
    await client.query('rollback')
  } catch (error) {
    await client.query('rollback').catch(() => {})
    throw error
  } finally {
    await client.end()
  }
}

describeLive('STUDIO_RLS_ADVERSARIAL', () => {
  beforeAll(async () => {
    await provisionRlsFixture()
  }, 120_000)

  afterAll(async () => {
    await cleanupRlsFixture()
  }, 120_000)

  it('audits every Studio content and image table as organization-scoped', async () => {
    const client = serviceDbClient()
    for (const table of AUDITED_TABLES) {
      const audit = await auditTableRls(client, table)
      expect(audit.rlsEnabled, `${table}: RLS disabled`).toBe(true)
      expect(audit.policies.length, `${table}: no policies`).toBeGreaterThan(0)
      expect(audit.unscopedPolicies, `${table}: unscoped policies`).toEqual([])
      expect(audit.organizationScoped, `${table}: not organization-scoped`).toBe(true)
    }
  }, 60_000)

  it('passes the SQL assertions as OWNER, ADMIN, MANAGER and MEMBER', async () => {
    for (const rep of ORG_A_REPS) {
      await runRlsSqlAs(rep)
    }
  }, 120_000)

  it('passes the SQL assertions as the cross-organization rep', async () => {
    await runRlsSqlAs(REP_B)
  }, 120_000)
})
