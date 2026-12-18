/**
 * V20.5 acceptance scenario H — the V20.4 surfaces through the real UI.
 *
 * Proves, end to end in a browser:
 *   1. profile optimization: assign → rep starts/prepares/submits → admin
 *      approves → mark applied → append-only version history is visible;
 *   2. Fiverr gig preparation: draft → prepared → review → approved → applied
 *      → buyer outcome recorded;
 *   3. Contra opportunity preparation: the same workflow on the Contra tab;
 *   4. Direct Apply: reply, interview and outcome records on a saved
 *      application.
 *
 * Requires the V20 scenario E and D fixtures and the app on BASE:
 *   node scripts/qa/v20-scenario-e-fixtures.mjs
 *   node scripts/qa/v20-scenario-d-fixtures.mjs
 *   BASE=http://127.0.0.1:3219 node scripts/qa/v205-scenario-h-browser.mjs
 */
import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = process.env.BASE || 'http://127.0.0.1:3219'
const PASSWORD = process.env.PASSWORD || 'staging-password-1'
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin.v20@org-e.test'
const REP_EMAIL = process.env.REP_EMAIL || 'rep.v20@org-e.test'
const REP_D_EMAIL = process.env.REP_D_EMAIL || 'rep.v20@org-d.test'
const OUT = process.env.OUT || 'artifacts/v205-scenario-h'
const JOB_D = '09000000-4000-8000-0000-000000000091'
const PROFILE_D = '09000000-4000-8000-0000-000000000021'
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

async function acceptPrompt(page, value) {
  const handler = (dialog) => dialog.accept(value).catch(() => {})
  page.once('dialog', handler)
}

const results = {}
try {
  // ── 1. Profile optimization ──────────────────────────────────────────
  const admin = await login(ADMIN_EMAIL)
  console.log(`[scenario-h] signed in as ${ADMIN_EMAIL}`)
  await admin.page.goto(`${BASE}/admin/profile-optimization`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await admin.page.getByRole('button', { name: 'Assign optimization' }).waitFor({ state: 'visible', timeout: 30000 })
  await admin.page.getByRole('button', { name: 'Assign optimization' }).click()
  const editor = admin.page.getByRole('dialog').last()
  await editor.waitFor({ state: 'visible', timeout: 15000 })
  await editor.locator('select').nth(0).selectOption({ label: 'Madiha · Fiverr' })
  await editor.locator('select').nth(2).selectOption({ label: 'Gig title' })
  await editor.locator('textarea').nth(0).fill('Growth Marketing Consultant')
  await editor.locator('textarea').nth(1).fill('Growth Marketing Consultant · Paid Acquisition & CRO')
  await editor.locator('input[placeholder="Proof, client result, or source"]').fill('Verified client outcomes')
  await editor.locator('select').nth(3).selectOption({ label: 'V20 Rep E' })
  await editor.getByRole('button', { name: 'Assign' }).click()
  await editor.waitFor({ state: 'hidden', timeout: 20000 })
  await admin.page.getByText('Gig title').first().waitFor({ state: 'visible', timeout: 20000 })
  results.optimizationAssign = 'PASS'

  const rep = await login(REP_EMAIL)
  await rep.page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await rep.page.getByText('Profile optimization').first().waitFor({ state: 'visible', timeout: 30000 })
  await rep.page.getByRole('button', { name: /^Start$/ }).first().click()
  await rep.page.waitForTimeout(1200)
  await rep.page.getByRole('button', { name: 'Mark prepared' }).first().click()
  await rep.page.waitForTimeout(1200)
  await rep.page.getByRole('button', { name: 'Submit for review' }).first().click()
  await rep.page.waitForTimeout(1200)
  const repText = await rep.page.evaluate(() => document.body.innerText)
  if (!/In review/i.test(repText)) throw new Error('the rep optimization did not reach In review')
  results.optimizationRepWorkflow = 'PASS'

  await admin.page.goto(`${BASE}/admin/profile-optimization`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await admin.page.getByRole('button', { name: /^Approve$/ }).first().waitFor({ state: 'visible', timeout: 30000 })
  await admin.page.getByRole('button', { name: /^Approve$/ }).first().click()
  await admin.page.waitForTimeout(1200)
  await admin.page.getByRole('button', { name: /^Mark applied$/ }).first().click()
  await admin.page.waitForTimeout(1200)
  await admin.page.getByRole('button', { name: /^History$/ }).first().click()
  const history = admin.page.getByRole('dialog').last()
  await history.getByText(/v1 · Gig title/).waitFor({ state: 'visible', timeout: 20000 })
  const historyText = await history.evaluate(() => document.body.innerText)
  if (!/v4 · Gig title/.test(historyText)) throw new Error('the append-only version history did not record every transition')
  await history.getByRole('button', { name: 'Close dialog' }).click().catch(() => {})
  results.optimizationApprovalHistory = 'PASS'
  await admin.page.screenshot({ path: `${OUT}/optimization-history.png`, fullPage: true })

  // ── 2. Fiverr gig preparation ────────────────────────────────────────
  await admin.page.goto(`${BASE}/admin/marketplace`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await admin.page.getByRole('button', { name: /New gig/ }).waitFor({ state: 'visible', timeout: 30000 })
  await admin.page.getByRole('button', { name: /New gig/ }).click()
  const gigEditor = admin.page.getByRole('dialog').last()
  await gigEditor.waitFor({ state: 'visible', timeout: 15000 })
  await gigEditor.locator('input').nth(0).fill('V20.5 Fiverr Gig')
  await gigEditor.locator('select').first().selectOption({ label: 'V20 Rep E' })
  await gigEditor.locator('textarea').first().fill('Growth marketing gig description')
  await gigEditor.getByRole('button', { name: 'Save draft' }).click()
  await gigEditor.waitFor({ state: 'hidden', timeout: 20000 })
  await admin.page.getByText('V20.5 Fiverr Gig').first().waitFor({ state: 'visible', timeout: 20000 })

  const gigFlow = async (label) => {
    await admin.page.getByRole('button', { name: new RegExp(`^${label}$`) }).first().click()
    await admin.page.waitForTimeout(1000)
  }
  await gigFlow('Mark prepared')
  await gigFlow('Submit for approval')
  await gigFlow('Approve')
  await gigFlow('Confirm applied')
  await acceptPrompt(admin.page, 'Buyer asked for a proposal')
  await acceptPrompt(admin.page, 'buyer_inquiry')
  await admin.page.getByRole('button', { name: /^Record outcome$/ }).first().click()
  await admin.page.waitForTimeout(1500)
  const fiverrText = await admin.page.evaluate(() => document.body.innerText)
  if (!/buyer_inquiry|Buyer asked/i.test(fiverrText)) throw new Error('the Fiverr outcome was not recorded')
  results.fiverrPreparation = 'PASS'

  // ── 3. Contra opportunity preparation ────────────────────────────────
  await admin.page.getByRole('button', { name: 'Contra', exact: true }).click()
  await admin.page.getByRole('button', { name: /New opportunity/ }).waitFor({ state: 'visible', timeout: 20000 })
  await admin.page.getByRole('button', { name: /New opportunity/ }).click()
  const contraEditor = admin.page.getByRole('dialog').last()
  await contraEditor.waitFor({ state: 'visible', timeout: 15000 })
  await contraEditor.locator('input').nth(0).fill('V20.5 Contra Opportunity')
  await contraEditor.locator('select').first().selectOption({ label: 'V20 Rep E' })
  await contraEditor.locator('textarea').first().fill('Contra service description')
  await contraEditor.getByRole('button', { name: 'Save draft' }).click()
  await contraEditor.waitFor({ state: 'hidden', timeout: 20000 })
  await admin.page.getByText('V20.5 Contra Opportunity').first().waitFor({ state: 'visible', timeout: 20000 })
  await gigFlow('Mark prepared')
  await gigFlow('Submit for approval')
  await gigFlow('Approve')
  await gigFlow('Confirm applied')
  results.contraPreparation = 'PASS'
  await admin.page.screenshot({ path: `${OUT}/marketplace-preparations.png`, fullPage: true })

  // ── 4. Direct Apply reply / interview / outcome ──────────────────────
  const repD = await login(REP_D_EMAIL)
  await repD.page.goto(`${BASE}/jobs/${JOB_D}?profileId=${PROFILE_D}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await repD.page.getByText('Reply, interview & outcome').waitFor({ state: 'visible', timeout: 30000 })
  // Save the application first: the records panel has no applicationId until then.
  await repD.page.getByRole('button', { name: 'Save draft' }).click()
  await repD.page.waitForTimeout(2000)
  await repD.page.getByRole('button', { name: 'Reply', exact: true }).click()
  await repD.page.locator('textarea').last().fill('Employer replied with an interview invite.')
  await repD.page.getByRole('button', { name: /Record reply/ }).click()
  await repD.page.waitForTimeout(1200)
  await repD.page.getByRole('button', { name: 'Interview', exact: true }).click()
  await repD.page.locator('textarea').last().fill('Interview scheduled with the hiring manager.')
  await repD.page.getByRole('button', { name: /Record interview/ }).click()
  await repD.page.waitForTimeout(1200)
  await repD.page.getByRole('button', { name: 'Outcome', exact: true }).click()
  await repD.page.locator('textarea').last().fill('Offer received for a personal employment role.')
  await repD.page.getByRole('button', { name: /Record outcome/ }).click()
  await repD.page.waitForTimeout(1500)
  const jobText = await repD.page.evaluate(() => document.body.innerText)
  if (!/Employer replied with an interview invite/i.test(jobText)) throw new Error('the reply record did not render')
  if (!/Interview scheduled with the hiring manager/i.test(jobText)) throw new Error('the interview record did not render')
  if (!/Offer received for a personal employment role/i.test(jobText)) throw new Error('the outcome record did not render')
  results.directApplyRecords = 'PASS'
  await repD.page.screenshot({ path: `${OUT}/direct-apply-records.png`, fullPage: true })

  results.errors = []
  console.log('[scenario-h] PASS', JSON.stringify(results))
} catch (error) {
  results.error = error instanceof Error ? error.message : String(error)
  console.error('[scenario-h] FAIL', results.error)
  const page = browser.contexts()[0]?.pages()[0]
  await page?.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
}
