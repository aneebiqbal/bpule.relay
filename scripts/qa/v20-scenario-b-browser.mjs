/**
 * V20 acceptance scenario B — browser proof.
 *
 * Proves the owner's channel configuration authority and the "no Other
 * fallback" rule:
 *   1. the admin workspace shows the configured channel and its activities;
 *   2. adding a researched library channel (Contra) creates it with its
 *      default activities through the actual admin interface;
 *   3. the representative's Today shows the configured channel by name with its
 *      exact numerator, and never an "Other" lane.
 *
 * Requires: v20-scenario-b-fixtures.mjs + the app on BASE.
 *   BASE=http://127.0.0.1:3219 node scripts/qa/v20-scenario-b-browser.mjs
 */
import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = process.env.BASE || 'http://127.0.0.1:3219'
const PASSWORD = process.env.PASSWORD || 'staging-password-1'
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin.v20@org-b.test'
const REP_EMAIL = process.env.REP_EMAIL || 'rep.v20@org-b.test'
const OUT = process.env.OUT || 'artifacts/v20-scenario-b'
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
  // ── Administrator ──────────────────────────────────────────────────────
  const admin = await login(ADMIN_EMAIL)
  console.log(`[scenario-b] signed in as ${ADMIN_EMAIL} -> ${admin.page.url()}`)
  await admin.page.goto(`${BASE}/admin/channels`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await admin.page.waitForTimeout(2500)
  await admin.page.screenshot({ path: `${OUT}/admin-channels.png`, fullPage: true })

  const adminText = await admin.page.evaluate(() => document.body.innerText)
  for (const expected of ['Partner Research', 'Agencies researched', 'Collaboration proposals prepared']) {
    if (!adminText.includes(expected)) throw new Error(`admin channel workspace is missing "${expected}"`)
  }
  if (adminText.includes('Other · custom')) throw new Error('configured channel rendered through the Other fallback')
  results.adminChannel = 'PASS'

  const library = admin.page.locator('section[aria-label="Channel library"]')
  await library.waitFor({ state: 'visible', timeout: 30000 })
  const libraryText = await library.innerText()
  const libraryOffersContra = libraryText.includes('Contra')
  if (!libraryOffersContra && !adminText.includes('Portfolio projects added')) {
    throw new Error('Contra is neither available in the library nor already configured')
  }
  results.library = 'PASS'

  // Add a researched channel through the actual admin interface. Idempotent:
  // a previous run may already have added it.
  if (libraryOffersContra) {
    const contraName = library.getByText('Contra', { exact: true }).first()
    const contraCard = contraName.locator('xpath=ancestor::div[contains(@class,"rounded-lg")][1]')
    await contraCard.getByRole('button', { name: 'Add' }).first().click()
    await admin.page.waitForTimeout(2000)
  }
  const afterAdd = await admin.page.evaluate(() => document.body.innerText)
  if (!afterAdd.includes('Portfolio projects added')) {
    throw new Error('adding Contra from the library did not seed its default activities')
  }
  if (afterAdd.includes('Partner Research · Other')) throw new Error('custom channel still rendered as Other')
  await admin.page.screenshot({ path: `${OUT}/admin-channels-after-add.png`, fullPage: true })
  results.libraryAdd = 'PASS'

  // Rename a configured channel through the actual admin interface. The slug is
  // stable, so historical relationships keep resolving.
  const slugLine = admin.page.getByText('partner-research · custom · manual evidence', { exact: true }).first()
  const partnerCard = slugLine.locator('xpath=ancestor::div[.//button[contains(.,"Rename / edit")]][1]')
  await partnerCard.getByRole('button', { name: 'Rename / edit' }).first().click()
  const renameInput = admin.page.getByLabel('Rename Partner Research')
  await renameInput.waitFor({ state: 'visible', timeout: 15000 })
  await renameInput.fill('Partner Research Renamed')
  await admin.page.getByRole('button', { name: 'Save changes' }).first().click()
  await admin.page.getByText('Partner Research Renamed', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 })
  const afterRename = await admin.page.evaluate(() => document.body.innerText)
  if (!afterRename.includes('Partner Research Renamed')) throw new Error('rename did not persist the new channel name')
  if (!afterRename.includes('partner-research · custom · manual evidence')) {
    throw new Error('rename changed the stable slug')
  }
  results.rename = 'PASS'

  // The configured channel name propagates to Team → Profiles, not just Rep Today.
  await admin.page.goto(`${BASE}/team?tab=profiles`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await admin.page.waitForTimeout(2500)
  const teamText = await admin.page.evaluate(() => document.body.innerText)
  if (!teamText.includes('Partner Research Renamed')) {
    throw new Error('Team → Profiles does not show the configured channel name')
  }
  results.teamChannel = 'PASS'

  // Employee 360 carries the same canonical channel reference.
  await admin.page.goto(`${BASE}/team/0e000000-4000-8000-0000-000000000005`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await admin.page.waitForTimeout(2500)
  const employeeText = await admin.page.evaluate(() => document.body.innerText)
  if (!employeeText.includes('Partner Research Renamed')) {
    throw new Error('Employee 360 does not show the configured channel name')
  }
  results.employeeChannel = 'PASS'

  // Profile 360 carries the same canonical channel reference.
  await admin.page.goto(`${BASE}/team/profiles/0e000000-4000-8000-0000-000000000021`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await admin.page.waitForTimeout(2500)
  const profileText = await admin.page.evaluate(() => document.body.innerText)
  if (!profileText.includes('Partner Research Renamed')) {
    throw new Error('Profile 360 does not show the configured channel name')
  }
  results.profileChannel = 'PASS'
  await admin.context.close()

  // ── Representative ──────────────────────────────────────────────────────
  const rep = await login(REP_EMAIL)
  console.log(`[scenario-b] signed in as ${REP_EMAIL} -> ${rep.page.url()}`)
  await rep.page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await rep.page.waitForTimeout(2500)
  const lanes = rep.page.locator('section[aria-label="My assigned work"]')
  await lanes.waitFor({ state: 'visible', timeout: 30000 })
  const laneText = await lanes.innerText()
  await rep.page.screenshot({ path: `${OUT}/rep-today-custom-channel.png`, fullPage: true })

  for (const expected of ['Partner Research Renamed', 'Agencies researched', '3', '/ 10', '7 remaining']) {
    if (!laneText.includes(expected)) throw new Error(`rep Today is missing "${expected}"`)
  }
  if (laneText.includes('Other')) throw new Error('a configured channel rendered as "Other" on rep Today')
  results.repLane = 'PASS'

  // Authorized shared obligations are visible, classified, and not counted as
  // personal targets.
  for (const expected of ['Shared team obligations', 'Emails sent', 'Shared executable requirement']) {
    if (!laneText.includes(expected)) throw new Error(`rep Today is missing the shared obligation "${expected}"`)
  }
  if (!laneText.includes('0 / 30')) throw new Error('shared obligation does not show its lane requirement')
  results.sharedObligations = 'PASS'

  results.errors = []
  console.log('[scenario-b] PASS', JSON.stringify(results))
} catch (error) {
  console.error('[scenario-b] FAIL', error instanceof Error ? error.message : String(error))
  const page = browser.contexts()[0]?.pages()[0]
  await page?.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
}
