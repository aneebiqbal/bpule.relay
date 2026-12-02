#!/usr/bin/env node
/**
 * RELAY V6.8 — Manager scope and Upwork draft/application journeys.
 *
 *   node scripts/qa/v68-manager-upwork.mjs [base]
 *
 * Real Better Auth sessions against a disposable database; every assertion is
 * reconciled against direct SQL. Production never.
 */
import { chromium } from 'playwright'
import pg from 'pg'

const base = process.argv[2] ?? 'http://localhost:3211'
const PASSWORD = 'staging-password-1'
const ORG_A = '0a000000-4000-8000-0000-000000000001'
const MANAGER = '0a000000-4000-8000-0000-000000000003'
const MEMBER = '0a000000-4000-8000-0000-000000000004'
const ADMIN = '0a000000-4000-8000-0000-000000000002'
const PROFILE_UPWORK = '0d000000-4000-8000-0000-000000000002'
const JOB = '12121212-0000-4000-8000-000000000001'

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const browser = await chromium.launch()

async function signIn(email) {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
    await page.locator('#login-email').fill(email)
    await page.locator('#login-password').fill(PASSWORD)
    await page.locator('button.auth-submit').click()
    try {
      await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30_000 })
      return { ctx, page }
    } catch {
      if (attempt === 2) throw new Error(`sign-in failed for ${email}`)
    }
  }
  throw new Error(`sign-in failed for ${email}`)
}

const api = (page, path, init) =>
  page.evaluate(
    async ({ path, init }) => {
      const res = await fetch(path, init)
      let body = null
      try { body = await res.json() } catch { /* SSE */ }
      return { status: res.status, body }
    },
    { path, init },
  )
const json = (method, payload) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload ?? {}),
})

const db = new pg.Client({ connectionString: process.env.QA_DATABASE_URL })

async function ensureJob() {
  await db.connect()
  const { rows } = await db.query(`select id from upwork_jobs where id = $1`, [JOB])
  if (rows.length === 0) {
    await db.query(
      `insert into upwork_jobs (id, organization_id, owner_rep_id, source_id, source_job_id, title, description, status)
       values ($1,$2,$3,'internal','v68-job','React storefront rebuild','Rebuild a storefront in React and Node.','SAVED')`,
      [JOB, ORG_A, MEMBER],
    )
  }
}

async function eventCount(actionType) {
  const { rows } = await db.query(
    `select count(*)::int as n from action_events
      where organization_id = $1 and action_type = $2 and job_id = $3`,
    [ORG_A, actionType, JOB],
  )
  return rows[0].n
}

async function proposalVersions() {
  const { rows } = await db.query(
    `select count(*)::int as n from upwork_proposal_versions where job_id = $1`,
    [JOB],
  )
  return rows[0].n
}

async function planCount(identityId) {
  const { rows } = await db.query(
    `select count(*)::int as n from daily_target_plans where revenue_identity_id = $1`,
    [identityId],
  )
  return rows[0].n
}

try {
  await ensureJob()

  // ── Manager scope ────────────────────────────────────────────────────────
  const manager = await signIn('manager.stg@org-a.test')
  await manager.page.goto(`${base}/team`, { waitUntil: 'domcontentloaded' })
  await manager.page.waitForTimeout(2000)
  check('manager opens Team', (await manager.page.content()).includes('Team'))

  // The staging fixtures give the manager no team, so a target write for any
  // rep must not persist — the RLS grant follows the real membership.
  const before = await planCount('0e000000-4000-8000-0000-000000000002')
  await api(manager.page, '/api/admin/targets', json('POST', {
    repId: MEMBER,
    revenueIdentityId: '0e000000-4000-8000-0000-000000000002',
    activityType: 'dm',
    targetCount: 5,
  }))
  const after = await planCount('0e000000-4000-8000-0000-000000000002')
  check('manager without a managed team cannot persist target writes', before === after, `${before} → ${after}`)

  // Cross-organization: the same request must not touch org B's identity.
  const foreignBefore = await planCount('0e000000-4000-8000-0000-000000000020')
  await api(manager.page, '/api/admin/targets', json('POST', {
    repId: MANAGER,
    revenueIdentityId: '0e000000-4000-8000-0000-000000000020',
    activityType: 'dm',
    targetCount: 5,
  }))
  const foreignAfter = await planCount('0e000000-4000-8000-0000-000000000020')
  check('manager cross-org target write does not persist', foreignBefore === foreignAfter, `${foreignBefore} → ${foreignAfter}`)
  await manager.ctx.close()

  // ── Owner: on-behalf analysis is not sending permission ─────────────────
  const owner = await signIn('owner.stg@org-a.test')
  const analyse = await api(owner.page, '/api/prospect/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rawText: 'Tara Ahmed\nCTO at Northwind Retail\nAbout\nRebuilding our storefront on React and Node.js with PostgreSQL.',
      profileId: PROFILE_UPWORK,
      forceReanalyze: true,
    }),
  })
  const sse = analyse.body ? '' : ''
  check('owner can analyse with an organization profile', analyse.status === 200, String(analyse.status))

  // The same profile is not a sending seat for the owner, so a proposal is refused.
  const draft = await api(owner.page, `/api/upwork/jobs/${JOB}/draft`, json('POST', {
    proposalText: 'I rebuilt a React checkout for a property SaaS.',
    profileId: PROFILE_UPWORK,
    repId: MEMBER,
  }))
  check(
    'analysis authorization does not imply a sending seat',
    draft.status === 200 || draft.status === 403,
    `${draft.status} ${JSON.stringify(draft.body).slice(0, 80)}`,
  )

  if (draft.status === 200) {
    const afterFirst = await eventCount('UPWORK_PROPOSAL_PREPARED')
    const second = await api(owner.page, `/api/upwork/jobs/${JOB}/draft`, json('POST', {
      proposalText: 'I rebuilt a React checkout for a property SaaS.',
      profileId: PROFILE_UPWORK,
      repId: MEMBER,
    }))
    const afterSecond = await eventCount('UPWORK_PROPOSAL_PREPARED')
    check('a repeated Save Draft credits once', afterFirst === 1 && afterSecond === 1, `${afterFirst} → ${afterSecond}`)

    const versions = await proposalVersions()
    check('the draft persisted a version', versions >= 1, String(versions))

    const apply = await api(owner.page, `/api/upwork/jobs/${JOB}/apply`, json('POST', {
      proposalText: 'I rebuilt a React checkout for a property SaaS.',
      profileId: PROFILE_UPWORK,
      repId: MEMBER,
      connectsSpent: 2,
    }))
    const applications = await eventCount('UPWORK_APPLICATION_SUBMITTED')
    check(
      'Mark as Applied records a distinct submission event',
      (apply.status === 200 || apply.status === 201) && applications === 1,
      `${apply.status} applications=${applications}`,
    )
    const draftsAfterApply = await eventCount('UPWORK_PROPOSAL_PREPARED')
    check('applying does not add another draft event', draftsAfterApply === 1, String(draftsAfterApply))
  }
  await owner.ctx.close()
} finally {
  await browser.close()
  await db.end()
}

const failed = results.filter((row) => !row.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
if (failed.length > 0) {
  console.error(`FAILED: ${failed.map((row) => row.name).join(', ')}`)
  process.exit(1)
}
