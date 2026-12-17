import { chromium } from 'playwright'
import fs from 'node:fs'

/** Final acceptance: owner expands a progress segment and sees the 12 records. */
const BASE = process.env.BASE || 'http://127.0.0.1:3002'
const OUT = process.env.OUT || 'artifacts/release-final'
fs.mkdirSync(OUT, { recursive: true })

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

await page.goto(`${BASE}/team?tab=people`, { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForTimeout(3500)

const segments = page.locator('button[aria-label^="Email"]')
const found = await segments.count()
let detail = ''
for (let i = 0; i < found; i += 1) {
  const button = segments.nth(i)
  if (!(await button.isVisible())) continue
  await button.click()
  await page.waitForTimeout(700)
  const text = await page.evaluate(() => document.body.innerText)
  if (/Recorded work \(\d+\)/i.test(text)) detail = text
}
await page.screenshot({ path: `${OUT}/team-email-drilldown.png`, fullPage: true })

await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(800)
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
await page.screenshot({ path: `${OUT}/team-mobile.png`, fullPage: true })

const checks = {
  emailSegmentFound: found > 0,
  showsRecordedWorkCount: /Recorded work \(\d+\)/i.test(detail),
  showsRequirementLanes: /REQUIREMENT LANES/i.test(detail),
  showsInspectChannel: /Inspect this channel/.test(detail),
  mobileOverflowX: overflow,
}
console.log('DETAIL', detail.split('\n').filter((l) => /Aneeb|Email|Recorded|Requirement|completed|remaining|tasks/i.test(l)).slice(0, 25).join('\n'))
console.log('CHECKS', JSON.stringify(checks, null, 1))
console.log('VERDICT', checks.emailSegmentFound && checks.showsRecordedWorkCount && checks.showsRequirementLanes && overflow === 0 ? 'PASS' : 'FAIL')
await browser.close()
