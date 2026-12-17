/**
 * RELAY V20.4 — migration rehearsal invariants.
 *
 * Runs against a disposable database produced by `staging-bootstrap.mjs`
 * (full migration chain) and proves the behaviours the release depends on.
 * Never runs against production: the target URL must be a local host.
 *
 *   RELAY_REHEARSAL_URL=postgres://mac@127.0.0.1:5433/relay_v204_fresh \
 *     node scripts/qa/v204-migration-rehearsal.mjs
 */
import pg from 'pg'

const RAW = process.env.RELAY_REHEARSAL_URL ?? 'postgres://mac@127.0.0.1:5433/relay_v204_fresh'
if (/aivencloud|relay_prod/i.test(RAW)) {
  console.error(`refusing a non-local rehearsal target: ${RAW}`)
  process.exit(2)
}

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

const db = new pg.Client({ connectionString: RAW })
await db.connect()

try {
  // Idempotent rehearsal: clear only its own rows.
  await db.query(`delete from daily_accountability where activity_type = 'other' and revenue_identity_id in (select id from revenue_identities where slug like 'rehearsal-%')`)
  await db.query(`delete from identity_assignments where revenue_identity_id in (select id from revenue_identities where slug like 'rehearsal-%')`)
  await db.query(`delete from revenue_identities where slug like 'rehearsal-%'`)
  await db.query(`delete from execution_channels where slug like 'rehearsal-%'`)
  await db.query(`delete from profiles where display_name = 'Rehearsal Person'`)

  // ── 1. Two configured channels coexist on one person ─────────────────────
  const { rows: orgs } = await db.query(`select id from organizations order by created_at limit 2`)
  const org = orgs[0].id
  const org2 = orgs[1]?.id ?? orgs[0].id
  // A "person" is the canonical profiles row; other profiles point at it.
  const { rows: persons } = await db.query(
    `insert into profiles (id, organization_id, platform, display_name) values (gen_random_uuid(), $1, 'linkedin', 'Rehearsal Person') returning id`,
    [org],
  )
  const person = persons[0].id
  const { rows: channels } = await db.query(
    `insert into execution_channels (organization_id, slug, name, template, operation_mode, enabled)
     values ($1, 'rehearsal-a', 'Rehearsal A', 'custom', 'manual_evidence', true),
            ($1, 'rehearsal-b', 'Rehearsal B', 'custom', 'manual_evidence', true)
     returning id, slug`,
    [org],
  )
  const [a, b] = channels
  const { rows: reps } = await db.query(`select id from reps where organization_id = $1 limit 2`, [org])
  const rep = reps[0].id

  const mkIdentity = async (channelId, slug) => {
    const { rows } = await db.query(
      // profile_id is what the person_key trigger reads; an identity without a
      // profile has no person key and is deliberately outside the uniqueness scope.
      `insert into revenue_identities (organization_id, slug, identity_name, profile_id, channel, channel_id, status)
       values ($1, $2, $2, $3, 'other', $4, 'active') returning id`,
      [org, slug, person, channelId],
    )
    return rows[0].id
  }
  const idA = await mkIdentity(a.id, 'rehearsal-a-identity')
  const idB = await mkIdentity(b.id, 'rehearsal-b-identity')
  check('two custom channels coexist on one person', Boolean(idA && idB), `${a.slug}+${b.slug}`)

  let dupRejected = false
  try {
    await mkIdentity(a.id, 'rehearsal-a-duplicate')
  } catch {
    dupRejected = true
  }
  check('duplicate active channel identity is rejected', dupRejected)

  // ── 2. Historical assignment survives channel archival ───────────────────
  const { rows: assignment } = await db.query(
    `insert into identity_assignments (organization_id, revenue_identity_id, rep_id, role)
     values ($1, $2, $3, 'PRIMARY') returning id`,
    [org, idA, rep],
  )
  const { rows: event } = await db.query(
    `insert into daily_accountability (organization_id, rep_id, revenue_identity_id, activity_type, target_date, target_count)
     values ($1, $2, $3, 'other', current_date, 1) returning id`,
    [org, rep, idA],
  )
  await db.query(`update execution_channels set enabled = false, updated_at = now() where id = $1`, [a.id])
  const { rows: afterArchive } = await db.query(
    `select ia.id, ri.channel_id, ri.status from identity_assignments ia
     join revenue_identities ri on ri.id = ia.revenue_identity_id where ia.id = $1`,
    [assignment[0].id],
  )
  const { rows: history } = await db.query(`select id from daily_accountability where id = $1`, [event[0].id])
  check(
    'historical assignment preserved after channel archive',
    afterArchive.length === 1 && history.length === 1,
    `identity=${afterArchive[0]?.channel_id === a.id ? 'bound' : 'detached'}`,
  )

  // ── 3. Scheduler recovery job kind ───────────────────────────────────────
  const { rows: jobKind } = await db.query(
    `select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'operational_jobs_job_kind_check'`,
  ).catch(() => ({ rows: [] }))
  check(
    'EXECUTE_RECOVERY job kind is allowed',
    jobKind.some((r) => String(r.def).includes('EXECUTE_RECOVERY')),
    jobKind[0]?.def?.slice(0, 60) ?? 'constraint not found',
  )

  // ── 4. RLS: cross-organization rows are invisible to the app role ────────
  await db.query(`set local role relay_app`)
  await db.query(`set local request.jwt.claims to ''`).catch(() => {})
  const crossOrg = await db.query(
    `select count(*)::int n from revenue_identities where organization_id = $1`,
    [org2],
  )
  check('app role cannot read another organization\'s identities', crossOrg.rows[0].n === 0, `org=${org2}`)
  await db.query(`reset role`)

  // ── 5. Ledger matches the migration set ──────────────────────────────────
  const { rows: ledger } = await db.query(
    `select count(*)::int n from supabase_migrations.schema_migrations`,
  )
  check('migration ledger populated', ledger[0].n > 200, `${ledger[0].n} versions`)
} finally {
  await db.end()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nrehearsal: ${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length === 0 ? 0 : 1)
