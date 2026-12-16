import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = process.env.BASE || 'http://localhost:3000'
const EMAIL = process.env.EMAIL || 'hassan@scout.dev'
const PASSWORD = process.env.PASSWORD || 'scout-dev-password'
const OUT = process.env.OUT || 'artifacts/audit-2026-12-17'
const ROUTES = (process.env.ROUTES || '/team,/dashboard,/tasks,/reports,/performance').split(',')

const viewports = [
  { name: '1920', width: 1920, height: 1080 },
  { name: '1440', width: 1440, height: 900 },
  { name: '1280', width: 1280, height: 800 },
  { name: '820', width: 820, height: 1180 },
  { name: '390', width: 390, height: 844 },
]

fs.mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch({ ignoreHTTPSErrors: true })
const context = await browser.newContext({ viewport: viewports[0], deviceScaleFactor: 1, ignoreHTTPSErrors: true })
const page = await context.newPage()
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)) })
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)))

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 60000 })
await page.waitForTimeout(1200)
const emailInput = page.locator('#login-email, input[type="email"]').first()
await emailInput.waitFor({ state: 'visible', timeout: 30000 })
const toggle = page.getByRole('button', { name: /use password/i })
if (await toggle.count()) { await toggle.first().click(); await page.waitForTimeout(400) }
await emailInput.fill(EMAIL)
const passInput = page.locator('#login-password, input[type="password"]').first()
await passInput.fill(PASSWORD)
await page.waitForTimeout(300)
await page.locator('button.auth-submit, button[type="submit"]').first().click()
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 }).catch(() => {})
for (let i = 0; i < 30; i++) {
  const s = await page.request.get('/api/me/status', { failOnStatusCode: false }).catch(() => null)
  if (s && s.ok()) break
  await page.waitForTimeout(300)
}
console.log('signed in ->', page.url())
const me = await page.request.get('/api/me/status').then((r) => r.json()).catch(() => null)
console.log('me:', JSON.stringify(me)?.slice(0, 400))

for (const vp of viewports) {
  await page.setViewportSize({ width: vp.width, height: vp.height })
  for (const route of ROUTES) {
    const slug = route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'root'
    try {
      await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 45000 })
      await page.waitForTimeout(2500)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      await page.screenshot({ path: `${OUT}/${vp.name}-${slug}.png` })
      console.log(`shot ${vp.name} ${route}  overflowX=${overflow}`)
    } catch (e) {
      console.log(`FAIL ${vp.name} ${route}: ${String(e).slice(0, 200)}`)
    }
  }
}
console.log('CONSOLE ERRORS:', JSON.stringify(errors.slice(0, 20), null, 1))
await browser.close()
