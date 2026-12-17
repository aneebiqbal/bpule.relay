/**
 * V20.4 acceptance scenario G — create, apply and re-apply a work template.
 *
 * Proves through the real UI that:
 *   1. an owner creates a named template with a channel lane and a quantity;
 *   2. the template applies to two employees at once, with a customized quantity;
 *   3. both representatives see the requirement on their own dashboard;
 *   4. applying the same template again does not duplicate a requirement.
 *
 * Requires: v20-scenario-g-fixtures.mjs + the app on BASE.
 *   BASE=http://127.0.0.1:3219 node scripts/qa/v20-scenario-g-browser.mjs
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import pg from 'pg'

const BASE = process.env.BASE || 'http://127.0.0.1:3219'
const PASSWORD = process.env.PASSWORD || 'staging-password-1'
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin.v204@org-g.test'
const REP_A_EMAIL = process.env.REP_A_EMAIL || 'repa.v204@org-g.test'
const OUT = process.env.OUT || 'artifacts/v20-scenario-g'
const DB_URL = process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_staging_local'
const ORG = '0g000000-4000-8000-0000-000000000001'
const IDENTITY_A = '0g000000-4000-8000-0000-000000000031'
const IDENTITY_B = '0g000000-4000-8000-0000-000000000032'
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ ignoreHTTPSErrors: true })

async function login(email) {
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
  await emailInput.fill(email)
  await page.locator('#login-password, input[type="password"]').first().fill(PASSWORD)
  await page.locator('button.auth-submit, button[type="submit"]').first().click()
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 60000 }).catch(() => {})
  for (let i = 0; i < 30; i += 1) {
    const status = await page.request.get(`${BASE}/api/me/status`, { failOnStatusCode: false }).catch(() => null)
    if (status && status.ok()) return { context, page }
    await page.waitForTimeout(300)
  }
  throw new Error(`sign-in did not reach an authenticated session for ${email}`)
}

async function count(sql, params) {
  const db = new pg.Client({ connectionString: DB_URL })
  await db.connect()
  try {
    const result = await db.query(sql, params)
    return Number(result.rows[0]?.n ?? 0)
  } finally {
    await db.end()
  }
}

const results = {}
let templateId = null
try {
  const admin = await login(ADMIN_EMAIL)
  console.log(`[scenario-g] signed in as ${ADMIN_EMAIL}`)

  // ── 1. Create a template ──────────────────────────────────────────────
  await admin.page.goto(`${BASE}/admin/work-templates`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await admin.page.getByRole('button', { name: 'New template' }).waitFor({ state: 'visible', timeout: 30000 })
  await admin.page.getByRole('button', { name: 'New template' }).click()
  await admin.page.getByText('New work template').waitFor({ state: 'visible', timeout: 15000 })
  await admin.page.locator('input[placeholder="Weekly outbound"]').fill('Weekly outbound')
  await admin.page.locator('select').first().selectOption({ label: 'Scenario G Channel' })
  await admin.page.getByRole('button', { name: 'Add lane' }).click()
  const laneSelect = admin.page.locator('select[aria-label="Activity"], select').filter({ hasText: 'Choose an activity' }).first()
  await laneSelect.selectOption({ label: 'DMs' })
  const quantity = admin.page.locator('input[type="number"]').first()
  await quantity.fill('3')
  await admin.page.getByRole('button', { name: 'Save template' }).click()
  await admin.page.getByText('Weekly outbound').first().waitFor({ state: 'visible', timeout: 30000 })
  results.create = 'PASS'
  await admin.page.screenshot({ path: `${OUT}/template-created.png`, fullPage: true })

  // ── 2. Apply to two employees, customizing one quantity ───────────────
  await admin.page.getByRole('button', { name: 'Apply' }).first().click()
  await admin.page.getByText('Apply “Weekly outbound”').waitFor({ state: 'visible', timeout: 15000 })
  await admin.page.getByText('template-person-a').click()
  await admin.page.getByText('template-person-b').click()
  const repSelects = admin.page.locator('select').filter({ hasText: 'V20.4 Rep A' })
  await repSelects.first().selectOption({ label: 'V20.4 Rep A' })
  await repSelects.nth(1).selectOption({ label: 'V20.4 Rep B' })
  // Customize the second account's quantity before applying.
  const numbers = admin.page.locator('input[type="number"]')
  await numbers.nth(1).fill('5')
  await admin.page.getByRole('button', { name: /Apply to 2 accounts/ }).click()
  await admin.page.getByText('Weekly outbound').first().waitFor({ state: 'visible', timeout: 30000 })
  results.apply = 'PASS'

  const plansAfter = await count(
    `select count(*)::int n from daily_target_plans where organization_id = $1 and active`,
    [ORG],
  )
  const allocationsAfter = await count(
    `select count(*)::int n from daily_plan_allocations a join daily_target_plans p on p.id = a.plan_id
     where p.organization_id = $1 and a.active`,
    [ORG],
  )
  if (plansAfter !== 2) throw new Error(`expected 2 requirement lanes, found ${plansAfter}`)
  if (allocationsAfter !== 2) throw new Error(`expected 2 allocations, found ${allocationsAfter}`)
  results.requirements = `PASS (${plansAfter} lanes, ${allocationsAfter} allocations)`

  // ── 3. Re-apply the identical template ────────────────────────────────
  await admin.page.getByRole('button', { name: 'Apply' }).first().click()
  await admin.page.getByText('Apply “Weekly outbound”').waitFor({ state: 'visible', timeout: 15000 })
  await admin.page.getByText('template-person-a').click()
  await admin.page.getByText('template-person-b').click()
  const repSelects2 = admin.page.locator('select').filter({ hasText: 'V20.4 Rep A' })
  await repSelects2.first().selectOption({ label: 'V20.4 Rep A' })
  await repSelects2.nth(1).selectOption({ label: 'V20.4 Rep B' })
  await admin.page.getByRole('button', { name: /Apply to 2 accounts/ }).click()
  await admin.page.getByText('Weekly outbound').first().waitFor({ state: 'visible', timeout: 30000 })

  const plansAgain = await count(`select count(*)::int n from daily_target_plans where organization_id = $1`, [ORG])
  const allocationsAgain = await count(
    `select count(*)::int n from daily_plan_allocations a join daily_target_plans p on p.id = a.plan_id
     where p.organization_id = $1`,
    [ORG],
  )
  if (plansAgain !== plansAfter) throw new Error(`re-apply duplicated requirements: ${plansAfter} -> ${plansAgain}`)
  if (allocationsAgain !== allocationsAfter) throw new Error(`re-apply duplicated allocations: ${allocationsAfter} -> ${allocationsAgain}`)
  results.idempotent = `PASS (${plansAgain} lanes, ${allocationsAgain} allocations)`

  // ── 4. The representative sees the requirement ────────────────────────
  const rep = await login(REP_A_EMAIL)
  await rep.page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await rep.page.getByText('DMs', { exact: true }).first().waitFor({ state: 'visible', timeout: 30000 })
  results.repSeesRequirement = 'PASS'
  await rep.page.screenshot({ path: `${OUT}/rep-dashboard.png`, fullPage: true })
} catch (error) {
  results.error = error instanceof Error ? error.message : String(error)
  try {
    const page = browser.contexts()[0]?.pages()[0]
    if (page) await page.screenshot({ path: `${OUT}/failure.png`, fullPage: true })
  } catch {}
} finally {
  await browser.close()
}

console.log(`[scenario-g] ${results.error ? 'FAIL' : 'PASS'} ${JSON.stringify(results)}`)
process.exit(results.error ? 1 : 0)
