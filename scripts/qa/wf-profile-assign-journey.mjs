import { chromium } from 'playwright'

/** Profile 360 must expose the same shared assignment drawer. Fixture-only. */
const BASE = process.env.BASE || 'http://127.0.0.1:3002'
const PROFILE_ID = process.env.PROFILE_ID || '22222222-0000-4000-8000-000000000002'
const IDENTITY_ID = process.env.IDENTITY_ID || '22222222-0000-4000-8000-000000002103'
const REP_ID = process.env.REP_ID || 'aaaaaaaa-0000-0000-0000-000000000003'

const browser = await chromium.launch({ ignoreHTTPSErrors: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true })
const page = await context.newPage()
await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 60000 })
const emailInput = page.locator('#login-email, input[type="email"]').first()
await emailInput.waitFor({ state: 'visible', timeout: 30000 })
const toggle = page.getByRole('button', { name: /use password/i })
if (await toggle.count()) { await toggle.first().click(); await page.waitForTimeout(400) }
await emailInput.fill('hassan@scout.dev')
await page.locator('#login-password, input[type="password"]').first().fill('scout-dev-password')
await page.locator('button.auth-submit, button[type="submit"]').first().click()
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 }).catch(() => {})
await page.waitForTimeout(800)

await page.goto(`${BASE}/team/profiles/${PROFILE_ID}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForTimeout(3000)
const assign = page.getByRole('button', { name: /^assign work$/i }).first()
await assign.waitFor({ state: 'visible', timeout: 30000 })
await assign.click()
await page.waitForTimeout(900)

const dialogText = await page.evaluate(() => document.body.innerText)
const drawerOpen = /One drawer for a recurring requirement/.test(dialogText)
await page.getByLabel('Employee', { exact: true }).selectOption(REP_ID)
await page.getByLabel('Channel', { exact: true }).selectOption(IDENTITY_ID)
await page.waitForFunction(() => {
  const select = document.querySelector('select[aria-label="Activity"]')
  return Boolean(select && !select.disabled && select.options.length > 1)
}, null, { timeout: 20000 })
await page.getByLabel('Activity', { exact: true }).selectOption('email')
await page.getByLabel('Quantity', { exact: true }).fill('30')
await page.getByRole('button', { name: /save assignment/i }).first().click()
await page.waitForTimeout(2500)
const after = await page.evaluate(() => document.body.innerText)
const saved = /Saved\./.test(after)

console.log(JSON.stringify({ drawerOpen, saved }))
console.log('VERDICT', drawerOpen && saved ? 'PASS' : 'FAIL')
await browser.close()
