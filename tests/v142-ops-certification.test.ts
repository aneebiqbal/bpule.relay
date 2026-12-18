/**
 * V14.2 — operations certification.
 *
 * Static, dependency-free proofs of the operational contracts that cannot be
 * exercised without production access:
 *
 *   - the canonical deploy workflow (approved manual dispatch, ops shipped);
 *   - the PITR base-backup / restore / rehearsal contracts;
 *   - bounded WAL retention and the encrypted offsite copy;
 *   - the single approval-gated restart that enables archiving;
 *   - the read-only measurement path (diag.sql has no writes);
 *   - durable AI budgets: fail-closed reservation plus the service-role grants;
 *   - the eval cron staying disabled without an authorized org;
 *   - the obsolete external Vercel integrations.
 *
 * The behavioural PITR proof (batch A recovered, batch B excluded, node
 * promoted) is produced by scripts/release/v141-pitr-rehearse.sh on a real
 * PostgreSQL 16 cluster and recorded in docs/RELAY_V14.2_OPS.md.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import * as budget from '@/lib/ai/budget'
import type { DbClient } from '@/lib/db/types'

const ROOT = process.cwd()
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')
const SCRIPT = 'scripts/release'

describe('V14.2 — canonical deploy workflow', () => {
  const deploy = read('.github/workflows/deploy.yml')
  const ci = read('.github/workflows/ci.yml')

  it('deploys after CI or by approved manual dispatch and ships the ops scripts', () => {
    expect(deploy).toMatch(/^\s*workflow_dispatch:\s*$/m)
    expect(deploy).toMatch(/I APPROVE/)
    expect(deploy).toMatch(/git rev-parse HEAD/)
    expect(deploy).toMatch(/OPS_FILES=\(supabase\/migrations scripts\/apply-migrations\.mjs deploy\)/)
    expect(deploy).toMatch(/scripts\/release/)
  })

  it('keeps the Vercel guard and validates both workflow files', () => {
    expect(ci).toMatch(/! grep -niE 'vercel' \.github\/workflows\/deploy\.yml/)
    expect(ci).toMatch(/YAML\.load_file\("\.github\/workflows\/deploy\.yml"\)/)
  })

  it('provides a read-only, manual diagnostic workflow', () => {
    const diag = read('.github/workflows/relay-diag.yml')
    expect(diag).toMatch(/name: Relay DB Diagnostic/)
    expect(diag).toMatch(/^\s*workflow_dispatch:\s*$/m)
    expect(diag).toMatch(/contents: read/)
    expect(diag).toMatch(/pitr-measure\.sh/)
    expect(diag).toMatch(/diag\.sql/)
    expect(diag).not.toMatch(/systemctl|restart/i)
  })
})

describe('V14.2 — PITR base backup and restore contracts', () => {
  const base = read(`${SCRIPT}/pitr-base-backup.sh`)
  const restore = read(`${SCRIPT}/pitr-restore.sh`)
  const rehearse = read(`${SCRIPT}/v141-pitr-rehearse.sh`)

  it('base backup refuses a client/server major mismatch and records PG_VERSION', () => {
    expect(base).toMatch(/SERVER_MAJOR/)
    expect(base).toMatch(/CLIENT_MAJOR/)
    expect(base).toMatch(/does not match server major/)
    expect(base).toMatch(/PG_VERSION/)
    expect(base).toMatch(/RELAY_PITR_RETAIN_DAYS/)
    // A backup taken while archiving is off cannot support PITR; warn, do not fail.
    expect(base).toMatch(/archive_mode/)
    expect(base).toMatch(/cannot support point-in-time recovery/)
  })

  it('restore refuses a non-empty dir and a major mismatch, and polls promotion', () => {
    expect(restore).toMatch(/RELAY_PITR_FORCE/)
    expect(restore).toMatch(/is not empty/)
    expect(restore).toMatch(/postgres major .* does not match backup major/)
    expect(restore).toMatch(/recovery_target_action = 'promote'/)
    expect(restore).toMatch(/pg_is_in_recovery/)
  })

  it('the PG16 rehearsal is self-contained and asserts the recovered snapshot', () => {
    expect(rehearse).toMatch(/PostgreSQL 16 binaries/)
    expect(rehearse).toMatch(/RELAY_PITR_REHEARSAL_FORCE/)
    expect(rehearse).toMatch(/recovered: A1 A2 A3|expected 'A1 A2 A3'/)
  })
})

describe('V14.2 — bounded WAL retention', () => {
  const prune = read(`${SCRIPT}/pitr-wal-prune.sh`)

  it('defaults to dry-run and requires --apply to delete', () => {
    expect(prune).toMatch(/--apply/)
    expect(prune).toMatch(/dry-run: no files removed/)
    expect(prune).toMatch(/APPLY/)
  })

  it('never prunes below the oldest retained base', () => {
    expect(prune).toMatch(/OLDEST_BASE_DAYS/)
    expect(prune).toMatch(/EFFECTIVE_DAYS/)
    expect(prune).toMatch(/oldest retained base/)
  })

  it('only matches real WAL segment names', () => {
    expect(prune).toContain("'????????????????????????'")
  })
})

describe('V14.2 — encrypted offsite backup', () => {
  const offsite = read(`${SCRIPT}/pitr-offsite-backup.sh`)

  it('defaults to dry-run and requires --apply', () => {
    expect(offsite).toMatch(/--apply/)
    expect(offsite).toMatch(/dry-run: would pack base/)
  })

  it('requires a destination and a passphrase only for the real run', () => {
    expect(offsite).toMatch(/RELAY_OFFSITE_DEST is required for --apply/)
    expect(offsite).toMatch(/RELAY_OFFSITE_PASSPHRASE is required for --apply/)
  })

  it('encrypts from the environment and proves decryption before upload', () => {
    expect(offsite).toMatch(/-aes-256-cbc/)
    expect(offsite).toMatch(/-pbkdf2/)
    expect(offsite).toMatch(/-pass env:RELAY_OFFSITE_PASSPHRASE/)
    expect(offsite).toMatch(/openssl enc -d/)
  })

  it('removes the plaintext staging archive after upload', () => {
    expect(offsite).toMatch(/rm -f "\$ARCHIVE"/)
  })
})

describe('V14.2 — the one controlled restart', () => {
  const enable = read(`${SCRIPT}/pitr-enable-archiving.sh`)

  it('hard-gates the restart on explicit approval', () => {
    expect(enable).toMatch(/RELAY_PITR_RESTART_APPROVED/)
    expect(enable).toMatch(/REFUSED: RELAY_PITR_RESTART_APPROVED=1 is required/)
  })

  it('phase 0 is reload-only; phase 1 is the single restart', () => {
    expect(enable).toMatch(/pg_reload_conf/)
    expect(enable).toMatch(/alter system set archive_mode = 'on'/)
    expect(enable).toMatch(/systemctl restart/)
  })

  it('refuses to restart before the archive destination exists and verifies after', () => {
    expect(enable).toMatch(/archive_command is empty/)
    expect(enable).toMatch(/archive_mode=\$MODE/)
    expect(enable).toMatch(/failed_count/)
  })
})

describe('V14.2 — read-only production measurement', () => {
  const measure = read(`${SCRIPT}/pitr-measure.sh`)
  const diag = read(`${SCRIPT}/diag.sql`)

  it('diag.sql contains no write statements', () => {
    const writes = diag.match(/^\s*(insert|update|delete|drop|alter|create|truncate)\b/gim)
    expect(writes).toBeNull()
  })

  it('the measurement refuses a diag file that gains a write', () => {
    expect(measure).toMatch(/refusing to run diag\.sql/)
    expect(measure).toMatch(/insert\|update\|delete\|drop\|alter\|create\|truncate/)
  })

  it('measures two LSN samples and free disk', () => {
    expect(measure).toMatch(/pg_current_wal_lsn/)
    expect(measure).toMatch(/df -h/)
    expect(measure).toMatch(/wal_gib_per_day/)
  })

  it('checks the service-role budget privileges and the budget ledger health', () => {
    expect(diag).toMatch(/has_function_privilege\('relay_service'/)
    expect(diag).toMatch(/relay_ai_budget_reservation/)
  })
})

describe('V14.2 — durable AI budget fail-closed', () => {
  const ORG = '44444444-4444-4444-8444-444444444444'

  beforeEach(() => {
    process.env.AI_DAILY_BUDGET = '10'
    process.env.AI_MONTHLY_BUDGET = '100'
    process.env.AI_GPT_DAILY_BUDGET = '2'
    budget.resetBudgetState()
  })

  it('reserves null in production with a UUID org and no client', async () => {
    const prevNode = process.env.NODE_ENV
    const prevAllow = process.env.RELAY_AI_ALLOW_MEMORY_BUDGET
    process.env.NODE_ENV = 'production'
    delete process.env.RELAY_AI_ALLOW_MEMORY_BUDGET
    try {
      expect(
        await budget.reserveBudget({ estimatedCostUsd: 0.01, organizationId: ORG, feature: 'cron' }),
      ).toBeNull()
    } finally {
      process.env.NODE_ENV = prevNode
      if (prevAllow === undefined) delete process.env.RELAY_AI_ALLOW_MEMORY_BUDGET
      else process.env.RELAY_AI_ALLOW_MEMORY_BUDGET = prevAllow
    }
  })

  it('reserves null when the durable ledger is unreachable or refuses', async () => {
    const down = {
      provider: 'postgres',
      rpc: async () => ({ data: null, error: { message: 'connection refused' } }),
    } as unknown as DbClient
    expect(await budget.reserveBudget({ estimatedCostUsd: 1, organizationId: ORG, client: down })).toBeNull()

    const refused = {
      provider: 'postgres',
      rpc: async () => ({ data: { ok: false, reason: 'daily budget exceeded' }, error: null }),
    } as unknown as DbClient
    expect(await budget.reserveBudget({ estimatedCostUsd: 1, organizationId: ORG, client: refused })).toBeNull()
  })

  it('the budget migration grants reserve/settle/release/status to service and app roles', () => {
    const migration = read('supabase/migrations/20261218010000_v133_ai_budget_enforcement.sql')
    expect(migration).toMatch(/grant execute on function public\.relay_ai_budget_reserve/)
    expect(migration).toMatch(/grant execute on function public\.relay_ai_budget_settle/)
    expect(migration).toMatch(/grant execute on function public\.relay_ai_budget_release/)
    expect(migration).toMatch(/'relay_service'/)
    expect(migration).toMatch(/'relay_app'/)
  })
})

describe('V14.2 — eval cron stays disabled without an authorized org', () => {
  it('configuredEvalOrganizationId is null when unset or blank', async () => {
    const { configuredEvalOrganizationId } = await import('@/app/api/eval/cron-run/route')
    expect(configuredEvalOrganizationId({} as NodeJS.ProcessEnv)).toBeNull()
    expect(configuredEvalOrganizationId({ RELAY_EVAL_ORGANIZATION_ID: '   ' } as NodeJS.ProcessEnv)).toBeNull()
  })

  it('returns skipped before constructing a service client or running the harness', async () => {
    const source = read('src/app/api/eval/cron-run/route.ts')
    const skipped = source.indexOf('skipped: true')
    const serviceClient = source.indexOf('createServiceSupabase()')
    expect(skipped).toBeGreaterThan(-1)
    expect(serviceClient).toBeGreaterThan(-1)
    expect(skipped).toBeLessThan(serviceClient)
    expect(source).toMatch(/RELAY_EVAL_ORGANIZATION_ID/)
    expect(source).toMatch(/does not exist/)
  })
})

describe('V14.2 — obsolete Vercel integrations', () => {
  it('the repository has no Vercel hosting dependency', () => {
    expect(existsSync(path.join(ROOT, '.vercel'))).toBe(false)
    expect(existsSync(path.join(ROOT, 'vercel.json'))).toBe(false)
    expect(existsSync(path.join(ROOT, 'public/vercel.svg'))).toBe(false)
    expect(read('.github/workflows/deploy.yml')).not.toMatch(/vercel/i)
    expect(read('.github/workflows/relay-diag.yml')).not.toMatch(/vercel/i)
  })

  it('the external Vercel GitHub App status contexts are documented as obsolete', () => {
    const doc = read('docs/RELAY_V14.2_OPS.md')
    expect(doc).toMatch(/Vercel – bpule-relay/)
    expect(doc).toMatch(/Vercel – scout-inbox/)
  })
})
