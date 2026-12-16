import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = process.env.BASE || 'http://localhost:3000'
const EMAIL = process.env.EMAIL || 'hassan@scout.dev'
const PASSWORD = process.env.PASSWORD || 'scout-dev-password'
const OUT = process.env.OUT || 'artifacts/audit-2026-12-17-channels'
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ ignoreHTTPSErrors: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true })
const page = await context.newPage()
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)) })
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)))

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 60000 })
await page.waitForTimeout(1000)
const emailInput = page.locator('#login-email, input[type="email"]').first()
await emailInput.waitFor({ state: 'visible', timeout: 30000 })
const toggle = page.getByRole('button', { name: /use password/i })
if (await toggle.count()) { await toggle.first().click(); await page.waitForTimeout(400) }
await emailInput.fill(EMAIL)
await page.locator('#login-password, input[type="password"]').first().fill(PASSWORD)
await page.locator('button.auth-submit, button[type="submit"]').first().click()
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 }).catch(() => {})
for (let i = 0; i < 30; i++) {
  const s = await page.request.get('/api/me/status', { failOnStatusCode: false }).catch(() => null)
  if (s && s.ok()) break
  await page.waitForTimeout(300)
}
console.log('signed in ->', page.url())

await page.goto(`${BASE}/team?tab=people`, { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForTimeout(3500)
await page.screenshot({ path: `${OUT}/team-people.png` })

// Report the card facts the mission requires.
const facts = await page.evaluate(() => {
  const text = document.body.innerText
  return {
    hasCheckIn: /Checked in|Not checked in/.test(text),
    hasWorking: /Working:/.test(text),
    hasChannelLegend: /LinkedIn\s+\d+\/\d+/.test(text),
    hasNoTarget: /No target/.test(text),
  }
})
console.log('facts', JSON.stringify(facts))

const segment = page.locator('button[aria-label^="LinkedIn"]').first()
if (await segment.count()) {
  await segment.click()
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${OUT}/team-people-drilldown.png` })
  const detail = await page.evaluate(() => document.body.innerText.includes('Inspect this channel'))
  console.log('drilldown visible:', detail)
} else {
  console.log('no LinkedIn segment button found')
}

// Mobile check.
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(800)
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
await page.screenshot({ path: `${OUT}/team-people-mobile.png` })
console.log('mobile overflowX', overflow)
console.log('CONSOLE ERRORS:', JSON.stringify(errors.slice(0, 10)))
await browser.close()
