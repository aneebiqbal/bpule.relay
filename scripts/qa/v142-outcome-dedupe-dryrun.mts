/**
 * READ-ONLY: audit historical duplicate outcome events.
 *
 * Prints the evidence-only dedupe plan — which rows are duplicates of the same
 * canonical (lead, stage, UTC day) event and which row a future approved
 * migration would keep. It never updates or deletes a row.
 *
 *   npx tsx scripts/qa/v142-outcome-dedupe-dryrun.mts [snapshot.json]
 *   RELAY_DDL_DATABASE_URL=postgres://... npx tsx scripts/qa/v142-outcome-dedupe-dryrun.mts --db
 *
 * Snapshot shape: an array of
 *   { id, organization_id?, lead_id, stage, occurred_at, event_key? }
 */
import fs from 'node:fs'
import {
  buildOutcomeDedupePlan,
  formatOutcomeDedupePlan,
  type OutcomeHistoryRow,
} from '@/lib/sales/outcome-dedupe'

/** Accept both the module's camelCase and the database/snapshot snake_case. */
function normalize(row: Record<string, unknown>): OutcomeHistoryRow {
  return {
    id: String(row.id),
    organizationId: (row.organization_id ?? row.organizationId ?? null) as string | null,
    leadId: (row.lead_id ?? row.leadId ?? null) as string | null,
    stage: (row.stage ?? null) as string | null,
    occurredAt: (row.occurred_at ?? row.occurredAt ?? null) as string | null,
    eventKey: (row.event_key ?? row.eventKey ?? null) as string | null,
  }
}

async function loadRows(arg?: string): Promise<OutcomeHistoryRow[]> {
  if (arg === '--db') {
    const url = process.env.RELAY_DDL_DATABASE_URL
    if (!url) throw new Error('RELAY_DDL_DATABASE_URL is required for --db')
    process.env.DATABASE_URL = url
    process.env.SERVICE_DATABASE_URL = url
    process.env.RELAY_DB_PROVIDER = 'postgres'
    process.env.DATABASE_SSL = 'false'
    const { serviceDbClient, closeDbPool } = await import('@/lib/db/client')
    const db = serviceDbClient()
    try {
      const { data, error } = await db
        .from('outcomes')
        .select('id, organization_id, lead_id, stage, occurred_at, event_key')
        .limit(50_000)
      if (error) throw new Error(String((error as { message?: string }).message ?? error))
      return ((data ?? []) as Array<Record<string, unknown>>).map(normalize)
    } finally {
      await closeDbPool()
    }
  }

  const file = arg ?? '/tmp/v142/outcomes.json'
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<Record<string, unknown>>
  return parsed.map(normalize)
}

async function main() {
  const rows = await loadRows(process.argv[2])
  const plan = buildOutcomeDedupePlan(rows)
  console.log(formatOutcomeDedupePlan(plan))
  console.log(JSON.stringify({
    scannedRows: rows.length,
    duplicateRows: plan.duplicateRows,
    keepRows: plan.keepRows,
    mutatesHistory: plan.mutatesHistory,
    groups: plan.groups.map((group) => ({
      key: group.key,
      keepId: group.keepId,
      duplicateIds: group.duplicateIds,
      rows: group.rows,
    })),
  }, null, 2))
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
