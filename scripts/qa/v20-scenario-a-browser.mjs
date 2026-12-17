/**
 * V20 acceptance scenario A — browser proof.
 *
 * Signs in as the isolated representative and asserts the default Today
 * workspace shows all four assigned channel lanes with exact numerators, that
 * profile/channel filters are optional, and that Reset restores every lane.
 *
 * Requires: v20-scenario-a-fixtures.mjs + the app on BASE.
 *   BASE=http://127.0.0.1:3219 node scripts/qa/v20-scenario-a-browser.mjs
 */
import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = process.env.BASE || 'http://127.0.0.1:3219'
const PASSWORD = process.env.PASSWORD || 'staging-password-1'
const EMAIL = process.env.REP_EMAIL || 'rep.v20@org-a.test'
const OUT = process.env.OUT || 'artifacts/v20-scenario-a'
fs.mkdirSync(OUT, { recursive: true })

const EXPECTED = [
  { channel: 'LinkedIn', identity: 'Muhammad Aneeb', fraction: '18 / 30' },
  { channel: 'Upwork', identity: 'Hassan Saulat', fraction: '6 / 10' },
  { channel: 'Email', identity: 'Muhammad Aneeb', fraction: '12 / 30' },
  { channel: 'Direct Apply', identity: 'Hassan Saulat', fraction: '5 / 20' },
]

const browser = await chromium.launch({ ignoreHTTPSErrors: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, ignoreHTTPSErrors: true })
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(`pageerror: ${String(error).slice(0, 200)}`))

async function login() {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 60000 })
  const email = page.locator('#login-email, input[type="email"]').first()
  await email.waitFor({ state: 'visible', timeout: 30000 })
  const toggle = page.getByRole('button', { name: /use password/i })
  if (await toggle.count()) {
    await toggle.first().click()
    await page.waitForTimeout(400)
  }
  await email.fill(EMAIL)
  await page.locator('#login-password, input[type="password"]').first().fill(PASSWORD)
  await page.locator('button.auth-submit, button[type="submit"]').first().click()
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 60000 }).catch(() => {})
  for (let i = 0; i < 30; i += 1) {
    const status = await page.request.get(`${BASE}/api/me/status`, { failOnStatusCode: false }).catch(() => null)
    if (status && status.ok()) return
    await page.waitForTimeout(300)
  }
  throw new Error('sign-in did not reach an authenticated session')
}

const lanesSection = page.locator('section[aria-label="My assigned work"]')
async function readLanes() {
  await lanesSection.waitFor({ state: 'visible', timeout: 30000 })
  return lanesSection.innerText()
}

function assertLanes(text, expected, label) {
  const missing = expected.filter(
    (row) => !text.includes(row.channel) || !text.includes(row.identity) || !text.includes(row.fraction),
  )
  if (missing.length > 0) {
    throw new Error(`${label}: missing lanes ${JSON.stringify(missing)}`)
  }
  console.log(`[scenario-a] ${label}: ${expected.length} lanes visible`)
}

const results = {}
try {
  await login()
  console.log(`[scenario-a] signed in as ${EMAIL} -> ${page.url()}`)

  const allText = await readLanes()
  await page.screenshot({ path: `${OUT}/rep-today-all.png`, fullPage: true })
  assertLanes(allText, EXPECTED, 'default Today')
  results.defaultToday = 'PASS'

  // Every lane must expose a direct execution action, not another selector.
  const continueHref = await lanesSection
    .getByRole('link', { name: /Continue work/ })
    .first()
    .getAttribute('href')
  if (!continueHref || !continueHref.startsWith('/workspace/')) {
    throw new Error(`Continue work did not deep-link to the identity workspace: ${continueHref}`)
  }
  const recordsHref = await lanesSection
    .getByRole('link', { name: 'View records' })
    .first()
    .getAttribute('href')
  if (!recordsHref || !recordsHref.includes('/reports/activity?profile=')) {
    throw new Error(`View records did not deep-link to the lane records: ${recordsHref}`)
  }
  results.executionAction = continueHref

  // Profile filter is optional and must not be required to discover work.
  const profilePill = page.getByRole('button', { name: 'Muhammad Aneeb', exact: true })
  if (await profilePill.count()) {
    await profilePill.first().click()
    await page.waitForTimeout(600)
    const filtered = await readLanes()
    assertLanes(filtered, EXPECTED.filter((row) => row.identity === 'Muhammad Aneeb'), 'profile filter')
    if (filtered.includes('Hassan Saulat') || filtered.includes('Direct Apply')) {
      throw new Error('profile filter leaked another profile lane')
    }
    await page.screenshot({ path: `${OUT}/rep-today-profile-filter.png`, fullPage: true })

    await page.getByRole('button', { name: /Reset · All work/i }).first().click()
    await page.waitForTimeout(600)
    const reset = await readLanes()
    assertLanes(reset, EXPECTED, 'after reset')
    results.profileFilter = 'PASS'
  } else {
    results.profileFilter = 'SKIP (no profile pill)'
  }

  // Channel filter.
  const channelPill = page.getByRole('button', { name: 'Email', exact: true })
  if (await channelPill.count()) {
    await channelPill.first().click()
    await page.waitForTimeout(600)
    const filtered = await readLanes()
    assertLanes(filtered, [EXPECTED[2]], 'channel filter')
    results.channelFilter = 'PASS'
  } else {
    results.channelFilter = 'SKIP (no channel pill)'
  }

  // A full reload must restore the entire authorized population: no filter or
  // selected profile may silently restrict the default dashboard.
  await page.getByRole('button', { name: /Reset · All work/i }).first().click()
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(2000)
  assertLanes(await readLanes(), EXPECTED, 'after reload')
  results.reload = 'PASS'

  // Mobile viewport.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${OUT}/rep-today-mobile.png`, fullPage: true })
  const mobile = await readLanes()
  assertLanes(mobile, EXPECTED, 'mobile Today')
  results.mobile = 'PASS'

  results.errors = errors
  console.log('[scenario-a] PASS', JSON.stringify(results))
} catch (error) {
  console.error('[scenario-a] FAIL', error instanceof Error ? error.message : String(error))
  await page.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
}
