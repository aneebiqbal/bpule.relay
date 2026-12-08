/**
 * RELAY — V10.3 migration rehearsal: data-integrity and ledger evidence.
 *
 * Read-only and opt-in. It connects to, in order:
 *   RELAY_SCHEMA_CONTRACT_DATABASE_URL, SERVICE_DATABASE_URL, DATABASE_URL
 * and skips when none is set, when the URL looks like production, or when the
 * target is unreachable. Point it at `relay_local_mac` (the .env.local default)
 * or at a rehearsal database.
 *
 *   npx vitest run tests/qa-relay-data-integrity.test.ts --silent
 *
 * ── Rehearsal evidence (2026-12-09, branch feat/relay-v102-production-regression) ──
 * Scratch databases were created for the run; production was never contacted.
 *
 * | Run | Target | Result |
 * |-----|--------|--------|
 * | R1 | `relay_v103_rehearsal_a3`, bare empty, `apply-migrations.mjs` | 0001 fails: `schema "auth" does not exist`; applied=25, policy-skipped=1, failed=222 (cascade). The runner requires the `supabase/aiven/bootstrap.sql` shims. |
 * | R2 | `relay_v103_rehearsal_a3`, schema-only clone of `relay_local_mac` + 230 ledger rows | 14 V9/V10.1 migrations applied; 3 demo seeds (0044/0079/0080) fail on missing production-era reps; ledger 244. Re-run: applied=0, skipped=245, failed=3. With demo seeds skipped: applied=0, skipped=248, failed=0. |
 * | R3 | `relay_v103_rehearsal_empty`, `scripts/qa/staging-bootstrap.mjs` from empty | 246 applied, 4 policy/demo skipped, 0 failed; ledger 244. `apply-migrations.mjs` twice: applied=0, skipped=248, failed=0. |
 * | R4 | `relay_v103_rehearsal_boot`, `supabase/aiven/bootstrap.sql` + one placeholder ledger row (bypasses the empty-ledger guard), `apply-migrations.mjs` | applied=243, skipped=4, failed=1: `20261119150000_fix_reps_auth_fk.sql` needs the `neon_auth` schema. Columns otherwise identical to local; the only difference is `reps.auth_user_id` still pointing at `auth.users`. |
 *
 * Schema parity (R3 vs `relay_local_mac`): 2876 columns, 558 policies, 2786
 * constraints and 176 functions identical; indexes 792 vs 791 (the release adds
 * `company_knowledge_revisions_org_created_idx`). No schema mismatch found.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

const ROOT = process.cwd()

const RAW_URL =
  process.env.RELAY_SCHEMA_CONTRACT_DATABASE_URL ??
  process.env.SERVICE_DATABASE_URL ??
  process.env.DATABASE_URL
const PRODUCTION_LIKE = /aivencloud|relay_prod/i

const OUTCOME_STAGES = [
  'won', 'qualified_opportunity', 'meeting', 'proposal', 'positive_commercial_reply',
  'connection_accepted', 'no_response', 'negative', 'lost', 'deferred',
  'do_not_contact', 'replied', 'read', 'check', 'slice', 'close', 'standing',
]

let pool: pg.Pool | null = null
if (RAW_URL && !PRODUCTION_LIKE.test(RAW_URL)) {
  const candidate = new pg.Pool({
    connectionString: RAW_URL,
    max: 1,
    connectionTimeoutMillis: 5000,
  })
  try {
    await candidate.query('select 1')
    pool = candidate
  } catch {
    await candidate.end().catch(() => {})
  }
}

describe.skipIf(!pool)('V10.3 data integrity', () => {
  afterAll(async () => {
    await pool?.end().catch(() => {})
  })

  it('connects to a non-production database', () => {
    expect(pool).not.toBeNull()
    expect(RAW_URL).not.toMatch(PRODUCTION_LIKE)
  })

  it('has no leads with a null or unknown organization', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(`
      select
        count(*) filter (where organization_id is null)::int as null_org,
        count(*) filter (where not exists (
          select 1 from organizations o where o.id = l.organization_id))::int as orphan_org
        from leads l
    `)
    expect(rows[0].null_org).toBe(0)
    expect(rows[0].orphan_org).toBe(0)
  })

  it('has no orphan messages', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(`
      select
        count(*) filter (where not exists (
          select 1 from leads l where l.id = m.lead_id))::int as orphan_lead,
        count(*) filter (where not exists (
          select 1 from organizations o where o.id = m.organization_id))::int as orphan_org
        from messages m
    `)
    expect(rows[0].orphan_lead).toBe(0)
    expect(rows[0].orphan_org).toBe(0)
  })

  it('has no outcomes outside the canonical stage taxonomy', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(`
      select count(*)::int as invalid
        from outcomes
       where stage is null or stage not in (${OUTCOME_STAGES.map((_, i) => `$${i + 1}`).join(', ')})
    `, OUTCOME_STAGES)
    expect(rows[0].invalid).toBe(0)
  })

  it('has no outcomes orphaned from their lead or organization', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(`
      select
        count(*) filter (where not exists (
          select 1 from leads l where l.id = o.lead_id))::int as orphan_lead,
        count(*) filter (where not exists (
          select 1 from organizations g where g.id = o.organization_id))::int as orphan_org
        from outcomes o
    `)
    expect(rows[0].orphan_lead).toBe(0)
    expect(rows[0].orphan_org).toBe(0)
  })

  it('has no training progress pointing at an unknown exercise', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(`
      select count(*)::int as unknown
        from training_progress tp
       where not exists (
         select 1 from training_curriculum_exercises e where e.id = tp.exercise_id)
    `)
    expect(rows[0].unknown).toBe(0)
  })

  it('has no training progress orphaned from its rep or organization', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(`
      select
        count(*) filter (where not exists (
          select 1 from reps r where r.id = tp.rep_id))::int as orphan_rep,
        count(*) filter (where not exists (
          select 1 from organizations g where g.id = tp.organization_id))::int as orphan_org
        from training_progress tp
    `)
    expect(rows[0].orphan_rep).toBe(0)
    expect(rows[0].orphan_org).toBe(0)
  })

  it('has no dossier without a dedupe key', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(`
      select count(*)::int as missing
        from opportunity_dossiers
       where dedupe_key is null or btrim(dedupe_key) = ''
    `)
    expect(rows[0].missing).toBe(0)
  })

  it('has no dossier with an unknown organization or converted lead', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(`
      select
        count(*) filter (where not exists (
          select 1 from organizations g where g.id = d.organization_id))::int as orphan_org,
        count(*) filter (where d.converted_lead_id is not null and not exists (
          select 1 from leads l where l.id = d.converted_lead_id))::int as orphan_lead
        from opportunity_dossiers d
    `)
    expect(rows[0].orphan_org).toBe(0)
    expect(rows[0].orphan_lead).toBe(0)
  })

  it('keeps the migration ledger collision-free', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(
      'select count(*)::int as total, count(distinct version)::int as distinct_versions from supabase_migrations.schema_migrations',
    )
    expect(rows[0].total).toBeGreaterThan(0)
    expect(rows[0].distinct_versions).toBe(rows[0].total)
  })
})

/**
 * Rollback is a documented down-path, not an automatic one: there are no down
 * migrations. The release can be reversed by restoring a pre-deploy snapshot or
 * by adding a compensating additive migration, and the owner-run provenance
 * repair has its own run-scoped rollback. These are repository-artifact checks
 * so the plan is verified even without a database.
 */
describe('V10.3 rollback plan artifacts', () => {
  it('ships a backup/restore certification script', () => {
    const script = join(ROOT, 'supabase', 'aiven', 'backup-restore-test.sh')
    expect(existsSync(script)).toBe(true)
    const source = readFileSync(script, 'utf8')
    expect(source).toMatch(/pg_dump|--format=custom/)
    expect(source).toMatch(/pg_restore|--dbname/)
  })

  it('documents that there is no automatic down-migration', () => {
    const runbook = readFileSync(join(ROOT, 'docs', 'RELAY_MIGRATION_RUNBOOK.md'), 'utf8')
    expect(runbook).toMatch(/## Rollback/)
    expect(runbook).toMatch(/no automatic down-migration/i)
    expect(runbook).toMatch(/pre-deploy snapshot/)
  })

  it('gives the owner-run provenance repair a run-scoped rollback', () => {
    const repair = readFileSync(join(ROOT, 'scripts', 'repair-sender-provenance.ts'), 'utf8')
    expect(repair).toMatch(/--rollback/)
    expect(repair).toMatch(/async function rollback\(/)
  })

  it('has no down-migration files (rollback is snapshot or compensating)', () => {
    const migrations = join(ROOT, 'supabase', 'migrations')
    const down = existsSync(migrations)
      ? readdirSync(migrations).filter((name) => /down|rollback|revert/i.test(name))
      : []
    expect(down).toEqual([])
  })
})
