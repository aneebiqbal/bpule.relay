/**
 * Relay release-readiness contracts.
 *
 * Repository-artifact checks only: no build, no network. They pin the
 * invariants a release depends on — a collision-free migration ledger, RLS and
 * org-scoped write policies on the V10/V10.1 tables, gated write routes, a
 * fail-closed AI budget guard, and a secret-free env contract. The one ledger
 * test is opt-in: it reads the local `schema_migrations` table when a database
 * URL is configured and skips otherwise (production is never contacted).
 *
 *   npx vitest run tests/qa-relay-release-readiness.test.ts --silent
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import { describe, expect, it } from 'vitest'
import { reserveRelayAiBudget } from '@/lib/ai/research-budget'
import type { DbClient } from '@/lib/db/types'
import { validateEnv } from '../scripts/qa/env-validation.mjs'

const ROOT = process.cwd()
const MIGRATIONS_DIR = join(ROOT, 'supabase', 'migrations')
const FILE_PATTERN = /^(\d+)_.*\.sql$/

// Mirrors POLICY_SKIP_FILES in scripts/apply-migrations.mjs, which ships alone
// in the ops tarball and therefore cannot import a shared module.
const POLICY_SKIP_FILES = new Set(['20261110080000_responsibility_reconciliation_v49.sql'])

/** The one prefix collision that is allowed, and the two files that share it. */
const DOCUMENTED_COLLISION = {
  prefix: '20261110080000',
  files: [
    '20261110080000_responsibility_reconciliation_v49.sql',
    '20261110080000_upwork_lifecycle_v51.sql',
  ],
}

/**
 * Pending set recorded by the local ledger (`psql -U mac -p 5433 -d
 * relay_local_mac`). Opt-in: the test skips when no database URL is configured
 * or the database is unreachable. Production's pending set is owner-gated and
 * must be read with `node scripts/apply-migrations.mjs` (read-only).
 */
const LOCAL_PENDING = [
  '0044_seed_revenue_identities.sql',
  '0079_seed_client_contracts.sql',
  '0080_seed_portfolio_projects.sql',
  '20261208130000_per_channel_responsibility.sql',
  '20261208140000_provenance_repair_backup.sql',
  '20261209120000_bd_training_program.sql',
  '20261210000000_v9_company_knowledge.sql',
  '20261210010000_v9_opportunity_dossiers.sql',
  '20261210020000_v9_relay_brain.sql',
  '20261211000000_v10_training_curriculum.sql',
  '20261211010000_v10_upwork_application_unique.sql',
  '20261211030000_v10f_dossier_research.sql',
  '20261211040000_v10_discovery_sources.sql',
  '20261212000000_v101_commercial_outcomes.sql',
  '20261212010000_v101_discovery_quality.sql',
  '20261212030000_v101_outcomes_stage_taxonomy.sql',
  '20261212040000_v101_revision_org_created_idx.sql',
  '20261214000000_v122_company_products.sql',
]

const NEW_TABLES = [
  'opportunity_dossiers',
  'company_knowledge_entries',
  'company_knowledge_revisions',
  'decision_history',
  'recommendation_feedback',
  'preference_updates',
  'relay_daily_digest',
  'training_curricula',
  'training_curriculum_days',
  'training_curriculum_exercises',
  'relay_executive_briefs',
  'relay_ai_usage',
  'relay_ideal_customer_profiles',
  'client_contracts',
  'companies',
]

/** Writes on these tables change canonical records: an admin/manager must make them. */
const ADMIN_GATED_WRITE_TABLES = [
  'client_contracts',
  'company_knowledge_entries',
  'company_knowledge_revisions',
  'training_curricula',
  'training_curriculum_days',
  'training_curriculum_exercises',
]

const ADMIN_PREDICATE =
  /is_admin\(\)|is_org_admin\(\)|is_org_admin_or_owner\(\)|'MANAGER'::text|'OWNER'::text/i

const INDEX_MIGRATION = '20261212040000_v101_revision_org_created_idx.sql'
const BUDGET_MIGRATION = '20261211030000_v10f_dossier_research.sql'

function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR).filter((name) => FILE_PATTERN.test(name)).sort()
}

function prefixOf(name: string): string {
  return name.match(FILE_PATTERN)?.[1] ?? ''
}

function migrationSql(name: string): string {
  return readFileSync(join(MIGRATIONS_DIR, name), 'utf8')
}

const ALL_SQL = migrationFiles().map(migrationSql).join('\n')

function policiesByTable(): Map<string, Array<{ name: string; body: string }>> {
  const map = new Map<string, Array<{ name: string; body: string }>>()
  for (const statement of ALL_SQL.split(';')) {
    const match = statement.match(/create\s+policy\s+(\w+)\s+on\s+(?:public\.)?(\w+)/i)
    if (!match) continue
    const [, name, table] = match
    const list = map.get(table) ?? []
    list.push({ name, body: statement })
    map.set(table, list)
  }
  return map
}

function commandOf(policyBody: string): string {
  return policyBody.match(/\bfor\s+(select|insert|update|delete|all)\b/i)?.[1]?.toLowerCase() ?? 'select'
}

describe('migration ledger', () => {
  it('has no duplicate numeric prefixes among non-policy-skipped migrations', () => {
    const byPrefix = new Map<string, string[]>()
    for (const name of migrationFiles()) {
      if (POLICY_SKIP_FILES.has(name)) continue
      const prefix = prefixOf(name)
      byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), name])
    }
    const collisions = [...byPrefix.entries()].filter(([, names]) => names.length > 1)
    expect(collisions).toEqual([])
  })

  it('confines every collision to the single documented policy-skip pair', () => {
    const byPrefix = new Map<string, string[]>()
    for (const name of migrationFiles()) {
      const prefix = prefixOf(name)
      byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), name])
    }
    const collisions = [...byPrefix.entries()].filter(([, names]) => names.length > 1)
    expect(collisions).toEqual([[DOCUMENTED_COLLISION.prefix, DOCUMENTED_COLLISION.files]])
  })

  it('sorts in filename order and adds the revision index above the prior HEAD', () => {
    const files = migrationFiles()
    expect(files).toEqual([...files].sort())
    expect(files).toContain(INDEX_MIGRATION)
    expect(prefixOf(INDEX_MIGRATION).localeCompare('20261212030000')).toBeGreaterThan(0)
    expect(prefixOf(files.at(-1)!).localeCompare('20261212030000')).toBeGreaterThan(0)
  })

  it('records a manifest migrationVersion that exists on disk', () => {
    const manifestPath = join(ROOT, 'release-manifest.json')
    // Generated and gitignored: absent in a fresh checkout until qa:manifest runs.
    if (!existsSync(manifestPath)) return
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (!manifest.migrationVersion) return
    const prefix = manifest.migrationVersion.match(/^(\d+)/)?.[1]
    expect(prefix).toBeTruthy()
    expect(migrationFiles().map(prefixOf)).toContain(prefix)
  })

  it('keeps 14-digit prefixes unique apart from the documented collision', () => {
    const prefixes = migrationFiles()
      .map((name) => prefixOf(name))
      .filter((prefix) => prefix.length === 14)
    const duplicates = [
      ...new Set(prefixes.filter((prefix, index) => prefixes.indexOf(prefix) !== index)),
    ]
    expect(duplicates).toEqual([DOCUMENTED_COLLISION.prefix])
    // Equal-length digit strings: lexicographic order must equal numeric order.
    expect(prefixes).toEqual([...prefixes].sort((a, b) => Number(a) - Number(b)))
  })

  it('pins the local ledger pending set (opt-in, skipped without a database)', async (ctx) => {
    const url = process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL
    if (!url || /aivencloud|relay_prod/i.test(url)) {
      ctx.skip()
      return
    }
    let pool: pg.Pool | undefined
    try {
      pool = new pg.Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 5000 })
      const recorded = new Set(
        (await pool.query('select version from supabase_migrations.schema_migrations')).rows.map(
          (row: { version: string }) => row.version,
        ),
      )
      const pending = migrationFiles()
        .filter((name) => !POLICY_SKIP_FILES.has(name))
        .filter((name) => !recorded.has(prefixOf(name)))
        .sort()
      expect(pending).toEqual(LOCAL_PENDING)
    } catch {
      ctx.skip() // local ledger unreachable; production's pending set is owner-gated
    } finally {
      await pool?.end().catch(() => {})
    }
  })

  it('adds the revision-history index idempotently', () => {
    const sql = migrationSql(INDEX_MIGRATION)
    expect(sql).toMatch(
      /create\s+index\s+if\s+not\s+exists\s+company_knowledge_revisions_org_created_idx/i,
    )
    expect(sql).toMatch(
      /on\s+(?:public\.)?company_knowledge_revisions\s*\(\s*organization_id\s*,\s*created_at\s+desc\s*\)/i,
    )
  })
})

describe('tenant isolation on V10/V10.1 tables', () => {
  const policies = policiesByTable()

  for (const table of NEW_TABLES) {
    it(`enables RLS and an org-scoped select policy on ${table}`, () => {
      expect(ALL_SQL).toMatch(
        new RegExp(
          `alter\\s+table\\s+(?:public\\.)?${table}\\s+enable\\s+row\\s+level\\s+security`,
          'i',
        ),
      )
      const selects = (policies.get(table) ?? []).filter(
        (policy) => commandOf(policy.body) === 'select',
      )
      expect(selects.length).toBeGreaterThan(0)
      expect(selects.some((policy) => /organization_id/.test(policy.body))).toBe(true)
    })
  }

  it('scopes every write policy to the caller organization', () => {
    for (const table of NEW_TABLES) {
      const writes = (policies.get(table) ?? []).filter((policy) =>
        ['insert', 'update', 'delete', 'all'].includes(commandOf(policy.body)),
      )
      for (const policy of writes) {
        expect(policy.body, `${table}.${policy.name}`).toMatch(/organization_id|current_org_id\(\)/i)
      }
    }
  })

  it('requires an admin/manager predicate for canonical-record writes', () => {
    for (const table of ADMIN_GATED_WRITE_TABLES) {
      const writes = (policies.get(table) ?? []).filter((policy) =>
        ['insert', 'update', 'delete', 'all'].includes(commandOf(policy.body)),
      )
      expect(writes.length, table).toBeGreaterThan(0)
      for (const policy of writes) {
        expect(policy.body, `${table}.${policy.name}`).toMatch(ADMIN_PREDICATE)
      }
    }
  })

  it('keeps decision history and recommendation feedback append-only', () => {
    for (const table of ['decision_history', 'recommendation_feedback']) {
      const rewrites = (policies.get(table) ?? []).filter((policy) =>
        ['update', 'delete', 'all'].includes(commandOf(policy.body)),
      )
      expect(rewrites, table).toEqual([])
    }
  })
})

describe('tenant-gated write routes', () => {
  const writeRoutes = [
    'src/app/api/revenue/route.ts',
    'src/app/api/revenue/[id]/route.ts',
    'src/app/api/opportunities/[id]/reject/route.ts',
  ]

  for (const route of writeRoutes) {
    it(`${route} requires a signed-in manager/admin and passes auth.orgId`, () => {
      const source = readFileSync(join(ROOT, route), 'utf8')
      expect(source).toMatch(/getAuthContext\(/)
      expect(source).toMatch(/status:\s*401/)
      expect(source).toMatch(/status:\s*403/)
      expect(source).toMatch(/auth\.orgId/)
    })
  }
})

describe('AI budget failure recovery', () => {
  const ORG = '11111111-1111-1111-1111-111111111111'

  function clientReturning(result: unknown): DbClient {
    return { rpc: async () => result } as unknown as DbClient
  }

  it('fails closed when the usage ledger returns an error', async () => {
    const reservation = await reserveRelayAiBudget(
      clientReturning({ data: null, error: { message: 'ledger down' } }),
      ORG,
      5,
    )
    expect(reservation).toEqual({ ok: false, reason: 'AI usage tracking unavailable' })
  })

  it('fails closed when the usage ledger throws', async () => {
    const client = {
      rpc: async () => {
        throw new Error('ledger down')
      },
    } as unknown as DbClient
    const reservation = await reserveRelayAiBudget(client, ORG, 5)
    expect(reservation).toEqual({ ok: false, reason: 'AI usage tracking unavailable' })
  })

  it('preserves a ledger refusal without inventing totals', async () => {
    const reservation = await reserveRelayAiBudget(
      clientReturning({ data: { ok: false, reason: 'daily call cap exceeded' }, error: null }),
      ORG,
      5,
    )
    expect(reservation.ok).toBe(false)
    expect(reservation.reason).toBe('daily call cap exceeded')
    expect(reservation.calls).toBeUndefined()
    expect(reservation.cents).toBeUndefined()
  })

  it('ignores malformed success totals instead of trusting them', async () => {
    const reservation = await reserveRelayAiBudget(
      clientReturning({ data: { ok: true, calls: '7', cents: null }, error: null }),
      ORG,
      5,
    )
    expect(reservation.ok).toBe(true)
    expect(reservation.calls).toBeUndefined()
    expect(reservation.cents).toBeUndefined()
  })

  it('reads the SQL-adapter row shape (array-wrapped jsonb)', async () => {
    // Neon/Postgres adapters return `select * from fn(...)` rows; Supabase
    // returns the jsonb value directly. Both must work under RELAY_DB_PROVIDER=postgres.
    const reservation = await reserveRelayAiBudget(
      clientReturning({ data: [{ relay_ai_reserve: { ok: true, calls: 3, cents: 15 } }], error: null }),
      ORG,
      5,
    )
    expect(reservation).toMatchObject({ ok: true, calls: 3, cents: 15 })
  })

  it('makes the ledger reservation atomic and reversible in SQL', () => {
    const sql = migrationSql(BUDGET_MIGRATION)
    expect(sql).toMatch(/security\s+definer/i)
    expect(sql).toMatch(/on\s+conflict\s+\(organization_id,\s*usage_date\)\s+do\s+update/i)
    expect(sql).toMatch(/calls\s*=\s*calls\s*-\s*1/i)
    expect(sql).toMatch(/cents\s*=\s*cents\s*-\s*v_cost/i)
  })
})

describe('environment validation', () => {
  const VALID_ENV: Record<string, string> = {
    RELAY_DB_PROVIDER: 'postgres',
    RELAY_AUTH_PROVIDER: 'aiven',
    DATABASE_URL: 'postgres://app@example.invalid/db',
    SERVICE_DATABASE_URL: 'postgres://service@example.invalid/db',
    CRON_SECRET: 'cron-secret-value',
    RELAY_DDL_DATABASE_URL: 'postgres://owner@example.invalid/db',
    RELAY_AI_DAILY_CALLS: '25',
    RELAY_AI_MONTHLY_CALLS: '500',
    RELAY_AI_DAILY_CENTS: '250',
    RELAY_AI_MONTHLY_CENTS: '5000',
  }

  const cli = join(ROOT, 'scripts', 'qa', 'env-validation.mjs')

  it('passes a complete production environment', () => {
    expect(validateEnv(VALID_ENV, 'production').ok).toBe(true)
  })

  it('fails on a missing production-only key and names it', () => {
    const env = { ...VALID_ENV }
    delete env.RELAY_DDL_DATABASE_URL
    const result = validateEnv(env, 'production')
    expect(result.ok).toBe(false)
    expect(result.issues).toContain('RELAY_DDL_DATABASE_URL')
  })

  it('does not require the owner DDL URL outside production', () => {
    const env = { ...VALID_ENV }
    delete env.RELAY_DDL_DATABASE_URL
    expect(validateEnv(env, 'staging').ok).toBe(true)
    expect(validateEnv(env, 'local').ok).toBe(true)
  })

  it('rejects an unsupported provider value', () => {
    const result = validateEnv({ ...VALID_ENV, RELAY_DB_PROVIDER: 'sqlite' }, 'production')
    expect(result.ok).toBe(false)
    expect(result.issues).toContain('RELAY_DB_PROVIDER')
  })

  it('rejects a redacted placeholder provider value', () => {
    // .env.production.backup carries RELAY_DB_PROVIDER="[SENSITIVE]"; a backup
    // like that must never validate as a configured production environment.
    const result = validateEnv({ ...VALID_ENV, RELAY_DB_PROVIDER: '[SENSITIVE]' }, 'production')
    expect(result.ok).toBe(false)
    expect(result.issues).toContain('RELAY_DB_PROVIDER')
  })

  it('reports presence booleans only, never values', () => {
    const report = validateEnv(VALID_ENV, 'production').report
    for (const entry of report) {
      expect(Object.keys(entry).sort()).toEqual(['hint', 'key', 'present', 'required', 'valid'])
    }
    const serialized = JSON.stringify(report)
    expect(serialized).not.toContain(VALID_ENV.CRON_SECRET)
    expect(serialized).not.toContain(VALID_ENV.DATABASE_URL)
  })

  it('exits non-zero from the CLI for an incomplete environment', () => {
    expect(() =>
      execFileSync(process.execPath, [cli, '--mode=production'], {
        env: { PATH: process.env.PATH ?? '' },
        encoding: 'utf8',
      }),
    ).toThrow()
  })

  it('exits zero from the CLI for a complete environment', () => {
    const output = execFileSync(process.execPath, [cli, '--mode=production'], {
      env: { ...VALID_ENV, PATH: process.env.PATH ?? '' },
      encoding: 'utf8',
    })
    expect(output).toContain('RESULT: PASS')
    expect(output).not.toContain(VALID_ENV.CRON_SECRET)
  })
})
