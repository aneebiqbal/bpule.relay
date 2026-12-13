#!/usr/bin/env node
/**
 * Historical lead-source backfill — evidence-only.
 *
 * The forward write path now sets `leads.source` from the sending identity's
 * channel (fixed in this release). This tool accounts for the rows created
 * before that fix. It derives the source from reliable evidence only:
 *
 *   1. the lead's revenue identity channel (`revenue_identities.channel`)
 *   2. the sender profile's platform (`profiles.platform`)
 *
 * It never infers a source from a company name, a message body or an
 * assumption. When neither source of evidence exists the lead stays `null`
 * (unknown) — an unknown source is reported as unknown, never guessed.
 *
 *   node scripts/release/relay-source-backfill.mjs             # dry-run (default)
 *   node scripts/release/relay-source-backfill.mjs --apply    # idempotent repair + audit
 *   node scripts/release/relay-source-backfill.mjs --audit    # what apply recorded
 *   node scripts/release/relay-source-backfill.mjs --rollback # restore before-images
 *
 * Requires RELAY_DDL_DATABASE_URL (the owner DSN). Production writes require
 * explicit owner authorization; the dry-run creates nothing.
 */
import pg from 'pg'

function connectionString() {
  const url = process.env.RELAY_DDL_DATABASE_URL || process.env.DATABASE_URL || process.env.SERVICE_DATABASE_URL
  if (!url) throw new Error('no database URL (set RELAY_DDL_DATABASE_URL)')
  return url
}

const CHANNEL_TO_SOURCE = new Map([
  ['linkedin', 'linkedin'],
  ['upwork', 'upwork'],
  ['email', 'email'],
  ['referral', 'referral'],
])

function sourceFromChannel(channel) {
  const key = String(channel ?? '').trim().toLowerCase()
  if (!key) return null
  return CHANNEL_TO_SOURCE.get(key) ?? 'other'
}

async function auditTable(client) {
  await client.query(`
    create table if not exists relay_source_backfill_audit (
      id bigint generated always as identity primary key,
      lead_id uuid not null,
      before_source text,
      after_source text,
      evidence text not null,
      applied_at timestamptz not null default now(),
      rolled_back_at timestamptz
    )`)
  await client.query(`create unique index if not exists relay_source_backfill_audit_lead_idx
    on relay_source_backfill_audit (lead_id) where rolled_back_at is null`)
}

const SELECT = `
  select l.id,
         l.source,
         l.revenue_identity_id,
         l.sender_profile_id,
         ri.channel as identity_channel,
         p.platform as profile_platform
  from leads l
  left join revenue_identities ri on ri.id = l.revenue_identity_id
  left join profiles p on p.id = l.sender_profile_id
  where l.source is null
  order by l.created_at
  limit 5000`

async function collect(client) {
  const { rows } = await client.query(SELECT)
  return rows.map((row) => {
    const evidence = row.identity_channel
      ? `revenue_identities.channel=${row.identity_channel}`
      : row.profile_platform
        ? `profiles.platform=${row.profile_platform}`
        : null
    const after = evidence ? sourceFromChannel(row.identity_channel ?? row.profile_platform) : null
    return { leadId: row.id, before: row.source, after, evidence: evidence ?? 'none' }
  })
}

async function dryRun(client) {
  const rows = await collect(client)
  const unknown = rows.filter((r) => r.after === null)
  const bySource = {}
  for (const r of rows.filter((r) => r.after !== null)) bySource[r.after] = (bySource[r.after] ?? 0) + 1
  console.log(JSON.stringify({
    mode: 'dry-run',
    affected: rows.length,
    resolvable: rows.length - unknown.length,
    stayed_unknown: unknown.length,
    bySource,
    sample: rows.slice(0, 20),
  }, null, 2))
}

async function apply(client) {
  await auditTable(client)
  const rows = await collect(client)
  let applied = 0
  for (const row of rows) {
    if (row.after === null) continue
    const { rowCount } = await client.query(
      `update leads set source = $1 where id = $2 and source is null`,
      [row.after, row.leadId],
    )
    if (rowCount === 1) {
      await client.query(
        `insert into relay_source_backfill_audit (lead_id, before_source, after_source, evidence)
         values ($1, $2, $3, $4)
         on conflict do nothing`,
        [row.leadId, row.before, row.after, row.evidence],
      )
      applied += 1
    }
  }
  console.log(JSON.stringify({ mode: 'apply', applied }, null, 2))
}

async function audit(client) {
  await auditTable(client)
  const { rows } = await client.query(
    `select lead_id, before_source, after_source, evidence, applied_at
     from relay_source_backfill_audit where rolled_back_at is null order by applied_at`,
  )
  console.log(JSON.stringify({ mode: 'audit', rows: rows.length, audits: rows }, null, 2))
}

async function rollback(client) {
  await auditTable(client)
  const { rows } = await client.query(
    `select id, lead_id, before_source from relay_source_backfill_audit where rolled_back_at is null order by applied_at`,
  )
  let restored = 0
  for (const row of rows) {
    await client.query(`update leads set source = $1 where id = $2`, [row.before_source, row.lead_id])
    await client.query(`update relay_source_backfill_audit set rolled_back_at = now() where id = $1`, [row.id])
    restored += 1
  }
  console.log(JSON.stringify({ mode: 'rollback', restored }, null, 2))
}

async function main() {
  const isApply = process.argv.includes('--apply')
  const isRollback = process.argv.includes('--rollback')
  const isAudit = process.argv.includes('--audit')
  const client = new pg.Client({ connectionString: connectionString() })
  await client.connect()
  try {
    if (isApply) await apply(client)
    else if (isRollback) await rollback(client)
    else if (isAudit) await audit(client)
    else await dryRun(client)
  } finally {
    await client.end()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
