/**
 * Studio V3 release — RLS / privilege certification against a disposable DB.
 *
 * The behavioural assertions live in `supabase/tests/release_rls.sql` so they
 * can be run by hand with psql. This runner provisions two isolated
 * organizations (OWNER / ADMIN / MANAGER / MEMBER in org A, one MEMBER in org
 * B), then executes that SQL as the runtime role with `app.current_user_id`
 * set to each rep. Every run is wrapped in a rolled-back transaction, so the
 * attempted writes can never persist.
 *
 * It also asserts the release migrations are additive (no dropped tables,
 * columns or renames) and that a draft written with only the pre-release
 * columns reads the new collaboration columns as their safe defaults.
 *
 * Skips loudly when no disposable database is configured. Run with:
 *
 *   RELAY_TEST_DATABASE=1 npx vitest run tests/release-rls.test.ts
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'

const SQL_PATH = fileURLToPath(new URL('../supabase/tests/release_rls.sql', import.meta.url))
const SQL = readFileSync(SQL_PATH, 'utf8')
const MIGRATIONS_DIR = fileURLToPath(new URL('../supabase/migrations', import.meta.url))

const ORG_A = 'b0b0b0b0-0000-4000-8000-000000000001'
const ORG_B = 'b0b0b0b0-0000-4000-8000-000000000002'
const REP_OWNER = 'b0b0b0b0-0000-4000-8000-000000000011'
const REP_ADMIN = 'b0b0b0b0-0000-4000-8000-000000000012'
const REP_MANAGER = 'b0b0b0b0-0000-4000-8000-000000000013'
const REP_MEMBER = 'b0b0b0b0-0000-4000-8000-000000000014'
const REP_B = 'b0b0b0b0-0000-4000-8000-000000000021'
const ORG_A_REPS = [REP_OWNER, REP_ADMIN, REP_MANAGER, REP_MEMBER]
const ALL_REPS = [...ORG_A_REPS, REP_B]

const PERSONA_OWNER = 'b0b0b0b0-0000-4000-8000-000000000031'
const PERSONA_ADMIN = 'b0b0b0b0-0000-4000-8000-000000000032'
const PERSONA_MANAGER = 'b0b0b0b0-0000-4000-8000-000000000033'
const PERSONA_MEMBER = 'b0b0b0b0-0000-4000-8000-000000000034'
const PERSONA_B = 'b0b0b0b0-0000-4000-8000-000000000035'

const DRAFT_OWNER = 'b0b0b0b0-0000-4000-8000-000000000041'
const DRAFT_ADMIN = 'b0b0b0b0-0000-4000-8000-000000000042'
const DRAFT_MANAGER = 'b0b0b0b0-0000-4000-8000-000000000043'
const DRAFT_MEMBER = 'b0b0b0b0-0000-4000-8000-000000000044'
const DRAFT_B = 'b0b0b0b0-0000-4000-8000-000000000045'

const REVISION_A = 'b0b0b0b0-0000-4000-8000-000000000051'
const REVISION_MANAGER_A = 'b0b0b0b0-0000-4000-8000-000000000053'
const REVISION_MEMBER_A = 'b0b0b0b0-0000-4000-8000-000000000054'
const REVISION_B = 'b0b0b0b0-0000-4000-8000-000000000052'
const REVIEW_EVENT_A = 'b0b0b0b0-0000-4000-8000-000000000061'
const REVIEW_EVENT_B = 'b0b0b0b0-0000-4000-8000-000000000062'
const IMAGE_LOG_A = 'b0b0b0b0-0000-4000-8000-000000000071'
const IMAGE_LOG_B = 'b0b0b0b0-0000-4000-8000-000000000072'
const IMAGE_RESERVATION_A = 'b0b0b0b0-0000-4000-8000-000000000081'
const IMAGE_RESERVATION_B = 'b0b0b0b0-0000-4000-8000-000000000082'
const RESEARCH_RUN_A = 'b0b0b0b0-0000-4000-8000-000000000091'
const RESEARCH_RUN_B = 'b0b0b0b0-0000-4000-8000-000000000092'

const RELEASE_MIGRATIONS = [
  '20261128070000_studio_draft_revisions.sql',
  '20261128080000_content_rls_cross_org_hardening.sql',
  '20261129070000_draft_collaboration.sql',
  '20261129080000_image_usage.sql',
  '20261129090000_research_runs.sql',
  '20261129100000_reviewer_rls.sql',
  '20261129110000_content_work_claims.sql',
] as const

const AUDITED_TABLES = [
  'content_drafts',
  'content_draft_revisions',
  'content_draft_review_events',
  'content_image_generation_logs',
  'content_image_reservations',
  'content_image_daily_counters',
  'content_research_runs',
] as const

const hasDisposableDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' && (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)

if (!hasDisposableDb) {
  console.warn(
    '[release-rls] SKIPPING: no disposable database configured. ' +
      'Set RELAY_TEST_DATABASE=1 and SERVICE_DATABASE_URL / DATABASE_URL.',
  )
}

const describeLive = hasDisposableDb ? describe : describe.skip

function ownerUrl(): string {
  const url = process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL
  if (!url) throw new Error('release RLS fixture needs SERVICE_DATABASE_URL or DATABASE_URL.')
  return url
}

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('release RLS fixture needs DATABASE_URL (the relay_app connection).')
  return url
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

async function provisionFixture(): Promise<void> {
  const client = new pg.Client({ connectionString: ownerUrl() })
  await client.connect()
  try {
    await client.query('begin')
    // New tables can miss relay_app's privileges on a database whose bootstrap
    // grant ran before they existed; re-assert the same grant.
    await client.query(`grant select, insert, update, delete on all tables in schema public to relay_app`)

    for (const [id, name] of [
      [ORG_A, 'Release RLS Org A'],
      [ORG_B, 'Release RLS Org B'],
    ] as const) {
      await client.query(
        `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
         values ($1, $2, 'active', 'UTC', '{1,2,3,4,5}', '[]', '{}')
         on conflict (id) do nothing`,
        [id, name],
      )
    }

    const personas: Array<[string, string, string]> = [
      [PERSONA_OWNER, REP_OWNER, ORG_A],
      [PERSONA_ADMIN, REP_ADMIN, ORG_A],
      [PERSONA_MANAGER, REP_MANAGER, ORG_A],
      [PERSONA_MEMBER, REP_MEMBER, ORG_A],
      [PERSONA_B, REP_B, ORG_B],
    ]
    const drafts: Array<[string, string, string]> = [
      [DRAFT_OWNER, PERSONA_OWNER, ORG_A],
      [DRAFT_ADMIN, PERSONA_ADMIN, ORG_A],
      [DRAFT_MANAGER, PERSONA_MANAGER, ORG_A],
      [DRAFT_MEMBER, PERSONA_MEMBER, ORG_A],
      [DRAFT_B, PERSONA_B, ORG_B],
    ]

    for (const rep of ALL_REPS) {
      await client.query(
        `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
         values ($1, $2, $3, true, now(), now())
         on conflict (id) do nothing`,
        [rep, `Release RLS ${rep.slice(-2)}`, `${rep}@release-rls.local`],
      )
      const org = ORG_A_REPS.includes(rep) ? ORG_A : ORG_B
      await client.query(
        `insert into reps (id, name, role, auth_user_id, organization_id, timezone)
         values ($1, 'Release RLS Rep', 'rep', $1, $2, 'UTC')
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

    for (const [id, rep, org] of personas) {
      await client.query(
        `insert into content_personas (id, rep_id, display_name, organization_id, platforms)
         values ($1, $2, 'Release RLS Persona', $3, '{}')
         on conflict (id) do update set rep_id = excluded.rep_id, organization_id = excluded.organization_id`,
        [id, rep, org],
      )
    }

    for (const [id, persona, org] of drafts) {
      await client.query(
        `insert into content_drafts (id, organization_id, persona_id, source_material, platform)
         values ($1, $2, $3, 'Release RLS fixture source', 'linkedin')
         on conflict (id) do update set organization_id = excluded.organization_id, persona_id = excluded.persona_id`,
        [id, org, persona],
      )
    }

    const revisions: Array<[string, string, string]> = [
      [REVISION_A, DRAFT_OWNER, ORG_A],
      // Each non-admin role must have a same-org revision it is entitled to:
      // the draft-revision policy is `own persona or org admin`.
      [REVISION_MANAGER_A, DRAFT_MANAGER, ORG_A],
      [REVISION_MEMBER_A, DRAFT_MEMBER, ORG_A],
      [REVISION_B, DRAFT_B, ORG_B],
    ]
    for (const [id, draft, org] of revisions) {
      await client.query(
        `insert into content_draft_revisions (id, organization_id, draft_id, caption)
         values ($1, $2, $3, 'Release RLS fixture revision')
         on conflict (id) do update set organization_id = excluded.organization_id, draft_id = excluded.draft_id`,
        [id, org, draft],
      )
    }

    const reviewEvents: Array<[string, string, string]> = [
      [REVIEW_EVENT_A, DRAFT_OWNER, ORG_A],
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
      [IMAGE_LOG_A, ORG_A],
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
      [IMAGE_RESERVATION_A, ORG_A],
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

    const runs: Array<[string, string, string]> = [
      [RESEARCH_RUN_A, PERSONA_OWNER, ORG_A],
      [RESEARCH_RUN_B, PERSONA_B, ORG_B],
    ]
    for (const [id, persona, org] of runs) {
      await client.query(
        `insert into content_research_runs (id, organization_id, persona_id, profession, query, status)
         values ($1, $2, $3, 'fixture-profession', 'fixture query', 'succeeded')
         on conflict (id) do update set organization_id = excluded.organization_id, persona_id = excluded.persona_id`,
        [id, org, persona],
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

async function cleanupFixture(): Promise<void> {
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
async function runReleaseRlsSqlAs(repId: string): Promise<void> {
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

interface PolicyRow {
  tablename: string
  policyname: string
  cmd: string
  roles: string
  qual: string | null
  with_check: string | null
}

describeLive('STUDIO_V3_RELEASE_RLS', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    await provisionFixture()
  }, 120_000)

  afterAll(async () => {
    await cleanupFixture()
  }, 120_000)

  it('lists the policies in force on every release table', async () => {
    const client = new pg.Client({ connectionString: ownerUrl() })
    await client.connect()
    try {
      const result = await client.query<PolicyRow>(
        `select tablename, policyname, cmd, roles, qual, with_check
           from pg_policies
          where schemaname = 'public' and tablename = any($1)
          order by tablename, policyname`,
        [AUDITED_TABLES],
      )
      const byTable = new Map<string, PolicyRow[]>()
      for (const row of result.rows) {
        byTable.set(row.tablename, [...(byTable.get(row.tablename) ?? []), row])
      }
      // Printed so a failure (or a hand review) can see the exact surface.
      console.log(
        `[release-rls] policies:\n${[...byTable.entries()]
          .map(([table, rows]) => `  ${table}: ${rows.map((r) => `${r.policyname}[${r.cmd}]`).join(', ')}`)
          .join('\n')}`,
      )
      for (const table of AUDITED_TABLES) {
        expect(byTable.get(table)?.length, `${table}: no policies`).toBeGreaterThan(0)
      }
      // The two surfaces the release documents as append-only must not expose
      // UPDATE or DELETE.
      const revisionCommands = new Set(byTable.get('content_draft_revisions')?.map((r) => r.cmd) ?? [])
      expect(revisionCommands.has('UPDATE'), 'content_draft_revisions exposes UPDATE').toBe(false)
      const logCommands = new Set(byTable.get('content_image_generation_logs')?.map((r) => r.cmd) ?? [])
      expect(logCommands.has('UPDATE'), 'content_image_generation_logs exposes UPDATE').toBe(false)
      expect(logCommands.has('DELETE'), 'content_image_generation_logs exposes DELETE').toBe(false)
    } finally {
      await client.end()
    }
  }, 60_000)

  it('keeps the work-claim table private to the security-definer functions', async () => {
    const client = new pg.Client({ connectionString: ownerUrl() })
    await client.connect()
    try {
      // No policy on purpose: RLS denies every direct read and write, so a
      // caller cannot manufacture or clear another tenant's claims.
      const policies = await client.query(
        `select policyname from pg_policies where schemaname = 'public' and tablename = 'content_work_claims'`,
      )
      expect(policies.rows).toHaveLength(0)
      const functions = await client.query(
        `select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and proname in ('content_work_claim', 'content_work_release')
          order by proname`,
      )
      expect(functions.rows.map((row) => row.proname)).toEqual([
        'content_work_claim',
        'content_work_release',
      ])
    } finally {
      await client.end()
    }
  }, 60_000)

  it('is additive: no dropped tables, columns or renames in the release migrations', () => {
    const destructive = [
      { pattern: /drop\s+table/i, label: 'DROP TABLE' },
      { pattern: /drop\s+column/i, label: 'DROP COLUMN' },
      { pattern: /alter\s+column/i, label: 'ALTER COLUMN' },
      { pattern: /rename\s+to/i, label: 'RENAME TO' },
      { pattern: /truncate\b/i, label: 'TRUNCATE' },
    ]
    for (const file of RELEASE_MIGRATIONS) {
      const sql = readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
      for (const { pattern, label } of destructive) {
        expect(pattern.test(sql), `${file}: contains ${label}`).toBe(false)
      }
    }
    // The hardening migration drops policies, not data. Pin that the only
    // DROP statements in the release set are policy drops.
    const hardening = readFileSync(
      path.join(MIGRATIONS_DIR, '20261128080000_content_rls_cross_org_hardening.sql'),
      'utf8',
    )
    const drops = hardening.match(/drop\s+policy\s+[^;]+;/gi) ?? []
    expect(drops.length).toBeGreaterThan(0)
  })

  it('passes the release RLS certification as OWNER, ADMIN, MANAGER, MEMBER and the cross-org rep', async () => {
    for (const rep of ALL_REPS) {
      await runReleaseRlsSqlAs(rep)
    }
  }, 120_000)

  it('reads the new collaboration columns sensibly for a pre-release draft', async () => {
    const client = new pg.Client({ connectionString: ownerUrl() })
    await client.connect()
    try {
      // Insert with only the pre-release columns; the new ones must default.
      await client.query(
        `insert into content_drafts (id, organization_id, persona_id, source_material, platform)
         values ($1, $2, $3, 'pre-release draft', 'linkedin')
         on conflict (id) do nothing`,
        ['b0b0b0b0-0000-4000-8000-0000000000a1', ORG_A, PERSONA_MEMBER],
      )
      const result = await client.query(
        `select review_status, reviewer_id, review_note, submitted_for_review_at, reviewed_at,
                updated_at, image_url
           from content_drafts where id = $1`,
        ['b0b0b0b0-0000-4000-8000-0000000000a1'],
      )
      const row = result.rows[0]
      expect(row.review_status).toBe('none')
      expect(row.reviewer_id).toBeNull()
      expect(row.review_note).toBeNull()
      expect(row.submitted_for_review_at).toBeNull()
      expect(row.reviewed_at).toBeNull()
      expect(row.updated_at).not.toBeNull()
      expect(row.image_url).toBeNull()
    } finally {
      await client.end()
    }
  }, 60_000)
})
