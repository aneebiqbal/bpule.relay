/**
 * Release migration idempotency check.
 *
 * Proves the Studio V3 release migrations can be applied a second time without
 * error and without duplicating schema objects. Run against a throwaway
 * database produced by `scripts/qa/staging-bootstrap.mjs`; never against
 * production.
 *
 *   RELAY_STAGING_DATABASE_URL=postgres://mac@127.0.0.1:5439/postgres \
 *   RELAY_STAGING_DATABASE=relay_staging_release_check \
 *   node scripts/qa/release-migration-idempotency.mjs
 *
 * Modes:
 *   --mode=release (default) re-applies the seven Studio V3 files.
 *   --mode=full              re-applies every numbered migration, to measure
 *                            how much of the historical chain is re-runnable.
 *
 * Each file runs in its own transaction. A failure rolls back, so a broken
 * re-apply cannot leave half a schema behind. Successes commit; the schema
 * object counts before/after are compared to prove nothing was duplicated.
 */
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'

const RAW_URL = process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5439/postgres'
if (/aivencloud|relay_prod/i.test(RAW_URL)) {
  console.error(`refusing a non-local staging target: ${RAW_URL}`)
  process.exit(2)
}
const DB_NAME = process.env.RELAY_STAGING_DATABASE ?? 'relay_staging_release_check'
const mode = process.argv.includes('--mode=full') ? 'full' : 'release'

const RELEASE_FILES = [
  '20261128070000_studio_draft_revisions.sql',
  '20261128080000_content_rls_cross_org_hardening.sql',
  '20261129070000_draft_collaboration.sql',
  '20261129080000_image_usage.sql',
  '20261129090000_research_runs.sql',
  '20261129100000_reviewer_rls.sql',
  '20261129110000_content_work_claims.sql',
]

const target = RAW_URL.replace(/\/[^/?]+$/, `/${DB_NAME}`)
const migrationsDir = path.join(process.cwd(), 'supabase', 'migrations')

function filesForMode() {
  const all = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort()
  if (mode === 'full') return all
  const set = new Set(RELEASE_FILES)
  const missing = RELEASE_FILES.filter((f) => !all.includes(f))
  if (missing.length > 0) throw new Error(`release files missing from migrations dir: ${missing.join(', ')}`)
  return all.filter((f) => set.has(f))
}

async function snapshot(db) {
  const q = async (sql) => (await db.query(sql)).rows[0].n
  return {
    tables: await q(`select count(*)::int n from pg_tables where schemaname = 'public'`),
    columns: await q(`select count(*)::int n from information_schema.columns where table_schema = 'public'`),
    indexes: await q(`select count(*)::int n from pg_indexes where schemaname = 'public'`),
    policies: await q(`select count(*)::int n from pg_policies where schemaname = 'public'`),
    constraints: await q(`select count(*)::int n from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public'`),
    functions: await q(`select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`),
  }
}

async function main() {
  const db = new pg.Client({ connectionString: target })
  await db.connect()

  const recorded = new Set(
    (await db.query('select version from supabase_migrations.schema_migrations')).rows.map((r) => r.version),
  )
  const before = await snapshot(db)

  const files = filesForMode()
  const applied = []
  const failed = []
  // The production runner skips recorded versions; count them so the forced
  // re-apply numbers are never confused with a real deploy run.
  const skipped = files.filter((file) => {
    const version = file.match(/^(\d+)/)?.[1]
    return version && recorded.has(version)
  }).length

  for (const file of files) {
    // Both modes force the re-apply: the point is to test the SQL itself, not
    // the runner's version gate.
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
    try {
      await db.query('begin')
      await db.query(sql)
      await db.query('commit')
      applied.push(file)
    } catch (error) {
      await db.query('rollback').catch(() => {})
      failed.push({ file, message: error instanceof Error ? error.message : String(error) })
    }
  }

  const after = await snapshot(db)
  const duplicated = Object.entries(after)
    .filter(([key, value]) => value !== before[key])
    .map(([key, value]) => ({ object: key, before: before[key], after: value }))

  const summary = {
    mode,
    database: target,
    files: files.length,
    applied: applied.length,
    failed: failed.length,
    skipped,
    failedFiles: failed,
    objectsBefore: before,
    objectsAfter: after,
    duplicatedObjects: duplicated,
  }
  await db.end()
  console.log(JSON.stringify(summary, null, 1))
  process.exitCode = failed.length === 0 && duplicated.length === 0 ? 0 : 1
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
