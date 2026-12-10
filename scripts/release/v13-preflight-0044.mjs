#!/usr/bin/env node
/**
 * V13.1 pre-flight: prove the 0044 hand-run correction was not silently omitted.
 *
 * The release runner skips 0044 by policy (`RELAY_SKIP_MIGRATIONS=0044,...`).
 * That skip is only safe when the corrected seed is actually present: either the
 * ledger records 0044, or the five fixture revenue identities exist. This runs
 * on the VPS, where the DDL connection and the skip list are known, before
 * `deploy/activate.sh` switches the release.
 *
 *   node scripts/release/v13-preflight-0044.mjs [--self-check]
 *
 * Exit 0 = safe to activate. Exit 1 = 0044 is skipped and uncorrected.
 */
import { readFileSync } from 'node:fs'
import pg from 'pg'

const SEED_IDS = [
  'a1000000-0000-0000-0000-000000000001',
  'a1000000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000003',
  'a1000000-0000-0000-0000-000000000004',
  'a1000000-0000-0000-0000-000000000005',
]

// Pure decision, so the policy can be checked without a database.
export function decide({ skipMigrations = '', appOnly = false, recorded = false, seedIdentities = 0 }) {
  if (appOnly) return { ok: true, reason: 'app-only deploy (RELAY_SKIP_MIGRATIONS=1)' }
  const skipped = skipMigrations.split(',').map((v) => v.trim()).filter(Boolean)
  if (!skipped.includes('0044')) return { ok: true, reason: '0044 not skipped; the runner fails loudly if it is pending' }
  if (recorded) return { ok: true, reason: '0044 recorded in the migration ledger' }
  if (seedIdentities >= SEED_IDS.length) {
    return { ok: true, reason: '0044 hand-run correction detected (fixture revenue identities present)' }
  }
  return { ok: false, reason: '0044 is skipped and uncorrected' }
}

function selfCheck() {
  const cases = [
    [{ skipMigrations: '0044,0079,0080', recorded: false, seedIdentities: 0 }, false],
    [{ skipMigrations: '0044,0079,0080', recorded: true, seedIdentities: 0 }, true],
    [{ skipMigrations: '0044,0079,0080', recorded: false, seedIdentities: 5 }, true],
    [{ skipMigrations: '0079,0080', recorded: false, seedIdentities: 0 }, true],
    [{ skipMigrations: '1', appOnly: true, recorded: false, seedIdentities: 0 }, true],
  ]
  for (const [input, expected] of cases) {
    const { ok } = decide(input)
    if (ok !== expected) throw new Error(`self-check failed: ${JSON.stringify(input)} -> ok=${ok}`)
  }
  console.log(`self-check passed (${cases.length} cases)`)
}

// Same TLS policy as src/lib/db/ssl.ts and scripts/apply-migrations.mjs: Aiven
// presents a private CA, and pg-connection-string would otherwise override the
// explicit ssl option with sslmode.
function resolveSsl() {
  if (process.env.DATABASE_SSL === 'false') return undefined
  let caRaw = process.env.DATABASE_SSL_CA ?? ''
  if (!caRaw && process.env.AIVEN_CA_CERT_PATH) caRaw = process.env.AIVEN_CA_CERT_PATH
  if (!caRaw) {
    try {
      caRaw = readFileSync('/home/deploy/apps/relay/aiven-ca.pem', 'utf8')
    } catch {
      // no CA installed: keep the historical insecure mode
    }
  }
  const caPresent = caRaw.trim().length > 0
  const verify =
    process.env.DATABASE_SSL_VERIFY === 'true' || (process.env.DATABASE_SSL_VERIFY !== 'false' && caPresent)
  if (!verify) return { rejectUnauthorized: false }
  const ca = caPresent ? (caRaw.includes('-----BEGIN') ? caRaw : readFileSync(caRaw, 'utf8')) : undefined
  return { rejectUnauthorized: true, ...(ca ? { ca } : {}) }
}

function sanitizedConnectionString(connectionString) {
  return connectionString
    .replace(/([?&])sslmode=[^&]*/g, '$1')
    .replace(/([?&])ssl=[^&]*/g, '$1')
    .replace(/\?&/, '?')
    .replace(/[?&]$/, '')
}

async function main() {
  const skipMigrations = process.env.RELAY_SKIP_MIGRATIONS ?? ''
  const appOnly = skipMigrations === '1'
  const url =
    process.env.RELAY_DDL_DATABASE_URL || process.env.DATABASE_URL || process.env.SERVICE_DATABASE_URL
  if (!url) {
    // Without a connection the correction cannot be verified. When 0044 is
    // skipped this is exactly the case the guard exists for, so fail closed;
    // otherwise the runner itself fails loudly on a pending 0044.
    if (!appOnly && skipMigrations.split(',').map((v) => v.trim()).includes('0044')) {
      console.error('v13-preflight: FAILED — no database URL, cannot verify the 0044 hand-run correction.')
      process.exit(1)
    }
    console.warn('v13-preflight: no database URL; 0044 is not skipped, so the runner will fail loudly if it is pending')
    return
  }
  const ssl = resolveSsl()
  const pool = new pg.Pool({ connectionString: ssl ? sanitizedConnectionString(url) : url, max: 1, ssl })
  let recorded = false
  let seedIdentities = 0
  try {
    recorded =
      (await pool.query('select 1 from supabase_migrations.schema_migrations where version = $1 limit 1', ['0044']))
        .rowCount > 0
    if (!recorded) {
      try {
        seedIdentities = (
          await pool.query('select count(*)::int as n from revenue_identities where id = any($1)', [SEED_IDS])
        ).rows[0].n
      } catch {
        seedIdentities = 0 // older schema without the table
      }
    }
  } catch (error) {
    // A connection/tenant failure must never read as "correction present".
    const reason = error instanceof Error ? error.message : String(error)
    if (!appOnly && skipMigrations.split(',').map((v) => v.trim()).includes('0044')) {
      console.error(`v13-preflight: FAILED — could not verify the 0044 hand-run correction: ${reason}`)
      process.exit(1)
    }
    console.warn(`v13-preflight: could not reach the database (${reason}); 0044 is not skipped`)
    return
  } finally {
    await pool.end()
  }
  const verdict = decide({ skipMigrations, appOnly: skipMigrations === '1', recorded, seedIdentities })
  if (verdict.ok) {
    console.log(`v13-preflight: OK — ${verdict.reason}`)
    return
  }
  console.error(
    'v13-preflight: FAILED — 0044 is skipped and uncorrected.\n' +
      'Apply the corrected seed before activating: mirror the four fixture ids into neon_auth."user",\n' +
      'ensure the Aneeb and Hassan reps exist, then apply supabase/migrations/0044_seed_revenue_identities.sql\n' +
      'and record version 0044 in supabase_migrations.schema_migrations. See docs/RELAY_V13.1_RELEASE.md.',
  )
  process.exit(1)
}

if (process.argv.includes('--self-check')) selfCheck()
else main()
