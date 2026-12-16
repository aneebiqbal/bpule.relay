#!/usr/bin/env node
/**
 * Certify the upwork_applications UPDATE RLS policy.
 *
 * Runs against a disposable database as the runtime `relay_app` role with the
 * same `app.current_user_id` GUC the adapter sets. Verifies:
 *   - an UPDATE policy exists,
 *   - an authorized same-org rep can update and the value persists,
 *   - a cross-tenant rep updates zero rows,
 *   - an unknown auth user updates zero rows.
 *
 * A throwaway application row is created and deleted by the owner connection;
 * no real application is modified.
 *
 *   RELAY_DDL_DATABASE_URL=... RELAY_APP_DATABASE_URL=... \
 *     node scripts/upwork-certify-lifecycle-rls.mjs
 */
import pg from 'pg'

const OWNER = process.env.RELAY_DDL_DATABASE_URL ?? process.env.DATABASE_URL
const APP = process.env.RELAY_APP_DATABASE_URL
if (!OWNER || !APP) {
  console.error('RELAY_DDL_DATABASE_URL and RELAY_APP_DATABASE_URL are required.')
  process.exit(2)
}
const ssl = process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false }

const owner = new pg.Client({ connectionString: OWNER, ssl })
const appRole = new pg.Client({ connectionString: APP, ssl })
await owner.connect()
await appRole.connect()

const ORG_A = process.env.UPWORK_ORG_A ?? '11111111-1111-1111-1111-111111111111'
const ORG_B = process.env.UPWORK_ORG_B ?? '99999999-9999-9999-9999-999999999999'
const UNKNOWN = '00000000-0000-4000-8000-0000000000ff'

const repA = (await owner.query(`select auth_user_id from reps where organization_id = $1 and auth_user_id is not null limit 1`, [ORG_A])).rows[0]?.auth_user_id
const repB = (await owner.query(`select auth_user_id from reps where organization_id = $1 and auth_user_id is not null limit 1`, [ORG_B])).rows[0]?.auth_user_id
if (!repA || !repB) {
  console.error('Need one rep in each of UPWORK_ORG_A and UPWORK_ORG_B.')
  await owner.end(); await appRole.end()
  process.exit(2)
}

const policy = await owner.query(
  `select policyname, cmd, qual, with_check from pg_policies
    where schemaname = 'public' and tablename = 'upwork_applications' and cmd = 'UPDATE'`,
)
const policyOk = policy.rows.length > 0

// Throwaway row for the authorized-write persistence check.
const jobA = (await owner.query(`select id from upwork_jobs where organization_id = $1 limit 1`, [ORG_A])).rows[0]?.id
if (!jobA) {
  console.error('Need at least one job in UPWORK_ORG_A.')
  await owner.end(); await appRole.end()
  process.exit(2)
}
const throwawayId = 'aaaaaaaa-0000-4000-8000-000000000001'
await owner.query(`delete from upwork_applications where id = $1`, [throwawayId])
await owner.query(
  `insert into upwork_applications (id, job_id, organization_id, submitted_at, status)
   values ($1, $2, $3, now(), 'submitted')`,
  [throwawayId, jobA, ORG_A],
)

async function asUser(authUserId, fn) {
  await appRole.query('begin')
  await appRole.query(`select set_config('app.current_user_id', $1, true)`, [authUserId])
  try {
    return await fn()
  } finally {
    await appRole.query('rollback')
  }
}

const sentinel = '2026-12-16 00:00:00+00'
const authorized = await asUser(repA, async () => {
  const result = await appRole.query(
    `update upwork_applications set first_reply_at = $1 where id = $2`,
    [sentinel, throwawayId],
  )
  const read = await appRole.query(`select first_reply_at from upwork_applications where id = $1`, [throwawayId])
  return { rowCount: result.rowCount, persisted: read.rows[0]?.first_reply_at?.toISOString() ?? null }
})

const crossTenant = await asUser(repB, async () => {
  const result = await appRole.query(
    `update upwork_applications set interview_at = $1 where id = $2`,
    [sentinel, throwawayId],
  )
  const read = await appRole.query(`select interview_at from upwork_applications where id = $1`, [throwawayId])
  return { rowCount: result.rowCount, persisted: read.rows[0]?.interview_at?.toISOString() ?? null }
})

const unknown = await asUser(UNKNOWN, async () => {
  const result = await appRole.query(
    `update upwork_applications set interview_at = $1 where id = $2`,
    [sentinel, throwawayId],
  )
  return { rowCount: result.rowCount }
})

await owner.query(`delete from upwork_applications where id = $1`, [throwawayId])

const checks = {
  updatePolicyExists: policyOk,
  authorizedSameOrgRepUpdates: authorized.rowCount === 1 && authorized.persisted === new Date(sentinel).toISOString(),
  crossTenantRepUpdatesZero: crossTenant.rowCount === 0 && crossTenant.persisted === null,
  unknownRepUpdatesZero: unknown.rowCount === 0,
}
console.log(JSON.stringify({ policy: policy.rows, authorized, crossTenant, unknown, checks }, null, 2))
await owner.end()
await appRole.end()
if (!Object.values(checks).every(Boolean)) process.exit(1)
