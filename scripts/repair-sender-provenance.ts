#!/usr/bin/env node
/**
 * Sender-provenance repair (V7.3.1).
 *
 * Deterministic, tenant-safe, idempotent. It only removes a seller profile from
 * an inbound row and rebuilds an outbound profile from the connected account's
 * own linked profile. It never guesses a historical sender (rep_id is untouched)
 * and never changes message text or timestamps.
 *
 * Modes:
 *   --dry-run            classify and report only (default)
 *   --apply              snapshot every change into relay_provenance_repair, then repair
 *   --rollback <runId>   restore the snapshot taken by one apply run
 *   --org <id>           restrict to one organization (default: all)
 *   --json               machine-readable output
 *
 * Usage:
 *   npx tsx scripts/repair-sender-provenance.ts --dry-run
 *   RELAY_DDL_DATABASE_URL=... npx tsx scripts/repair-sender-provenance.ts --apply
 *   RELAY_DDL_DATABASE_URL=... npx tsx scripts/repair-sender-provenance.ts --rollback <runId>
 *
 * The backup table is created by supabase/migrations/20261208140000_provenance_repair_backup.sql.
 * Apply/rollback need an owner-level connection; dry-run works with a read-only one.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { planProvenanceRepair, type ProvenanceRepairContext, type ProvenanceRepairRow } from '@/lib/sales/provenance-repair'

function resolveSsl(): pg.ConnectionConfig['ssl'] {
  if (process.env.DATABASE_SSL === 'false') return undefined
  const caRaw = process.env.DATABASE_SSL_CA ?? ''
  const caPresent = caRaw.trim().length > 0
  const verify = process.env.DATABASE_SSL_VERIFY === 'true' || (process.env.DATABASE_SSL_VERIFY !== 'false' && caPresent)
  if (!verify) return { rejectUnauthorized: false }
  const ca = caPresent ? (caRaw.includes('-----BEGIN') ? caRaw : readFileSync(caRaw, 'utf8')) : undefined
  return { rejectUnauthorized: true, ...(ca ? { ca } : {}) }
}

function sanitizedConnectionString(connectionString: string) {
  return connectionString
    .replace(/([?&])sslmode=[^&]*/g, '$1')
    .replace(/([?&])ssl=[^&]*/g, '$1')
    .replace(/\?&/, '?')
    .replace(/[?&]$/, '')
}

function poolFor(connectionString: string) {
  const ssl = resolveSsl()
  return new pg.Pool({
    connectionString: ssl ? sanitizedConnectionString(connectionString) : connectionString,
    max: 1,
    ssl,
  })
}

function arg(flag: string): string | null {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] ?? null : null
}
const APPLY = process.argv.includes('--apply')
const ROLLBACK_ID = arg('--rollback')
const JSON_OUT = process.argv.includes('--json')
const ORG = arg('--org')

function log(message: string) {
  if (!JSON_OUT) console.log(message)
}
function emit(payload: Record<string, unknown>) {
  if (JSON_OUT) console.log(JSON.stringify(payload))
}

function connectionString(mode: 'read' | 'write'): string {
  const preferred = mode === 'write'
    ? (process.env.RELAY_DDL_DATABASE_URL ?? process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL)
    : (process.env.DATABASE_URL ?? process.env.SERVICE_DATABASE_URL ?? process.env.RELAY_DDL_DATABASE_URL)
  if (!preferred) {
    console.error('Set RELAY_DDL_DATABASE_URL (or DATABASE_URL) to run the provenance repair.')
    process.exit(1)
  }
  return preferred
}

async function ensureBackupTable(pool: pg.Pool) {
  await pool.query(`
    create table if not exists public.relay_provenance_repair (
      id bigint generated always as identity primary key,
      repair_run_id uuid not null,
      organization_id uuid not null,
      table_name text not null,
      row_id uuid not null,
      category text not null,
      old_sender_profile_id uuid,
      new_sender_profile_id uuid,
      old_sender_attribution_status text,
      new_sender_attribution_status text,
      reason text not null,
      repaired_at timestamptz not null default now()
    )
  `)
  await pool.query('create index if not exists relay_provenance_repair_run_idx on public.relay_provenance_repair (repair_run_id)')
  await pool.query('create index if not exists relay_provenance_repair_row_idx on public.relay_provenance_repair (table_name, row_id)')
}

interface Loaded {
  rows: ProvenanceRepairRow[]
  ctx: ProvenanceRepairContext
  orgCounts: Record<string, number>
}

/** Builds `where organization_id = $1` once so no operator input is interpolated. */
function orgClause(): { clause: string; params: string[] } {
  return ORG ? { clause: 'where organization_id = $1', params: [ORG] } : { clause: '', params: [] }
}

type Queryable = { query: pg.Pool['query'] }

async function load(executor: Queryable): Promise<Loaded> {
  const { clause, params } = orgClause()
  const [profiles, identities, assignments, coverage, messages] = await Promise.all([
    executor.query(`select id, rep_id from profiles ${clause}`, params),
    executor.query(`select id, profile_id from revenue_identities ${clause}`, params),
    executor.query(`select revenue_identity_id, rep_id from identity_assignments ${clause}`, params),
    executor.query(`select profile_id, rep_id from profile_coverage ${clause ? `${clause} and` : 'where'} active = true`, params),
    executor.query(
      `select id, organization_id, direction, rep_id, sender_profile_id, revenue_identity_id,
              sender_attribution_status, thread_status
         from messages ${clause}
        where direction in ('inbound', 'outbound') or direction is null
        limit 200000`,
      params,
    ),
  ])
  const rows: ProvenanceRepairRow[] = (messages.rows as Array<Record<string, unknown>>).map((r) => ({
    id: r.id as string,
    organizationId: (r.organization_id as string) ?? null,
    // Legacy rows with no direction default to outbound, matching the domain type.
    direction: r.direction === 'inbound' ? 'inbound' : 'outbound',
    repId: (r.rep_id as string) ?? null,
    senderProfileId: (r.sender_profile_id as string) ?? null,
    revenueIdentityId: (r.revenue_identity_id as string) ?? null,
    senderAttributionStatus: (r.sender_attribution_status as string) ?? null,
    threadStatus: (r.thread_status as string) ?? null,
  }))
  const orgCounts: Record<string, number> = {}
  for (const row of rows) {
    const org = row.organizationId ?? 'unknown'
    orgCounts[org] = (orgCounts[org] ?? 0) + 1
  }
  return {
    rows,
    orgCounts,
    ctx: {
      profiles: (profiles.rows as Array<Record<string, unknown>>).map((r) => ({ id: r.id as string, repId: (r.rep_id as string) ?? null })),
      identities: (identities.rows as Array<Record<string, unknown>>).map((r) => ({ id: r.id as string, profileId: (r.profile_id as string) ?? null })),
      assignments: (assignments.rows as Array<Record<string, unknown>>).map((r) => ({ revenueIdentityId: r.revenue_identity_id as string, repId: r.rep_id as string })),
      coverage: (coverage.rows as Array<Record<string, unknown>>).map((r) => ({ profileId: r.profile_id as string, repId: r.rep_id as string, active: true })),
    },
  }
}

function reportPlan(mode: string, plan: ReturnType<typeof planProvenanceRepair>, orgCounts: Record<string, number>) {
  emit({ mode, total: plan.decisions.length, counts: plan.counts, repairCount: plan.repairCount, organizations: orgCounts })
  if (JSON_OUT) return
  log(`Messages classified: ${plan.decisions.length}`)
  for (const [category, count] of Object.entries(plan.counts)) log(`  ${category}: ${count}`)
  log(`Repairs to apply: ${plan.repairCount}`)
  const samples = plan.decisions.filter((d) => d.repair).slice(0, 10)
  for (const d of samples) log(`  ${d.rowId} ${d.category}: ${d.repair?.reason}`)
  if (plan.repairCount > samples.length) log(`  … ${plan.repairCount - samples.length} more`)
}

async function dryRun() {
  const pool = poolFor(connectionString('read'))
  try {
    const { rows, ctx, orgCounts } = await load(pool)
    reportPlan('dry-run', planProvenanceRepair(rows, ctx), orgCounts)
  } finally {
    await pool.end()
  }
}

async function apply() {
  const pool = poolFor(connectionString('write'))
  try {
    // DDL and the before-snapshot run on the pool; the repair itself runs on a
    // single checked-out client so its queries never overlap.
    await ensureBackupTable(pool)
    const { rows, ctx, orgCounts } = await load(pool)
    const plan = planProvenanceRepair(rows, ctx)
    reportPlan('before', plan, orgCounts)
    if (plan.repairCount === 0) {
      log('Nothing to repair.')
      emit({ mode: 'apply', applied: 0, skipped: 0, runId: null })
      return
    }
    const runId = randomUUID()
    let applied = 0
    let skipped = 0
    const client = await pool.connect()
    try {
      await client.query('begin')
      try {
        for (const decision of plan.decisions) {
          if (!decision.repair) continue
          const row = rows.find((r) => r.id === decision.rowId)!
          const existing = await client.query(
            `select 1 from public.relay_provenance_repair where table_name = 'messages' and row_id = $1 and category = $2 limit 1`,
            [decision.rowId, decision.category],
          )
          if (existing.rowCount) {
            skipped += 1
            continue
          }
          await client.query(
            `insert into public.relay_provenance_repair
               (repair_run_id, organization_id, table_name, row_id, category,
                old_sender_profile_id, new_sender_profile_id,
                old_sender_attribution_status, new_sender_attribution_status, reason)
             values ($1,$2,'messages',$3,$4,$5,$6,$7,$8,$9)`,
            [
              runId,
              row.organizationId,
              decision.rowId,
              decision.category,
              row.senderProfileId,
              decision.repair.senderProfileId,
              row.senderAttributionStatus ?? null,
              decision.repair.senderAttributionStatus,
              decision.repair.reason,
            ],
          )
          await client.query(
            `update messages
                set sender_profile_id = $1, sender_attribution_status = $2
              where id = $3 and organization_id = $4`,
            [decision.repair.senderProfileId, decision.repair.senderAttributionStatus, decision.rowId, row.organizationId],
          )
          applied += 1
        }
        await client.query('commit')
      } catch (error) {
        await client.query('rollback')
        throw error
      }
    } finally {
      client.release()
    }
    log(`Applied ${applied} repair(s); skipped ${skipped} already-repaired row(s). Run id: ${runId}`)
    const after = await load(pool)
    const afterPlan = planProvenanceRepair(after.rows, after.ctx)
    emit({ mode: 'apply', applied, skipped, runId, before: plan.counts, after: afterPlan.counts })
    if (!JSON_OUT) {
      log('After:')
      for (const [category, count] of Object.entries(afterPlan.counts)) log(`  ${category}: ${count}`)
    }
  } finally {
    await pool.end()
  }
}

async function rollback(runId: string) {
  const pool = poolFor(connectionString('write'))
  const client = await pool.connect()
  try {
    await client.query('begin')
    let restored = 0
    try {
      const { rows } = await client.query(
        `select organization_id, row_id, old_sender_profile_id, old_sender_attribution_status
           from public.relay_provenance_repair where repair_run_id = $1`,
        [runId],
      )
      for (const row of rows as Array<Record<string, unknown>>) {
        await client.query(
          `update messages
              set sender_profile_id = $1, sender_attribution_status = $2
            where id = $3 and organization_id = $4`,
          [row.old_sender_profile_id, row.old_sender_attribution_status, row.row_id, row.organization_id],
        )
        restored += 1
      }
      await client.query('delete from public.relay_provenance_repair where repair_run_id = $1', [runId])
      await client.query('commit')
    } catch (error) {
      await client.query('rollback')
      throw error
    }
    log(`Rolled back ${restored} row(s) for run ${runId}`)
    emit({ mode: 'rollback', runId, restored })
  } finally {
    client.release()
    await pool.end()
  }
}

async function main() {
  if (ROLLBACK_ID) return rollback(ROLLBACK_ID)
  if (APPLY) return apply()
  return dryRun()
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
