#!/usr/bin/env node
/**
 * Image route end-to-end QA against the disposable staging DB.
 *
 * Creates (idempotently) one isolated org + rep + Better Auth user, signs in
 * over HTTP, drives POST /api/content/intelligence/v2/daily-brief/image, and
 * prints status codes plus the content_image_generation_logs / counter rows.
 *
 *   node scripts/qa/image-e2e.mjs --base http://127.0.0.1:3300 [--reset]
 *
 * Refuses a non-local database. Never prints credentials.
 */
import pg from 'pg'
import { hashPassword } from 'better-auth/crypto'

const DB = process.env.SERVICE_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5439/relay_staging_local'
if (/aivencloud|relay_prod/i.test(DB)) {
  console.error(`refusing a non-local target: ${DB}`)
  process.exit(2)
}

const args = process.argv.slice(2)
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const base = (arg('--base') ?? 'http://127.0.0.1:3300').replace(/\/$/, '')
const reset = args.includes('--reset')

const ORG = 'e2e00000-0000-4000-8000-000000000001'
const REP = 'e2e00000-0000-4000-8000-000000000002'
const EMAIL = 'image-e2e@org-a.test'
const PASSWORD = 'staging-password-1'
const DAY = new Date().toISOString().slice(0, 10)

const db = new pg.Client({ connectionString: DB })
await db.connect()

async function ensureFixture() {
  const hash = await hashPassword(PASSWORD)
  await db.query(
    `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
     values ($1,'Image E2E Org','active','UTC',array[1,2,3,4,5],'[]','{}')
     on conflict (id) do nothing`,
    [ORG],
  )
  await db.query(
    `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
     values ($1,'Image E2E',$2,true,now(),now()) on conflict (id) do nothing`,
    [REP, EMAIL],
  )
  await db.query(
    `insert into neon_auth.account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
     values ($1,$2,'credential',$3,$4,now(),now())
     on conflict ("accountId","providerId") do update set password = excluded.password`,
    [REP, REP, REP, hash],
  )
  await db.query(
    `insert into reps (id, name, role, auth_user_id, organization_id, created_at, timezone)
     values ($1,'Image E2E','admin',$1,$2,now(),'UTC') on conflict (id) do nothing`,
    [REP, ORG],
  )
  await db.query(
    `insert into organization_roles (id, organization_id, person_id, role, granted_by, created_at, updated_at)
     values ($1,$2,$3,'OWNER',$3,now(),now()) on conflict do nothing`,
    ['e2e00000-0000-4000-8000-000000000003', ORG, REP],
  )
}

async function resetUsage() {
  await db.query(
    `delete from content_image_generation_logs where organization_id = $1`,
    [ORG],
  ).catch(() => {})
  await db.query(
    `delete from content_image_reservations where organization_id = $1 and day = $2`,
    [ORG, DAY],
  ).catch(() => {})
  await db.query(
    `delete from content_image_daily_counters where organization_id = $1 and day = $2`,
    [ORG, DAY],
  ).catch(() => {})
}

async function ledger() {
  const logs = await db.query(
    `select id, provider, model, status, cost_usd, estimated, prompt_hash, created_at
     from content_image_generation_logs
     where organization_id = $1
     order by created_at, id`,
    [ORG],
  )
  const counter = await db.query(
    `select reserved_count, day from content_image_daily_counters where organization_id = $1 and day = $2`,
    [ORG, DAY],
  )
  const reservations = await db.query(
    `select id, status, idempotency_key, prompt_hash from content_image_reservations
     where organization_id = $1 and day = $2 order by created_at`,
    [ORG, DAY],
  )
  return {
    counter: counter.rows[0] ?? null,
    logs: logs.rows,
    reservations: reservations.rows,
  }
}

async function signIn() {
  // The dev server sees its own origin as localhost:<port>; an Origin of
  // 127.0.0.1 is rejected by Better Auth's trusted-origin check.
  const origin = base.replace('127.0.0.1', 'localhost')
  const res = await fetch(`${base}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  const text = await res.text()
  const cookies = res.headers.getSetCookie?.() ?? []
  const pair = cookies
    .map((c) => c.split(';')[0])
    .filter((c) => /session_token/i.test(c))
  return { status: res.status, cookie: pair.join('; '), body: text.slice(0, 200) }
}

async function postImage({ prompt, idempotencyKey, cookie }) {
  const headers = { 'Content-Type': 'application/json', Cookie: cookie }
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
  const res = await fetch(`${base}/api/content/intelligence/v2/daily-brief/image`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ prompt, ...(idempotencyKey ? { idempotencyKey } : {}) }),
  })
  const text = await res.text()
  let body = null
  try { body = JSON.parse(text) } catch {}
  return {
    status: res.status,
    model: body?.model ?? null,
    hasUrl: Boolean(body?.url),
    urlPrefix: typeof body?.url === 'string' ? body.url.slice(0, 32) : null,
    error: body?.error ?? null,
    used: body?.used ?? null,
    limit: body?.limit ?? null,
  }
}

await ensureFixture()
if (reset) await resetUsage()

const auth = await signIn()
console.log(JSON.stringify({ step: 'sign-in', status: auth.status, cookiePresent: Boolean(auth.cookie) }))
if (auth.status !== 200 || !auth.cookie) {
  console.log(JSON.stringify({ step: 'ledger', ...(await ledger()) }))
  process.exit(1)
}

const scenario = arg('--scenario') ?? 'all'
const out = { base, scenario, steps: [] }

if (scenario === 'all' || scenario === 'success') {
  const prompt = 'A minimal flat illustration of a relay baton passing between two hands, warm cream background'
  const key = `e2e-${Date.now()}`
  const first = await postImage({ prompt, idempotencyKey: key, cookie: auth.cookie })
  out.steps.push({ name: 'first call (unique idempotency key)', ...first })
  out.afterFirst = await ledger()

  const dup = await postImage({ prompt, idempotencyKey: key, cookie: auth.cookie })
  out.steps.push({ name: 'duplicate idempotency key', ...dup })
  out.afterDuplicate = await ledger()
}

if (scenario === 'all' || scenario === 'failure') {
  const prompt = 'A forced provider failure probe: a plain white square'
  const key = `e2e-fail-${Date.now()}`
  const failed = await postImage({ prompt, idempotencyKey: key, cookie: auth.cookie })
  out.steps.push({ name: 'forced provider failure', ...failed })
  out.afterFailure = await ledger()
}

if (scenario === 'all' || scenario === 'quota') {
  const prompt = 'A quota probe: a plain blue square'
  const key = `e2e-quota-${Date.now()}`
  const q1 = await postImage({ prompt, idempotencyKey: key, cookie: auth.cookie })
  out.steps.push({ name: 'quota call 1', ...q1 })
  const q2 = await postImage({ prompt: `${prompt} variant`, idempotencyKey: `${key}-2`, cookie: auth.cookie })
  out.steps.push({ name: 'quota call 2', ...q2 })
  out.afterQuota = await ledger()
}

console.log(JSON.stringify(out, null, 2))
await db.end()
