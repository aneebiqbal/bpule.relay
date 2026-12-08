#!/usr/bin/env node
/**
 * Apply every pending numbered migration to the configured database.
 *
 * Provider-agnostic: uses the installed `pg` driver, so it runs on the VPS with
 * no `psql` binary and no repository checkout beyond this script and the
 * `supabase/migrations` directory.
 *
 *   RELAY_DDL_DATABASE_URL=... node scripts/apply-migrations.mjs
 *
 * The DDL connection must be an owner-level role. The restricted app/service
 * roles are DML-only on Aiven, so this script FAILS CLOSED unless a dedicated
 * owner URL is supplied (and refuses to reuse the app/service credentials).
 *
 * Each migration runs in ONE transaction together with its version insert, so a
 * failure rolls back instead of leaving half the schema behind. Already-recorded
 * versions are skipped; a failed migration is left unrecorded for a later retry.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

// Same TLS policy as src/lib/db/ssl.ts: Aiven presents a private CA. Verification
// turns on when DATABASE_SSL_CA is present; otherwise we keep the historical
// insecure mode so a deployment without the CA still connects.
function resolveSsl() {
  if (process.env.DATABASE_SSL === 'false') return undefined
  const caRaw = process.env.DATABASE_SSL_CA ?? ''
  const caPresent = caRaw.trim().length > 0
  const verify = process.env.DATABASE_SSL_VERIFY === 'true' || (process.env.DATABASE_SSL_VERIFY !== 'false' && caPresent)
  if (!verify) return { rejectUnauthorized: false }
  const ca = caPresent ? (caRaw.includes('-----BEGIN') ? caRaw : readFileSync(caRaw, 'utf8')) : undefined
  return { rejectUnauthorized: true, ...(ca ? { ca } : {}) }
}

// pg-connection-string parses `sslmode` into an ssl object that then OVERRIDES
// the explicit `ssl` option, so a DSN carrying sslmode=verify-full would ignore
// our Aiven CA and fail with SELF_SIGNED_CERT_IN_CHAIN. Strip it whenever we
// supply our own SSL config.
function sanitizedConnectionString(connectionString) {
  return connectionString
    .replace(/([?&])sslmode=[^&]*/g, '$1')
    .replace(/([?&])ssl=[^&]*/g, '$1')
    .replace(/\?&/, '?')
    .replace(/[?&]$/, '')
}

function poolFor(connectionString) {
  const ssl = resolveSsl()
  return new pg.Pool({
    connectionString: ssl ? sanitizedConnectionString(connectionString) : connectionString,
    max: 1,
    ssl,
  })
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migrationsDir = join(root, 'supabase', 'migrations')
const FILE_PATTERN = /^(\d+)_.*\.sql$/

// Non-additive / historical data changes are excluded by policy unless an
// operator explicitly opts in. v4.9 reconciles real production ownership rows;
// it must never ride along with a routine additive release.
// Match FILE names exactly: version prefixes are not unique (two migrations
// share the 20261110080000 prefix).
const POLICY_SKIP_FILES = new Set(['20261110080000_responsibility_reconciliation_v49.sql'])
const skippedVersions = new Set()
for (const version of (process.env.RELAY_SKIP_MIGRATIONS ?? '').split(',')) {
  const trimmed = version.trim()
  if (trimmed) skippedVersions.add(trimmed)
}
function skippedByPolicy(file, version) {
  if (skippedVersions.has(version)) return true
  if (file === '20261110080000_responsibility_reconciliation_v49.sql') return process.env.RELAY_INCLUDE_V49 !== '1'
  return false
}
function migrationFiles() {
  return readdirSync(migrationsDir).filter((name) => FILE_PATTERN.test(name)).sort()
}

// The ledger is keyed by numeric prefix, so a second file sharing a prefix is
// silently skipped (this shipped once: per_channel_responsibility). Policy-
// skipped files never reach the ledger, so they are exempt.
const duplicatePrefixes = new Map()
for (const name of migrationFiles()) {
  const version = name.match(FILE_PATTERN)[1]
  if (skippedByPolicy(name, version)) continue
  const list = duplicatePrefixes.get(version) ?? []
  list.push(name)
  duplicatePrefixes.set(version, list)
}
const collisions = [...duplicatePrefixes.entries()].filter(([, names]) => names.length > 1)
if (collisions.length > 0) {
  console.error('Duplicate migration version prefixes: the ledger keys on the prefix, so every file after the first is skipped.')
  for (const [version, names] of collisions) console.error(`  ${version}: ${names.join(', ')}`)
  console.error('Rename the later file(s) to a unique numeric prefix.')
  process.exit(1)
}

// Schema changes require the owner-level DDL connection. Without it, the runner
// first checks READ-ONLY whether anything is actually pending; it only proceeds
// when there is genuinely nothing to do, otherwise it fails closed with the
// exact credential request.
const url = process.env.RELAY_DDL_DATABASE_URL ?? process.env.MIGRATION_DATABASE_URL
let pool
if (!url) {
  const readOnlyUrl = process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL
  if (!readOnlyUrl) {
    console.error('RELAY_DDL_DATABASE_URL (or a read-only DATABASE_URL to check pending work) is required')
    process.exit(1)
  }
  const readOnlyPool = poolFor(readOnlyUrl)
  try {
    const recorded = new Set(
      (await readOnlyPool.query('select version from supabase_migrations.schema_migrations')).rows.map((row) => row.version),
    )
    const pending = migrationFiles().filter((file) => {
      const version = file.match(FILE_PATTERN)[1]
      return !recorded.has(version) && !skippedByPolicy(file, version)
    })
    if (pending.length === 0) {
      console.log('No pending migrations: schema is up to date; skipping DDL step.')
      await readOnlyPool.end()
      process.exit(0)
    }
    console.error(
      `${pending.length} pending migration(s) require an owner-level DDL connection: ${pending.slice(0, 5).join(', ')}${pending.length > 5 ? ', …' : ''}\n` +
        'Set RELAY_DDL_DATABASE_URL (CI secret or VPS .env.production). The app/service roles are DML-only.',
    )
    await readOnlyPool.end()
    process.exit(1)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    await readOnlyPool.end().catch(() => {})
    process.exit(1)
  }
}
if (url === process.env.SERVICE_DATABASE_URL || url === process.env.DATABASE_URL) {
  console.error(
    'RELAY_DDL_DATABASE_URL must not be the restricted SERVICE_DATABASE_URL/DATABASE_URL.\n' +
      'Provide the owner connection (avnadmin / postgres) used for schema changes.',
  )
  process.exit(1)
}

// The DDL connection must target the SAME server and database the app uses.
// A clone with an identical migration ledger would otherwise receive the
// schema changes while production stays behind.
function connectionTarget(connectionString) {
  const u = new URL(connectionString)
  return { host: u.hostname, port: u.port || '5432', database: u.pathname.replace(/^\//, '') }
}
const ddlTarget = connectionTarget(url)
const appTarget = process.env.DATABASE_URL ? connectionTarget(process.env.DATABASE_URL) : null
if (
  appTarget &&
  (ddlTarget.host !== appTarget.host || ddlTarget.database !== appTarget.database)
) {
  console.error(
    `Refusing to migrate: RELAY_DDL_DATABASE_URL points at ${ddlTarget.host}/${ddlTarget.database},\n` +
      `but the app connects to ${appTarget.host}/${appTarget.database}.\n` +
      'Set RELAY_DDL_DATABASE_URL to the owner DSN for the database the app uses.',
  )
  process.exit(1)
}

pool = poolFor(url)

async function main() {
  const privilege = await pool.query(
    `select has_schema_privilege(current_user, 'public', 'CREATE') as can_create,
            current_user as role`,
  )
  const guard = privilege.rows[0]
  console.log(`migration role: ${guard.role} (schema public CREATE=${guard.can_create})`)
  if (!guard.can_create) {
    console.error(
      `Role "${guard.role}" cannot create in schema public. Re-run with RELAY_DDL_DATABASE_URL pointing at the owner role.`,
    )
    await pool.end()
    process.exit(1)
  }

  // relay_service is DML-only on Aiven: no CREATE on the database or schema.
  // Only bootstrap when absent, so a fully-migrated production database does
  // not require DDL privileges to be read and verified.
  const schemaExists =
    (await pool.query(`select 1 from pg_namespace where nspname = 'supabase_migrations'`)).rows.length > 0
  if (!schemaExists) await pool.query('create schema supabase_migrations')

  const tableExists = (
    await pool.query(
      `select 1 from pg_tables where schemaname = 'supabase_migrations' and tablename = 'schema_migrations'`,
    )
  ).rows.length > 0
  if (!tableExists) {
    await pool.query(`
      create table supabase_migrations.schema_migrations (
        version text primary key,
        installed_at timestamptz not null default now()
      );
    `)
  }

  const recorded = new Set(
    (await pool.query('select version from supabase_migrations.schema_migrations')).rows.map((row) => row.version),
  )

  // Fail closed: a populated schema with an EMPTY ledger means the DDL URL points
  // at the wrong database (or a restored copy). Replaying the history there is
  // never correct and can be destructive.
  if (recorded.size === 0) {
    const { publicTables } = (
      await pool.query(
        `select count(*)::int as "publicTables" from information_schema.tables where table_schema = 'public'`,
      )
    ).rows[0]
    if (publicTables > 0) {
      console.error(
        `Refusing to migrate: this database already has ${publicTables} public tables but an EMPTY migration ledger.\n` +
          'RELAY_DDL_DATABASE_URL is pointing at the wrong database. Use the owner DSN for the database the app connects to (relay_prod_final).',
      )
      await pool.end()
      process.exit(1)
    }
  }

  const files = readdirSync(migrationsDir)
    .filter((name) => FILE_PATTERN.test(name))
    .sort()

  let applied = 0
  let skipped = 0
  let failed = 0

  for (const name of files) {
    const version = name.match(FILE_PATTERN)[1]
    if (skippedByPolicy(name, version)) {
      console.log(`skipped by policy ${name} (set RELAY_INCLUDE_V49=1 to apply it explicitly)`)
      skipped += 1
      continue
    }
    if (recorded.has(version)) {
      skipped += 1
      continue
    }
    const sql = readFileSync(join(migrationsDir, name), 'utf8')
    const client = await pool.connect()
    try {
      await client.query('begin')
      await client.query(sql)
      await client.query(
        'insert into supabase_migrations.schema_migrations (version) values ($1) on conflict (version) do nothing',
        [version],
      )
      await client.query('commit')
      console.log(`applied ${name}`)
      applied += 1
    } catch (error) {
      await client.query('rollback').catch(() => {})
      console.error(`FAILED ${name}: ${error instanceof Error ? error.message : String(error)}`)
      failed += 1
    } finally {
      client.release()
    }
  }

  console.log(`\napplied=${applied} skipped=${skipped} failed=${failed}`)
  await pool.end()
  process.exitCode = failed === 0 ? 0 : 1
}

main().catch(async (error) => {
  console.error(error)
  await pool.end().catch(() => {})
  process.exit(1)
})
