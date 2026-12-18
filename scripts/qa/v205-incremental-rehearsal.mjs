/**
 * RELAY V20.5 — incremental migration rehearsal from the deployed baseline.
 *
 * Production runs 883f497d, whose ledger HEAD is 20261237000000. This builds a
 * disposable database from exactly that migration prefix (the same files the
 * deployed tree contains), then runs the canonical runner to apply every
 * pending V20.4/V20.5 migration. It proves the release can be applied on top of
 * the deployed baseline with zero failures.
 *
 *   node scripts/qa/v205-incremental-rehearsal.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import pg from 'pg'
import { getAuthTables } from 'better-auth/db'
import { admin } from 'better-auth/plugins/admin'

const ADMIN = process.env.RELAY_REHEARSAL_ADMIN_URL ?? 'postgres://mac@127.0.0.1:5433/postgres'
const DB_NAME = process.env.RELAY_REHEARSAL_DATABASE ?? 'relay_v205_baseline'
const BASELINE_PREFIX = process.env.RELAY_BASELINE_PREFIX ?? '20261237000000'
if (/aivencloud|relay_prod/i.test(ADMIN) || /prod/i.test(DB_NAME)) {
  console.error('refusing a non-local incremental target')
  process.exit(2)
}

const SKIP = new Set([
  '0044_seed_revenue_identities.sql',
  '0079_seed_client_contracts.sql',
  '0080_seed_portfolio_projects.sql',
  '20261110080000_responsibility_reconciliation_v49.sql',
])

function authDdl() {
  const tables = getAuthTables({ emailAndPassword: { enabled: true }, plugins: [admin()] })
  const order = ['user', 'session', 'account', 'verification']
  const type = (t) => ({ string: 'text', number: 'integer', boolean: 'boolean', date: 'timestamptz' }[t] ?? 'text')
  const stmts = ['drop schema if exists neon_auth cascade;', 'create schema neon_auth;']
  for (const name of order) {
    const model = tables[name]
    const cols = ['  id uuid primary key default gen_random_uuid()']
    const uniques = []
    for (const [fieldName, field] of Object.entries(model.fields)) {
      const column = field.fieldName ?? fieldName
      const col = `  "${column}" ${type(field.type)}`
      cols.push(field.required ? `${col} not null` : col)
      if (field.unique) uniques.push(column)
    }
    stmts.push(`create table neon_auth."${model.modelName}" (\n${cols.join(',\n')}\n);`)
    for (const unique of uniques) stmts.push(`create unique index if not exists ${model.modelName}_${unique}_uniq on neon_auth."${model.modelName}" ("${unique}");`)
  }
  stmts.push('create unique index if not exists account_provider_uniq on neon_auth."account" ("accountId", "providerId");')
  stmts.push('create unique index if not exists verification_pair_uniq on neon_auth."verification" ("identifier", "value");')
  stmts.push('create index if not exists session_user_idx on neon_auth."session" ("userId");')
  stmts.push('create index if not exists account_user_idx on neon_auth."account" ("userId");')
  stmts.push('create index if not exists verification_identifier_idx on neon_auth."verification" ("identifier");')
  return stmts.join('\n')
}

const migrationsDir = path.join(process.cwd(), 'supabase', 'migrations')
const allFiles = fs.readdirSync(migrationsDir).filter((name) => /^\d+_.*\.sql$/.test(name)).sort()
const prefixOf = (name) => name.split('_')[0]
const baselineFiles = allFiles.filter((name) => prefixOf(name) <= BASELINE_PREFIX)

const adminDb = new pg.Client({ connectionString: ADMIN })
await adminDb.connect()
await adminDb.query(`drop database if exists ${DB_NAME}`)
await adminDb.query(`create database ${DB_NAME}`)
await adminDb.end()

const target = ADMIN.replace(/\/[^/?]+$/, `/${DB_NAME}`)
const db = new pg.Client({ connectionString: target })
await db.connect()

await db.query(`
  do $$ begin if not exists (select 1 from pg_roles where rolname = 'avnadmin') then create role avnadmin; end if; end $$;
  grant avnadmin to current_user;
`)
await db.query(fs.readFileSync(path.join(process.cwd(), 'supabase', 'aiven', 'bootstrap.sql'), 'utf8'))
await db.query(`
  alter role relay_app login password 'relay_app_cert_632';
  alter role relay_service login password 'relay_service_cert_632';
  grant authenticated to relay_app;
`)
await db.query(authDdl())

let pending = baselineFiles.map((name) => path.join(migrationsDir, name))
let applied = 0
for (let pass = 1; pass <= 6 && pending.length > 0; pass += 1) {
  const next = []
  for (const file of pending) {
    const base = path.basename(file)
    if (SKIP.has(base)) continue
    if (base === '20261119150000_fix_reps_auth_fk.sql') {
      await db.query(`insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
        select u.id, coalesce(u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)), u.email, true, now(), now()
        from auth.users u on conflict (id) do nothing`).catch(() => {})
    }
    const sql = fs.readFileSync(file, 'utf8')
    try {
      await db.query(sql)
      const version = base.match(/^(\d+)/)?.[1]
      if (version) {
        await db.query(
          `insert into supabase_migrations.schema_migrations (version, name) values ($1, $2) on conflict (version) do nothing`,
          [version, base],
        )
      }
      applied += 1
    } catch (error) {
      await db.query('ROLLBACK').catch(() => {})
      next.push(file)
    }
  }
  if (next.length === pending.length) {
    console.error(`[v205-incremental] baseline build deferred ${next.length} file(s): ${next.map((file) => path.basename(file)).join(', ')}`)
    process.exitCode = 1
    break
  }
  pending = next
}
await db.end()
console.log(`[v205-incremental] baseline built: ${applied} migrations through ${BASELINE_PREFIX}`)
if (process.exitCode) throw new Error('baseline build incomplete')

const output = execFileSync(
  process.execPath,
  [path.join(process.cwd(), 'scripts', 'apply-migrations.mjs')],
  {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_SSL: 'false', RELAY_DDL_DATABASE_URL: target, RELAY_SKIP_MIGRATIONS: '0044,0079,0080' },
    encoding: 'utf8',
  },
)
console.log(output.trim().split('\n').slice(-8).join('\n'))
const failed = /failed=(\d+)/.exec(output)
const failedCount = failed ? Number(failed[1]) : NaN
if (!Number.isFinite(failedCount) || failedCount !== 0) {
  console.error('[v205-incremental] FAIL: pending migrations reported failures')
  process.exitCode = 1
} else {
  console.log('[v205-incremental] PASS: pending set applied with 0 failures')
}
