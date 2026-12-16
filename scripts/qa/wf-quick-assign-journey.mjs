import { chromium } from 'playwright'
import fs from 'node:fs'

/**
 * Workforce OS — owner assigns a recurring requirement directly from Team using
 * the shared Quick/Advanced drawer, twice, and the canonical lane must not
 * duplicate. Fixture-only (isolated local clone), no external message.
 */
const BASE = process.env.BASE || 'http://127.0.0.1:3002'
const PASSWORD = process.env.PASSWORD || 'scout-dev-password'
const OUT = process.env.OUT || 'artifacts/workforce-acceptance-wf'
const REP_ID = process.env.REP_ID || 'aaaaaaaa-0000-0000-0000-000000000003'
const PROFILE_ID = process.env.PROFILE_ID || '22222222-0000-4000-8000-000000000002'
const IDENTITY_ID = process.env.IDENTITY_ID || '22222222-0000-4000-8000-000000002103'
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ ignoreHTTPSErrors: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true })
const page = await context.newPage()
page.on('console', (msg) => {
  if (msg.type() === 'error') console.log('[console.error]', msg.text().slice(0, 200))
})

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 60000 })
const emailInput = page.locator('#login-email, input[type="email"]').first()
await emailInput.waitFor({ state: 'visible', timeout: 30000 })
const toggle = page.getByRole('button', { name: /use password/i })
if (await toggle.count()) { await toggle.first().click(); await page.waitForTimeout(400) }
await emailInput.fill('hassan@scout.dev')
await page.locator('#login-password, input[type="password"]').first().fill(PASSWORD)
await page.locator('button.auth-submit, button[type="submit"]').first().click()
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 }).catch(() => {})
await page.waitForTimeout(1000)

async function saveOnce(label) {
  await page.goto(`${BASE}/team?tab=people`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(2500)
  const assign = page.getByRole('button', { name: /assign work/i }).first()
  await assign.waitFor({ state: 'visible', timeout: 30000 })
  await assign.click()
  await page.waitForTimeout(900)

  await page.getByLabel('Employee', { exact: true }).selectOption(REP_ID)
  await page.getByLabel('Professional identity', { exact: true }).selectOption(PROFILE_ID)
  await page.getByLabel('Channel', { exact: true }).selectOption(IDENTITY_ID)
  // The activity list loads from the canonical channel catalog; wait for it.
  await page.waitForFunction(() => {
    const select = document.querySelector('select[aria-label="Activity"]')
    return Boolean(select && !select.disabled && select.options.length > 1)
  }, null, { timeout: 20000 })
  await page.getByLabel('Activity', { exact: true }).selectOption('email')
  await page.getByLabel('Quantity', { exact: true }).fill('30')
  await page.getByLabel('Recurrence', { exact: true }).selectOption('daily')

  const save = page.getByRole('button', { name: /save assignment/i }).first()
  await save.waitFor({ state: 'visible', timeout: 20000 })
  await save.click()
  await page.waitForTimeout(2500)
  const bodyText = await page.evaluate(() => document.body.innerText)
  const saved = /Saved\./.test(bodyText)
  const errorMatch = bodyText.match(/[A-Z][^\n]*(?:Could not|Choose|must|required)[^\n]*/)
  console.log(`[quick-assign] ${label}: saved=${saved} error=${errorMatch ? errorMatch[0].slice(0, 120) : 'none'}`)
  await page.screenshot({ path: `${OUT}/quick-assign-${label}.png`, fullPage: false })
  return saved
}

const first = await saveOnce('first')
const second = await saveOnce('second')

// Reload persistence + exact canonical lane count.
await page.goto(`${BASE}/team?tab=people`, { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForTimeout(3000)
const teamText = await page.evaluate(() => document.body.innerText)
const teamStillReconciles = /Email\s+12\s*\/\s*30/.test(teamText)
await page.screenshot({ path: `${OUT}/quick-assign-after-reload.png`, fullPage: true })

const setup = await (await context.request.fetch(`${BASE}/api/admin/work-setup`)).json()
const row = (setup.rows ?? []).find((r) => r.identityId === IDENTITY_ID)
const lanes = row?.lanes ?? []
const emailLane = lanes.find((lane) => lane.activityType === 'email')

const checks = {
  firstSaveSucceeded: first,
  secondSaveSucceeded: second,
  teamStillReconciles,
  singleEmailLane: lanes.filter((lane) => lane.activityType === 'email').length === 1,
  targetStill30: emailLane?.targetCount === 30,
}
console.log('CHECKS', JSON.stringify(checks, null, 1))
console.log('LANES', JSON.stringify(lanes))
console.log('VERDICT', Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL')

await browser.close()
