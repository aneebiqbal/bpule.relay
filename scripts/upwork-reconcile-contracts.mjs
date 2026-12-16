#!/usr/bin/env node
/**
 * Upwork revenue reconciliation — dry run by default.
 *
 * Reads confirmed Upwork outcomes and the canonical `client_contracts` rows that
 * carry an `upwork_job_id`, plans the attributable/idempotent contract rows and
 * writes a JSON report. Nothing is written unless `--apply --approve
 * "I APPROVE RECONCILE"` is passed, and even then the writer only creates or
 * raises attributed contracts — it never deletes and never lowers money.
 *
 * Usage:
 *   DATABASE_URL=... node scripts/upwork-reconcile-contracts.mjs \
 *     [--organization <uuid>] [--out <path>] [--apply --approve "I APPROVE RECONCILE"]
 */
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { planUpworkContractReconciliation } from '../src/lib/revenue/upwork-attribution.ts'
const args = process.argv.slice(2)
const readArg = (name) => {
  const index = args.indexOf(name)
  return index === -1 ? null : args[index + 1]
}
const hasFlag = (name) => args.includes(name)

const organizationId = readArg('--organization')
if (!organizationId) {
  console.error('--organization <uuid> is required so the reconciliation stays tenant-scoped.')
  process.exit(2)
}
const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL is required.')
  process.exit(2)
}

const apply = hasFlag('--apply')
const approval = readArg('--approve')
if (apply && approval !== 'I APPROVE RECONCILE') {
  console.error('--apply requires --approve "I APPROVE RECONCILE". Historical financial changes are owner-approved.')
  process.exit(2)
}

const outPath = path.resolve(readArg('--out') ?? 'artifacts/upwork-revenue-os/financial-reconciliation.json')

async function main() {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 3 })
  try {
    const [outcomes, submissions, contracts] = await Promise.all([
      pool.query('select * from upwork_os_outcomes where organization_id = $1 and stage = \'won\' order by created_at', [organizationId]),
      pool.query('select * from upwork_os_submission_profiles where organization_id = $1', [organizationId]),
      pool.query('select * from client_contracts where organization_id = $1 and upwork_job_id is not null', [organizationId]),
    ])
    const jobIds = [...new Set(outcomes.rows.map((row) => row.job_id).filter(Boolean))]
    const jobs = jobIds.length === 0
      ? { rows: [] }
      : await pool.query('select id, title, owner_rep_id from upwork_jobs where id = any($1::uuid[])', [jobIds])

    const plan = planUpworkContractReconciliation(organizationId, {
      outcomes: outcomes.rows,
      jobs: jobs.rows,
      submissions: submissions.rows,
      contracts: contracts.rows,
    })

    let applied = null
    if (apply) {
      let inserted = 0
      let updated = 0
      for (const proposal of plan.proposals) {
        if (proposal.action !== 'insert' && proposal.action !== 'update') continue
        if (!proposal.after) continue
        const columns = Object.keys(proposal.after).filter((key) => !['id', 'created_at'].includes(key))
        const clean = (value) => {
          if (value === undefined || value === null) return null
          if (value instanceof Date) return value.toISOString()
          if (typeof value === 'object') return JSON.stringify(value)
          return value
        }
        const values = columns.map((key) => clean(proposal.after[key]))
        const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ')
        const updates = columns
          .filter((key) => !['organization_id', 'upwork_job_id'].includes(key))
          .map((key, index) => `${key} = $${columns.length + index + 1}`)
        const sql = `insert into client_contracts (${columns.join(', ')})
          values (${placeholders})
          on conflict (organization_id, upwork_job_id) where upwork_job_id is not null
          do update set ${updates.join(', ')}`
        const params = [...values, ...updates.map((clause) => clean(proposal.after[clause.split(' = ')[0]]))]
        await pool.query(sql, params)
        if (proposal.action === 'insert') inserted += 1
        else updated += 1
      }
      applied = { inserted, updated }
    }

    const report = {
      mode: apply ? 'apply' : 'dry-run',
      generatedAt: new Date().toISOString(),
      organizationId,
      summary: plan.summary,
      applied,
      proposals: plan.proposals.map((proposal) => ({
        jobId: proposal.jobId,
        outcomeId: proposal.outcomeId,
        action: proposal.action,
        confidence: proposal.confidence,
        reasons: proposal.reasons,
        before: proposal.before
          ? {
              id: proposal.before.id,
              budget_earned: proposal.before.budget_earned ?? null,
              invoiced_amount: proposal.before.invoiced_amount ?? null,
              collected_amount: proposal.before.collected_amount ?? null,
              acquisition_source: proposal.before.acquisition_source ?? null,
            }
          : null,
        after: proposal.after
          ? {
              upwork_job_id: proposal.after.upwork_job_id,
              upwork_outcome_id: proposal.after.upwork_outcome_id,
              acquisition_source: proposal.after.acquisition_source,
              budget_earned: proposal.after.budget_earned ?? null,
              budget_currency: proposal.after.budget_currency,
              invoiced_amount: proposal.after.invoiced_amount ?? null,
              collected_amount: proposal.after.collected_amount ?? null,
              project_title: proposal.after.project_title,
              profile_id: proposal.after.profile_id ?? null,
              owner_rep_id: proposal.after.owner_rep_id ?? null,
            }
          : null,
      })),
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`)
    console.log(`${report.mode}: ${plan.summary.inserts} insert(s), ${plan.summary.updates} update(s), ${plan.summary.skipped} skipped`)
    console.log(`wrote ${outPath}`)
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
