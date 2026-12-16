#!/usr/bin/env node
/**
 * Historical Upwork lifecycle recovery — dry-run by default.
 *
 * Before 2026-12-16 the upwork_applications table had no UPDATE RLS policy, so
 * the canonical PATCH route's first_reply_at / interview_at / won_at / lost_at
 * writes matched zero rows and silently succeeded. This script recovers only
 * timestamps that actual evidence supports:
 *
 *   first_reply_at ← earliest inbound client message after submission, else the
 *                    UPWORK_CLIENT_REPLIED action event
 *   interview_at   ← UPWORK_INTERVIEW action event
 *   won_at         ← UPWORK_WON action event, else a confirmed won outcome
 *   lost_at        ← UPWORK_LOST action event, else a confirmed lost outcome
 *
 * It never invents a timestamp, never infers a contract from an interview, and
 * never mutates unless --apply is passed. Every applied row records its
 * before-image in upwork_os_lifecycle_recovery so --rollback is exact.
 *
 *   node scripts/upwork-recover-lifecycle.mjs                 # dry-run report
 *   node scripts/upwork-recover-lifecycle.mjs --apply         # owner-approved
 *   node scripts/upwork-recover-lifecycle.mjs --rollback      # restore
 *   node scripts/upwork-recover-lifecycle.mjs --org <uuid>    # one tenant
 *
 * Requires an owner DDL connection: RELAY_DDL_DATABASE_URL.
 */
import pg from 'pg'

const args = process.argv.slice(2)
const has = (flag) => args.includes(flag)
const value = (flag) => {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : null
}

const APPLY = has('--apply')
const ROLLBACK = has('--rollback')
const ORG = value('--org')
const OUT = value('--out')
const DB = process.env.RELAY_DDL_DATABASE_URL ?? process.env.DATABASE_URL
if (!DB) {
  console.error('RELAY_DDL_DATABASE_URL is required.')
  process.exit(2)
}

const client = new pg.Client({ connectionString: DB, ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false } })
await client.connect()

const FIELDS = ['first_reply_at', 'interview_at', 'won_at', 'lost_at']

async function recoverableApplications() {
  const clauses = FIELDS.map((field) => `${field} is null`).join(' or ')
  const params = []
  let orgFilter = ''
  if (ORG) {
    params.push(ORG)
    orgFilter = `and a.organization_id = $${params.length}`
  }
  const result = await client.query(
    `select a.id, a.organization_id, a.job_id, a.submitted_at,
            a.first_reply_at, a.interview_at, a.won_at, a.lost_at,
            j.status as job_status
       from upwork_applications a
       join upwork_jobs j on j.id = a.job_id
      where (${clauses}) ${orgFilter}
      order by a.submitted_at asc
      limit 2000`,
    params,
  )
  return result.rows
}

async function evidenceFor(jobId) {
  // A single pg Client runs one query at a time; run these sequentially.
  const messages = await client.query(
    `select id, sent_at from upwork_messages
      where job_id = $1 and direction = 'inbound' and sent_at is not null
      order by sent_at asc limit 1`,
    [jobId],
  )
  const events = await client.query(
    `select id, action_type, occurred_at, created_at from action_events
      where job_id = $1
        and action_type in ('UPWORK_CLIENT_REPLIED','UPWORK_INTERVIEW','UPWORK_WON','UPWORK_LOST')
      order by coalesce(occurred_at, created_at) asc`,
    [jobId],
  )
  const outcome = await client.query(
    `select stage, confirmed_at from upwork_os_outcomes
      where job_id = $1 and confirmed_at is not null
      order by created_at desc limit 1`,
    [jobId],
  )
  const event = (type) => events.rows.find((row) => row.action_type === type) ?? null
  const at = (row) => row.occurred_at ?? row.created_at ?? null
  const inbound = messages.rows[0] ?? null
  const wonOutcome = outcome.rows.find((row) => row.stage === 'won') ?? null
  const lostOutcome = outcome.rows.find((row) => row.stage === 'lost') ?? null

  const proposals = {}
  if (inbound?.sent_at) {
    proposals.first_reply_at = { value: inbound.sent_at, source: 'upwork_messages', id: inbound.id, rule: 'earliest inbound client message' }
  } else {
    const reply = event('UPWORK_CLIENT_REPLIED')
    if (reply) proposals.first_reply_at = { value: at(reply), source: 'action_events', id: reply.id, rule: 'UPWORK_CLIENT_REPLIED event' }
  }
  const interview = event('UPWORK_INTERVIEW')
  if (interview) proposals.interview_at = { value: at(interview), source: 'action_events', id: interview.id, rule: 'UPWORK_INTERVIEW event' }
  const won = event('UPWORK_WON')
  if (won) proposals.won_at = { value: at(won), source: 'action_events', id: won.id, rule: 'UPWORK_WON event' }
  else if (wonOutcome) proposals.won_at = { value: wonOutcome.confirmed_at, source: 'upwork_os_outcomes', id: null, rule: 'confirmed won outcome' }
  const lost = event('UPWORK_LOST')
  if (lost) proposals.lost_at = { value: at(lost), source: 'action_events', id: lost.id, rule: 'UPWORK_LOST event' }
  else if (lostOutcome) proposals.lost_at = { value: lostOutcome.confirmed_at, source: 'upwork_os_outcomes', id: null, rule: 'confirmed lost outcome' }
  return proposals
}

function reportRow(app, field, proposal) {
  return {
    applicationId: app.id,
    organizationId: app.organization_id,
    jobId: app.job_id,
    jobStatus: app.job_status,
    field,
    before: app[field],
    after: proposal?.value ?? null,
    provenance: proposal ? { source: proposal.source, sourceId: proposal.id, rule: proposal.rule } : null,
  }
}

if (ROLLBACK) {
  const result = await client.query(
    `select id, application_id, field, before_value from upwork_os_lifecycle_recovery
      where rolled_back_at is null ${ORG ? 'and organization_id = $1' : ''}
      order by applied_at asc`,
    ORG ? [ORG] : [],
  )
  let restored = 0
  for (const row of result.rows) {
    await client.query(
      `update upwork_applications set ${row.field} = $1 where id = $2`,
      [row.before_value, row.application_id],
    )
    await client.query(
      `update upwork_os_lifecycle_recovery set rolled_back_at = now() where id = $1`,
      [row.id],
    )
    restored += 1
  }
  console.log(JSON.stringify({ mode: 'rollback', restored }, null, 2))
  await client.end()
  process.exit(0)
}

const apps = await recoverableApplications()
const rows = []
for (const app of apps) {
  const proposals = await evidenceFor(app.job_id)
  for (const field of FIELDS) {
    if (app[field] != null) continue
    const proposal = proposals[field]
    if (proposal?.value) rows.push(reportRow(app, field, proposal))
  }
}

const bySource = rows.reduce((acc, row) => {
  const key = row.provenance?.source ?? 'none'
  acc[key] = (acc[key] ?? 0) + 1
  return acc
}, {})

const summary = {
  mode: APPLY ? 'apply' : 'dry-run',
  applicationsScanned: apps.length,
  recoverable: rows.length,
  bySource,
  rows,
}

if (OUT) {
  const fs = await import('node:fs')
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2))
  console.log(`wrote ${OUT}`)
} else {
  console.log(JSON.stringify(summary, null, 2))
}

if (APPLY && rows.length > 0) {
  let applied = 0
  for (const row of rows) {
    const existing = await client.query(
      `select id from upwork_os_lifecycle_recovery where application_id = $1 and field = $2`,
      [row.applicationId, row.field],
    )
    if (existing.rows.length === 0) {
      await client.query(
        `insert into upwork_os_lifecycle_recovery
           (organization_id, application_id, field, before_value, after_value, provenance, source_message_id, source_event_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          row.organizationId,
          row.applicationId,
          row.field,
          row.before,
          row.after,
          JSON.stringify(row.provenance),
          row.provenance?.source === 'upwork_messages' ? row.provenance.sourceId : null,
          row.provenance?.source === 'action_events' ? row.provenance.sourceId : null,
        ],
      )
    }
    await client.query(
      `update upwork_applications set ${row.field} = $1, updated_at = now() where id = $2`,
      [row.after, row.applicationId],
    )
    applied += 1
  }
  console.log(JSON.stringify({ mode: 'apply', applied }, null, 2))
}

await client.end()
