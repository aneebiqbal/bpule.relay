/** Local proof: the planner persists EXECUTE_RECOVERY and the outbox drains it. */
import { config } from 'dotenv'

config({ path: '.env.test' })

async function main() {
  const { serviceDbClient, closeDbPool } = await import('@/lib/db/client')
  const { runOperationalScheduler } = await import('@/lib/scheduler/run')
  const client = serviceDbClient()
  const summary = await runOperationalScheduler({ client, limit: 50, now: new Date() })
  const { data: rows } = await client
    .from('operational_jobs')
    .select('job_kind, state, attempt')
    .eq('job_kind', 'EXECUTE_RECOVERY')
  console.log(
    JSON.stringify(
      {
        planned: summary.planned,
        inserted: summary.inserted,
        failed: summary.failed,
        deadLettered: summary.deadLettered,
        executeRecoveryRows: rows?.length ?? 0,
        states: rows?.map((r) => `${r.state}/${r.attempt}`),
      },
      null,
      1,
    ),
  )
  await closeDbPool()
}

void main()
