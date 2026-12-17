/**
 * V20 acceptance scenario D — Direct Apply submission crediting.
 *
 * Proves the representative's Direct Apply completion workflow credits the
 * canonical ledger exactly once:
 *   1. preparing an application never increments submissions;
 *   2. confirming the submission increments the lane;
 *   3. a duplicate confirmation does not double-count;
 *   4. a later status change (reply) does not add another submission.
 *
 * Requires: v20-scenario-d-fixtures.mjs + the app on BASE.
 *   BASE=http://127.0.0.1:3219 node scripts/qa/v20-scenario-d-browser.mjs
 */
import { chromium } from 'playwright'
import pg from 'pg'
import fs from 'node:fs'

const BASE = process.env.BASE || 'http://127.0.0.1:3219'
const PASSWORD = process.env.PASSWORD || 'staging-password-1'
const REP_EMAIL = process.env.REP_EMAIL || 'rep.v20@org-d.test'
const OUT = process.env.OUT || 'artifacts/v20-scenario-d'
fs.mkdirSync(OUT, { recursive: true })

const ORG = '09000000-4000-8000-0000-000000000001'
const REP = '09000000-4000-8000-0000-000000000005'
const PROFILE = '09000000-4000-8000-0000-000000000021'
const IDENTITY = '09000000-4000-8000-0000-000000000031'
const JOB = '09000000-4000-8000-0000-000000000091'

const DB_URL = process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_staging_local'
const db = new pg.Client({ connectionString: DB_URL })
await db.connect()

async function completed() {
  const { rows } = await db.query(
    `select completed_count from daily_accountability
      where organization_id = $1 and rep_id = $2 and revenue_identity_id = $3 and activity_type = 'application_submitted'
      limit 1`,
    [ORG, REP, IDENTITY],
  )
  return rows[0]?.completed_count ?? 0
}

const browser = await chromium.launch({ ignoreHTTPSErrors: true })
const results = {}
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, ignoreHTTPSErrors: true })
  const page = await context.newPage()
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 60000 })
  const emailInput = page.locator('#login-email, input[type="email"]').first()
  await emailInput.waitFor({ state: 'visible', timeout: 30000 })
  const toggle = page.getByRole('button', { name: /use password/i })
  if (await toggle.count()) {
    await toggle.first().click()
    await page.waitForTimeout(400)
  }
  await emailInput.fill(REP_EMAIL)
  await page.locator('#login-password, input[type="password"]').first().fill(PASSWORD)
  await page.locator('button.auth-submit, button[type="submit"]').first().click()
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 60000 }).catch(() => {})
  for (let i = 0; i < 30; i += 1) {
    const status = await page.request.get(`${BASE}/api/me/status`, { failOnStatusCode: false }).catch(() => null)
    if (status && status.ok()) break
    await page.waitForTimeout(300)
  }
  console.log(`[scenario-d] signed in as ${REP_EMAIL}`)

  // 1. Preparation is not a submission.
  const prepared = await page.request.post(`${BASE}/api/jobs/${JOB}/application`, {
    data: { profileId: PROFILE, accountId: IDENTITY, status: 'prepared' },
    failOnStatusCode: false,
  })
  if (!prepared.ok()) throw new Error(`prepared application failed: ${prepared.status()} ${await prepared.text()}`)
  if ((await completed()) !== 0) throw new Error('preparing an application incremented submissions')
  results.prepareDoesNotCount = 'PASS'

  // 2. A confirmed submission credits the lane.
  const applied = await page.request.post(`${BASE}/api/jobs/${JOB}/application`, {
    data: { profileId: PROFILE, accountId: IDENTITY, status: 'applied' },
    failOnStatusCode: false,
  })
  if (!applied.ok()) throw new Error(`applied submission failed: ${applied.status()} ${await applied.text()}`)
  if ((await completed()) !== 1) throw new Error(`expected 1 submission after confirming, found ${await completed()}`)
  results.submissionCounts = 'PASS'

  // 3. A duplicate confirmation is idempotent.
  await page.request.post(`${BASE}/api/jobs/${JOB}/application`, {
    data: { profileId: PROFILE, accountId: IDENTITY, status: 'applied' },
    failOnStatusCode: false,
  })
  if ((await completed()) !== 1) throw new Error(`duplicate confirmation double-counted (${await completed()})`)
  results.idempotent = 'PASS'

  // 4. A later status change does not add a submission.
  const { rows } = await db.query(`select id from applications where organization_id = $1 and job_id = $2 limit 1`, [ORG, JOB])
  const applicationId = rows[0]?.id
  if (!applicationId) throw new Error('application row was not written')
  const replied = await page.request.patch(`${BASE}/api/jobs/${JOB}/application`, {
    data: { applicationId, status: 'replied' },
    failOnStatusCode: false,
  })
  if (!replied.ok()) throw new Error(`reply transition failed: ${replied.status()} ${await replied.text()}`)
  if ((await completed()) !== 1) throw new Error(`a reply changed the submission count (${await completed()})`)
  results.replyDoesNotCount = 'PASS'

  await page.screenshot({ path: `${OUT}/rep-today-direct-apply.png`, fullPage: true })
  results.errors = []
  console.log('[scenario-d] PASS', JSON.stringify(results))
} catch (error) {
  console.error('[scenario-d] FAIL', error instanceof Error ? error.message : String(error))
  const page = browser.contexts()[0]?.pages()[0]
  await page?.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
  await db.end()
}
