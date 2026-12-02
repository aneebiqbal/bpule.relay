/**
 * Analyzer eligibility fixtures — two organisation profiles (Aneeb, Fiza) that
 * an OWNER/ADMIN may analyse with but no rep holds a seat on, plus an empty
 * profile with no skills or proof.
 *
 *   RELAY_STAGING_DATABASE_URL='postgres://mac@127.0.0.1:5433/relay_browser_qa' \
 *     node scripts/qa/analyzer-fixtures.mjs
 *
 * Local disposable databases only. Refuses any non-local target.
 */
import pg from 'pg'

const URL = process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_browser_qa'
if (/aivencloud|relay_prod/i.test(URL)) {
  console.error(`refusing a non-local fixture target: ${URL}`)
  process.exit(2)
}

const ORG_A = '0a000000-4000-8000-0000-000000000001'
const ADMIN = '0a000000-4000-8000-0000-000000000002'

const id = (n) => `10000000-4000-8000-0000-${String(n).padStart(12, '0')}`
const ANEEB = id(1)
const FIZA = id(2)
const EMPTY = id(3)
const ID_ANEEB = id(11)
const ID_FIZA = id(12)
const ID_EMPTY = id(13)

const db = new pg.Client({ connectionString: URL })
await db.connect()

async function profile(pid, label, repId, skills) {
  await db.query(
    `insert into profiles (id, rep_id, platform, label, organization_id, display_name, primary_skills, readiness)
     values ($1,$2,'linkedin',$3,$4,$3,$5,'ready')
     on conflict (id) do update set label = excluded.label, primary_skills = excluded.primary_skills,
                                   display_name = excluded.display_name, archived_at = null`,
    [pid, repId, label, ORG_A, JSON.stringify(skills)],
  )
}

async function identity(iid, pid, name) {
  await db.query(
    `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status, created_at, updated_at)
     values ($1,$2,$3,$4,'linkedin',$5,'active',now(),now())
     on conflict (id) do update set profile_id = excluded.profile_id, status = 'active'`,
    [iid, ORG_A, `analyzer-${name.toLowerCase()}`, name, pid],
  )
}

// Deliberately NO identity_assignments / profile_coverage rows: an admin may
// analyse with them (organisation scope) and a plain rep may not.
await profile(ANEEB, 'Aneeb', ADMIN, ['React', 'Node.js', 'PostgreSQL'])
await profile(FIZA, 'Fiza', ADMIN, ['Python', 'Django', 'AWS'])
await profile(EMPTY, 'Empty Profile', ADMIN, [])
await identity(ID_ANEEB, ANEEB, 'Aneeb')
await identity(ID_FIZA, FIZA, 'Fiza')
await identity(ID_EMPTY, EMPTY, 'Empty Profile')

// Distinct, verifiable proof so the two senders score differently for a
// React/Node paste.
await db.query(
  `insert into proof_cards (id, organization_id, profile_id, capability, strength, safe_claim, source_type, tags, verified)
   values ($1,$2,$3,'React/Node delivery','strong','Built a React and Node tenant portal for a property SaaS','client_work',array['react','node','postgresql'],true)
   on conflict (id) do nothing`,
  [id(21), ORG_A, ANEEB],
)

const summary = await db.query(
  `select p.id, p.label, p.primary_skills, ri.id as identity_id
     from profiles p left join revenue_identities ri on ri.profile_id = p.id
    where p.id = any($1) order by p.label`,
  [[ANEEB, FIZA, EMPTY]],
)
console.log(JSON.stringify({ profiles: summary.rows }, null, 1))
await db.end()
