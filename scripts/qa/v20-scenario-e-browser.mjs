/**
 * V20 acceptance scenario E — Fiverr / Contra optimization work.
 *
 * Proves the owner can assign platform-specific optimization work for a
 * configured marketplace channel and the representative can see and record it:
 *   1. Quick Assign offers the channel's catalog activities (no code change);
 *   2. the requirement lands on the rep's Today with its exact numerator;
 *   3. recording through the real completion control increments it;
 *   4. Team reflects the same figure.
 *
 * Requires: v20-scenario-e-fixtures.mjs + the app on BASE.
 *   BASE=http://127.0.0.1:3219 node scripts/qa/v20-scenario-e-browser.mjs
 */
import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = process.env.BASE || 'http://127.0.0.1:3219'
const PASSWORD = process.env.PASSWORD || 'staging-password-1'
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin.v20@org-e.test'
const REP_EMAIL = process.env.REP_EMAIL || 'rep.v20@org-e.test'
const OUT = process.env.OUT || 'artifacts/v20-scenario-e'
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

const results = {}
try {
  const admin = await login(ADMIN_EMAIL)
  console.log(`[scenario-e] signed in as ${ADMIN_EMAIL}`)

  async function assign(identityLabel, activity, quantity) {
    await admin.page.goto(`${BASE}/team`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await admin.page.waitForTimeout(1200)
    await admin.page.getByRole('button', { name: 'Assign work' }).first().click()
    await admin.page.locator('select[aria-label="Employee"]').waitFor({ state: 'visible', timeout: 15000 })
    await admin.page.locator('select[aria-label="Employee"]').selectOption({ label: 'V20 Rep E' })
    await admin.page.locator('select[aria-label="Professional identity"]').selectOption({ label: 'Madiha · Marketplaces' })
    await admin.page.locator('select[aria-label="Channel"]').selectOption({ label: identityLabel })
    const activitySelect = admin.page.locator('select[aria-label="Activity"]')
    await activitySelect.waitFor({ state: 'visible', timeout: 15000 })
    await activitySelect.selectOption({ label: activity })
    await admin.page.locator('input[aria-label="Quantity"]').fill(String(quantity))
    await admin.page.getByRole('button', { name: 'Save assignment' }).click()
    await admin.page.getByText('now carries', { exact: false }).first().waitFor({ state: 'visible', timeout: 30000 })
  }

  await assign('Fiverr · Madiha · Fiverr', 'Gigs optimized', 5)
  results.assignFiverr = 'PASS'
  await assign('Contra · Madiha · Contra', 'Portfolio projects added', 3)
  results.assignContra = 'PASS'
  await admin.context.close()

  const rep = await login(REP_EMAIL)
  console.log(`[scenario-e] signed in as ${REP_EMAIL}`)
  await rep.page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await rep.page.waitForTimeout(2500)
  const lanes = rep.page.locator('section[aria-label="My assigned work"]')
  await lanes.waitFor({ state: 'visible', timeout: 30000 })
  const laneText = await lanes.innerText()
  for (const expected of ['Gigs optimized', 'Portfolio projects added', 'Fiverr', 'Contra']) {
    if (!laneText.includes(expected)) throw new Error(`rep Today is missing "${expected}"`)
  }
  if (!laneText.includes('0 / 5')) throw new Error('the Fiverr lane does not show its 5-unit requirement')
  if (!laneText.includes('0 / 3')) throw new Error('the Contra lane does not show its 3-unit requirement')
  if (laneText.includes('Other')) throw new Error('a configured marketplace channel rendered as "Other"')
  results.repSeesBoth = 'PASS'

  // Record two Fiverr completions through the real completion control.
  const logRow = rep.page.locator('li').filter({ has: rep.page.getByRole('button', { name: 'Log' }) }).filter({ hasText: 'Gigs optimized' }).first()
  await logRow.waitFor({ state: 'visible', timeout: 15000 })
  await logRow.getByRole('button', { name: 'Log' }).click()
  await rep.page.waitForTimeout(1500)
  const logRow2 = rep.page.locator('li').filter({ has: rep.page.getByRole('button', { name: 'Log' }) }).filter({ hasText: 'Gigs optimized' }).first()
  await logRow2.getByRole('button', { name: 'Log' }).click()
  await rep.page.waitForTimeout(1800)
  const afterLog = await rep.page.locator('section[aria-label="My assigned work"]').innerText()
  if (!afterLog.includes('2 / 5')) throw new Error(`expected 2 / 5 after recording twice, got: ${afterLog.replace(/\s+/g, ' ').slice(0, 200)}`)
  results.recorded = 'PASS'
  await rep.page.screenshot({ path: `${OUT}/rep-today-marketplaces.png`, fullPage: true })
  await rep.context.close()

  // Team reflects the same canonical figure.
  const manager = await login(ADMIN_EMAIL)
  await manager.page.goto(`${BASE}/team?tab=profiles`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await manager.page.waitForTimeout(2500)
  const teamText = await manager.page.evaluate(() => document.body.innerText)
  const teamFlat = teamText.replace(/\s+/g, ' ')
  if (!teamFlat.includes('2 done') || !teamFlat.includes('/ 5')) {
    throw new Error('Team does not reflect the recorded Fiverr progress')
  }
  if (/Madiha · Fiverr · other/.test(teamFlat)) {
    throw new Error('Team still renders the legacy "other" channel fallback')
  }
  results.teamReconciles = 'PASS'
  await manager.context.close()

  results.errors = []
  console.log('[scenario-e] PASS', JSON.stringify(results))
} catch (error) {
  console.error('[scenario-e] FAIL', error instanceof Error ? error.message : String(error))
  const page = browser.contexts()[0]?.pages()[0]
  await page?.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
}
