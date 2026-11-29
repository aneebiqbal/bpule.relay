#!/usr/bin/env node
/**
 * Disposable perf fixtures: one isolated org, 5 authenticated reps, 4 personas
 * (one per researched profession) and 10 drafts for the autosave benchmark.
 *
 *   node scripts/qa/perf-fixtures.mjs [--cleanup]
 *
 * Runs as the service/owner role against the disposable local database only.
 * Idempotent: recreates exactly this fixture set on every run.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { config } from 'dotenv'
import { hashPassword } from 'better-auth/crypto'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dirname, '../..')
config({ path: path.join(root, '.env.test') })

const URL = process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL
if (!URL || /aivencloud|relay_prod/i.test(URL)) {
  console.error(`refusing a non-local fixture target: ${URL}`)
  process.exit(2)
}
const PASSWORD = 'scout-dev-password'
const ORG = 'e0e0e0e0-0000-4000-8000-0000000000aa'
const id = (n) => `e0e0e0e0-0000-4000-8000-${String(n).padStart(12, '0')}`

const PERSONAS = [
  { n: 0x101, name: 'Perf HR', role: 'HR / People' },
  { n: 0x102, name: 'Perf Recruiter', role: 'Technical Recruiter' },
  { n: 0x103, name: 'Perf Marketer', role: 'Marketing Lead' },
  { n: 0x104, name: 'Perf Engineer', role: 'Senior Software Engineer' },
]

const db = new pg.Client({ connectionString: URL })
await db.connect()

async function cleanup() {
  await db.query('delete from content_drafts where organization_id = $1', [ORG])
  await db.query('delete from content_personas where organization_id = $1', [ORG])
  await db.query('delete from voice_profiles where organization_id = $1', [ORG])
  await db.query('delete from organization_roles where organization_id = $1', [ORG])
  await db.query('delete from reps where organization_id = $1', [ORG])
  await db.query('delete from neon_auth.account where "userId" in (select id from neon_auth.user where id::text like \'e0e0e0e0%\')')
  await db.query('delete from neon_auth.session where "userId" in (select id from neon_auth.user where id::text like \'e0e0e0e0%\')')
  await db.query('delete from neon_auth.user where id::text like \'e0e0e0e0%\'')
  await db.query('delete from organizations where id = $1', [ORG])
}

if (process.argv.includes('--cleanup')) {
  await cleanup()
  console.log(JSON.stringify({ cleaned: true, org: ORG }))
  await db.end()
  process.exit(0)
}

const hash = await hashPassword(PASSWORD)

// Organization + 5 admin reps (all can reach every persona/draft in the org).
await db.query(
  `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
   values ($1,'Perf Org','active','UTC',array[1,2,3,4,5],'[]','{}')
   on conflict (id) do update set name = excluded.name`,
  [ORG],
)

for (let i = 1; i <= 5; i += 1) {
  const uid = id(i)
  await db.query(
    `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
     values ($1,$2,$3,true,now(),now()) on conflict (id) do update set email = excluded.email`,
    [uid, `Perf User ${i}`, `perf-u${i}@example.com`],
  )
  await db.query(
    `insert into neon_auth.account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
     values ($1::uuid,$1,'credential',$1::uuid,$2,now(),now())
     on conflict ("accountId","providerId") do update set password = excluded.password`,
    [uid, hash],
  )
  await db.query(
    `insert into reps (id, name, role, auth_user_id, organization_id, created_at, timezone)
     values ($1,$2,'admin',$1,$3,now(),'UTC') on conflict (id) do update set auth_user_id = $1`,
    [uid, `Perf User ${i}`, ORG],
  )
  await db.query(
    `insert into organization_roles (id, organization_id, person_id, role, granted_by, created_at, updated_at)
     values ($1,$2,$3,'ADMIN',$3,now(),now()) on conflict do nothing`,
    [id(0x300 + i), ORG, uid],
  )
  await db.query(
    `insert into voice_profiles (id, rep_id, organization_id, style_card, sample_source, calibrated_at, profile_id)
     values ($1,$2,$3,'{}','quiz',now(),null) on conflict (rep_id) do nothing`,
    [id(0x400 + i), uid, ORG],
  )
}

const owner = id(1)
const personaIds = {}
for (const p of PERSONAS) {
  await db.query(
    `insert into content_personas (id, rep_id, display_name, platforms, humor_style, values_and_opinions,
                                    admired_examples, organization_id, persona_role, onboarding_completed)
     values ($1,$2,$3,array['linkedin'],'',array['Specific over generic'],array[]::text[],$4,$5,true)
     on conflict (id) do update set persona_role = excluded.persona_role`,
    [id(p.n), owner, p.name, ORG, p.role],
  )
  personaIds[p.role] = id(p.n)
}

const draftIds = []
for (let i = 1; i <= 10; i += 1) {
  const personaId = id(0x100 + ((i - 1) % 4) + 1)
  const res = await db.query(
    `insert into content_drafts (id, persona_id, source_material, platform, caption, status, organization_id, source_kind)
     values ($1,$2,'Perf benchmark source material','linkedin','','draft',$3,'answer')
     on conflict (id) do update set caption = '' returning id`,
    [id(0x200 + i), personaId, ORG],
  )
  draftIds.push(res.rows[0].id)
}

const summary = {
  org: ORG,
  users: [1, 2, 3, 4, 5].map((i) => ({ email: `perf-u${i}@example.com`, repId: id(i), password: PASSWORD })),
  personas: PERSONAS.map((p) => ({ role: p.role, personaId: id(p.n) })),
  drafts: draftIds,
}
console.log(JSON.stringify(summary, null, 1))
await db.end()
