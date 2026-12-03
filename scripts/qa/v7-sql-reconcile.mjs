#!/usr/bin/env node
/**
 * Reconcile artifacts/v7-seed/truth.json against PostgreSQL ledger rows.
 *
 *   node scripts/qa/v7-sql-reconcile.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { config } from 'dotenv'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
config({ path: path.join(root, '.env.test') })
config({ path: path.join(root, '.env.local'), override: true })

const truthPath = path.join(root, 'artifacts/v7-seed/truth.json')
if (!fs.existsSync(truthPath)) {
  console.error(`Missing ${truthPath} — run scripts/qa/v7-dashboard-seed.mjs first.`)
  process.exit(1)
}

const truth = JSON.parse(fs.readFileSync(truthPath, 'utf8'))
const url = process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL
const db = new pg.Client({ connectionString: url })

function addDays(ymd, delta) {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + delta)
  return dt.toISOString().slice(0, 10)
}

function assertEq(label, actual, expected) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${expected}, got ${actual}`)
  }
  console.log(`ok  ${label}: ${actual}`)
}

await db.connect()
try {
  const today = truth.businessToday
  const windows = [
    ['today', today, today, truth.expected.today],
    ['last_3', addDays(today, -2), today, truth.expected.last_3],
    ['last_7', addDays(today, -6), today, truth.expected.last_7],
    ['window_30', truth.window.from, today, truth.expected.window_30],
  ]

  for (const [name, from, to, expected] of windows) {
    const { rows } = await db.query(
      `select coalesce(sum(completed_count), 0)::int as completed,
              coalesce(sum(target_count), 0)::int as assigned_rows,
              count(*)::int as row_count
       from daily_accountability
       where organization_id = $1
         and target_date between $2::date and $3::date
         and revenue_identity_id = $4
         and activity_type = $5`,
      [truth.orgId, from, to, truth.seedIdentity, truth.seedActivity],
    )
    const row = rows[0]
    assertEq(`${name}.completed`, row.completed, expected.completed)
    assertEq(`${name}.assigned_rows`, row.assigned_rows, expected.assigned)
  }

  const seats = await db.query(
    `select count(*)::int as n from profile_coverage where profile_id = $1 and active`,
    [truth.seedProfileId],
  )
  assertEq('seats', seats.rows[0].n, truth.counts.assignedReps)

  const plan = await db.query(
    `select target_count::int as n, effective_from::text as from
     from daily_target_plans where id = $1`,
    [truth.seedPlanId],
  )
  assertEq('plan.target', plan.rows[0].n, 20)
  if (!String(plan.rows[0].from).startsWith(truth.window.from)) {
    throw new Error(`plan.effective_from expected ${truth.window.from}, got ${plan.rows[0].from}`)
  }
  console.log(`ok  plan.effective_from: ${plan.rows[0].from}`)

  console.log('── SQL reconciliation passed ──')
} finally {
  await db.end()
}
