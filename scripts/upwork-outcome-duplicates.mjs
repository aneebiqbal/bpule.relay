#!/usr/bin/env node
/**
 * Upwork outcome duplicate reconciliation — READ ONLY.
 *
 * `upwork_os_outcomes` is a stage-history ledger, so several rows for one job
 * are legitimate (offer → negotiation → won/lost). This report separates:
 *   - stage progressions (legitimate history), and
 *   - same-stage repeats (accidental duplicates that the new event key prevents
 *     from being written again).
 *
 * Nothing is deleted, merged or updated. Apply requires separate owner
 * authorization.
 *
 * Usage:
 *   DATABASE_URL=… node scripts/upwork-outcome-duplicates.mjs \
 *     [--organization <uuid>] [--out <path>]
 */
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'

const args = process.argv.slice(2)
const readArg = (name) => {
  const index = args.indexOf(name)
  return index === -1 ? null : args[index + 1]
}
const organizationId = readArg('--organization')
const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL is required.')
  process.exit(2)
}
const outPath = path.resolve(readArg('--out') ?? 'artifacts/upwork-revenue-os/outcome-duplicates.json')

async function main() {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
  try {
    const scope = organizationId ? 'and o.organization_id = $1' : ''
    const params = organizationId ? [organizationId] : []
    const [multiJob, sameStage, totals] = await Promise.all([
      pool.query(
        `select o.organization_id, o.job_id, j.title, count(*) as rows,
                string_agg(o.stage, ' -> ' order by o.created_at) as stages
           from upwork_os_outcomes o
           left join upwork_jobs j on j.id = o.job_id
          where 1 = 1 ${scope}
          group by o.organization_id, o.job_id, j.title
         having count(*) > 1
          order by rows desc, o.job_id`,
        params,
      ),
      pool.query(
        `select o.organization_id, o.job_id, o.stage, count(*) as rows,
                array_agg(o.id::text order by o.created_at) as ids,
                array_agg(coalesce(o.outcome_event_key, '') order by o.created_at) as keys
           from upwork_os_outcomes o
          where 1 = 1 ${scope}
          group by o.organization_id, o.job_id, o.stage
         having count(*) > 1
          order by rows desc, o.job_id`,
        params,
      ),
      pool.query(
        `select count(*) as outcomes,
                count(distinct (organization_id, job_id)) as jobs,
                count(*) filter (where outcome_event_key is null) as unkeyed
           from upwork_os_outcomes o where 1 = 1 ${scope}`,
        params,
      ),
    ])

    const report = {
      mode: 'dry-run',
      generatedAt: new Date().toISOString(),
      organizationId: organizationId ?? null,
      summary: totals.rows[0],
      legitimateStageProgressions: multiJob.rows.filter((row) => {
        const stages = String(row.stages).split(' -> ')
        return new Set(stages).size === stages.length
      }),
      accidentalSameStageDuplicates: sameStage.rows,
      note: 'No row was modified. Same-stage repeats are historical evidence and require owner authorization before any merge.',
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`)
    console.log(`jobs with multiple outcome rows: ${multiJob.rowCount}`)
    console.log(`same-stage repeat groups: ${sameStage.rowCount}`)
    console.log(`wrote ${outPath}`)
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
