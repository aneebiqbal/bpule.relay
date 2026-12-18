/**
 * RELAY V20.5 — migration rehearsal invariants.
 *
 * Runs against a disposable database produced by `staging-bootstrap.mjs`
 * (full migration chain) and proves the V20.5 schema is present, RLS is
 * enabled, and the migration re-applies without error or duplicate objects.
 * Never runs against production: the target URL must be a local host.
 *
 *   RELAY_STAGING_DATABASE=relay_v205_fresh \
 *   RELAY_REHEARSAL_URL=postgres://mac@127.0.0.1:5433/relay_v205_fresh \
 *     node scripts/qa/v205-migration-rehearsal.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'

const RAW = process.env.RELAY_REHEARSAL_URL ?? 'postgres://mac@127.0.0.1:5433/relay_v205_fresh'
if (/aivencloud|relay_prod/i.test(RAW)) {
  console.error(`refusing a non-local rehearsal target: ${RAW}`)
  process.exit(2)
}

const MIGRATIONS = [
  '20261250000000_v205_profile_intelligence.sql',
  '20261251000000_v205_marketplace_apply_audit.sql',
  '20261252000000_v205_profile_ai_context.sql',
  '20261253000000_v205_divisions.sql',
]
const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

const db = new pg.Client({ connectionString: RAW })
await db.connect()

async function snapshot() {
  const q = async (sql) => (await db.query(sql)).rows[0].n
  return {
    columns: await q(`select count(*)::int n from information_schema.columns where table_schema = 'public'`),
    indexes: await q(`select count(*)::int n from pg_indexes where schemaname = 'public'`),
  }
}

try {
  const columns = (await db.query(
    `select table_name, column_name from information_schema.columns
     where table_schema = 'public' and table_name in ('profiles', 'job_matches')
       and column_name in ('revision', 'positioning_by_channel', 'ai_context_generated_at', 'ai_context_revision', 'profile_revision', 'profile_updated_at')`,
  )).rows
  const byColumn = new Map(columns.map((row) => [ `${row.table_name}.${row.column_name}`, true ]))
  check('profiles.revision exists', byColumn.has('profiles.revision'))
  check('profiles.positioning_by_channel exists', byColumn.has('profiles.positioning_by_channel'))
  check('profiles.ai_context_generated_at exists', byColumn.has('profiles.ai_context_generated_at'))
  check('profiles.ai_context_revision exists', byColumn.has('profiles.ai_context_revision'))
  check('job_matches.profile_revision exists', byColumn.has('job_matches.profile_revision'))
  check('job_matches.profile_updated_at exists', byColumn.has('job_matches.profile_updated_at'))

  const indexes = (await db.query(
    `select indexname from pg_indexes where schemaname = 'public'
       and indexname in ('profiles_revision_idx', 'job_matches_profile_revision_idx')`,
  )).rows.map((row) => row.indexname)
  check('revision indexes exist', indexes.includes('profiles_revision_idx') && indexes.includes('job_matches_profile_revision_idx'), indexes.join(','))

  const rls = (await db.query(
    `select relname, relrowsecurity from pg_class where relname in ('profiles', 'job_matches') order by relname`,
  )).rows
  check('RLS enabled on profiles and job_matches', rls.every((row) => row.relrowsecurity), rls.map((r) => `${r.relname}=${r.relrowsecurity}`).join(','))

  const applyFk = (await db.query(
    `select conname, confdeltype from pg_constraint
     where conrelid = 'marketplace_preparations'::regclass and contype = 'f'
       and conname in ('marketplace_preparations_applied_by_fkey', 'marketplace_preparations_approved_by_fkey')`,
  )).rows
  const restricted = applyFk.filter((row) => row.confdeltype === 'r').length
  check('marketplace approval/apply audit survives rep deletion', restricted === 2, applyFk.map((r) => `${r.conname}=${r.confdeltype}`).join(','))

  const tables = (await db.query(
    `select table_name from information_schema.tables where table_schema = 'public'
       and table_name in ('profile_ai_context_versions', 'organization_divisions') order by table_name`,
  )).rows.map((row) => row.table_name)
  check('AI-context version table and divisions table exist',
    tables.includes('profile_ai_context_versions') && tables.includes('organization_divisions'), tables.join(','))

  const aiColumns = (await db.query(
    `select column_name from information_schema.columns where table_name = 'profiles'
       and column_name in ('ai_context_freshness', 'ai_context_updated_at', 'ai_context_source_revision') order by column_name`,
  )).rows.map((row) => row.column_name)
  check('AI-context lifecycle columns exist',
    ['ai_context_freshness', 'ai_context_source_revision', 'ai_context_updated_at'].every((name) => aiColumns.includes(name)),
    aiColumns.join(','))

  // Idempotency: re-apply each V20.5 file twice in its own transactions.
  const before = await snapshot()
  for (const migration of MIGRATIONS) {
    const sql = fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', migration), 'utf8')
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      await db.query('begin')
      try {
        await db.query(sql)
        await db.query('commit')
      } catch (error) {
        await db.query('rollback').catch(() => {})
        check(`${migration} re-apply #${attempt} succeeds`, false, error.message)
        throw error
      }
      check(`${migration} re-apply #${attempt} succeeds`, true)
    }
  }
  const after = await snapshot()
  check('re-apply does not duplicate columns or indexes',
    before.columns === after.columns && before.indexes === after.indexes,
    `columns ${before.columns}->${after.columns}, indexes ${before.indexes}->${after.indexes}`)
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await db.end()
}

const failed = results.filter((row) => !row.ok)
console.log(`[v205-rehearsal] ${results.length - failed.length}/${results.length} passed`)
if (failed.length > 0) process.exitCode = 1
