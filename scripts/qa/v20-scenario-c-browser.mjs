/**
 * V20 acceptance scenario C — safe assignment removal through the real UI.
 *
 * Proves the owner's delete/end authority and its safety boundary:
 *   1. the admin drawer's Manage mode previews every assignment with its real
 *      dependency state (lanes, completed records, open tasks);
 *   2. a channel with no recorded work offers Delete, a channel with recorded
 *      work does not;
 *   3. deleting the unstarted assignment removes it and the rep no longer sees
 *      the lane;
 *   4. ending the recorded assignment stops future work while the completed
 *      record stays intact.
 *
 * Requires: v20-scenario-c-fixtures.mjs + the app on BASE.
 *   BASE=http://127.0.0.1:3219 node scripts/qa/v20-scenario-c-browser.mjs
 */
import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = process.env.BASE || 'http://127.0.0.1:3219'
const PASSWORD = process.env.PASSWORD || 'staging-password-1'
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin.v20@org-c.test'
const REP_EMAIL = process.env.REP_EMAIL || 'rep.v20@org-c.test'
const OUT = process.env.OUT || 'artifacts/v20-scenario-c'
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

async function openManageDrawer(page) {
  await page.goto(`${BASE}/team`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(1500)
  await page.getByRole('button', { name: 'Assign work' }).first().click()
  await page.getByRole('tab', { name: 'Manage / remove' }).waitFor({ state: 'visible', timeout: 30000 })
  await page.getByRole('tab', { name: 'Manage / remove' }).click()
  await page.locator('select[aria-label="Employee"]').waitFor({ state: 'visible', timeout: 15000 })
}

const results = {}
try {
  // ── Administrator ──────────────────────────────────────────────────────
  const admin = await login(ADMIN_EMAIL)
  console.log(`[scenario-c] signed in as ${ADMIN_EMAIL} -> ${admin.page.url()}`)
  await openManageDrawer(admin.page)
  await admin.page.locator('select[aria-label="Employee"]').selectOption({ label: 'V20 Rep C' })
  await admin.page.getByText('No history', { exact: true }).first().waitFor({ state: 'visible', timeout: 30000 })
  await admin.page.getByText('5 completed', { exact: true }).first().waitFor({ state: 'visible', timeout: 30000 })
  const manageText = await admin.page.evaluate(() => document.body.innerText)
  for (const expected of ['Madiha · LinkedIn', 'Madiha · Email', 'No history', 'History kept']) {
    if (!manageText.includes(expected)) throw new Error(`manage drawer is missing "${expected}"`)
  }
  if (!manageText.includes('5 completed')) throw new Error('manage drawer does not report the recorded history')
  await admin.page.screenshot({ path: `${OUT}/admin-manage-preview.png`, fullPage: true })
  results.preview = 'PASS'

  // The recorded assignment must not offer a hard delete.
  const deleteButtons = admin.page.getByRole('button', { name: 'Delete assignment' })
  if (await deleteButtons.count() < 2) throw new Error('expected one delete action per assignment')
  if (!(await deleteButtons.nth(1).isDisabled())) throw new Error('a recorded assignment offered a hard delete')
  results.deleteGuard = 'PASS'

  // Delete the unstarted assignment through the confirm dialog.
  await deleteButtons.nth(0).click()
  await admin.page.getByRole('button', { name: 'Confirm delete' }).waitFor({ state: 'visible', timeout: 15000 })
  await admin.page.getByRole('button', { name: 'Confirm delete' }).click()
  await admin.page.getByText('Assignment deleted. No recorded work was affected.').first().waitFor({ state: 'visible', timeout: 30000 })
  if (await admin.page.getByText('No history', { exact: true }).count()) {
    throw new Error('the deleted assignment is still listed')
  }
  results.delete = 'PASS'

  // End future work on the recorded assignment. The completed record stays.
  const endButtons = admin.page.getByRole('button', { name: 'End future work' })
  if (await endButtons.count() < 1) throw new Error('the recorded assignment no longer offers End future work')
  await endButtons.nth(0).click()
  await admin.page.getByRole('button', { name: 'Confirm end' }).waitFor({ state: 'visible', timeout: 15000 })
  await admin.page.getByRole('button', { name: 'Confirm end' }).click()
  await admin.page.getByText('Future work ended. Completed records are preserved.').first().waitFor({ state: 'visible', timeout: 30000 })
  const afterEnd = await admin.page.evaluate(() => document.body.innerText)
  if (!afterEnd.includes('5 completed')) throw new Error('ending future work lost the completed history')
  results.end = 'PASS'
  await admin.context.close()

  // ── Representative ──────────────────────────────────────────────────────
  const rep = await login(REP_EMAIL)
  console.log(`[scenario-c] signed in as ${REP_EMAIL} -> ${rep.page.url()}`)
  await rep.page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await rep.page.waitForTimeout(2500)
  const lanes = rep.page.locator('section[aria-label="My assigned work"]')
  await lanes.waitFor({ state: 'visible', timeout: 30000 })
  const laneText = await lanes.innerText()
  await rep.page.screenshot({ path: `${OUT}/rep-today-after-removal.png`, fullPage: true })
  const flat = laneText.replace(/\s+/g, ' ')
  if (flat.includes('0/30') || flat.includes('0 / 30')) throw new Error('the deleted assignment still appears as active work')
  if (flat.includes('5/30') || flat.includes('5 / 30')) throw new Error('the ended requirement still appears as a personal target')
  results.repSync = 'PASS'

  results.errors = []
  console.log('[scenario-c] PASS', JSON.stringify(results))
} catch (error) {
  console.error('[scenario-c] FAIL', error instanceof Error ? error.message : String(error))
  const page = browser.contexts()[0]?.pages()[0]
  await page?.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
}
