import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = process.env.BASE || 'http://localhost:3000'
const EMAIL = process.env.EMAIL || 'owner.audit@local.test'
const PASSWORD = process.env.PASSWORD || 'Audit-Owner-1'
const OUT = process.env.OUT || 'artifacts/audit-2026-12-14'
const ROUTES = (process.env.ROUTES || '/dashboard').split(',')

const viewports = [
  { name: '1920', width: 1920, height: 1080 },
  { name: '1440', width: 1440, height: 900 },
  { name: '1280', width: 1280, height: 800 },
  { name: '390', width: 390, height: 844 },
]

fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: viewports[0], deviceScaleFactor: 1 })
const page = await context.newPage()
page.on('console', (m) => { if (m.type() === 'error') console.log('[console.error]', m.text().slice(0, 300)) })
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)))

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
await page.locator('#login-email').waitFor({ state: 'visible', timeout: 30000 })
await page.locator('#login-email').fill(EMAIL)
await page.waitForTimeout(300)
// The login form may default to magic-link mode; switch to password.
const toggle = page.getByRole('button', { name: 'Use password instead' })
if (await toggle.count()) {
  await toggle.first().click()
  await page.locator('#login-password').waitFor({ state: 'visible', timeout: 10000 })
}
await page.locator('#login-password').fill(PASSWORD)
await page.waitForTimeout(400)
const submit = page.locator('button.auth-submit')
await submit.waitFor({ state: 'visible' })
await submit.click()
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 })
console.log('signed in ->', page.url())

for (const vp of viewports) {
  await page.setViewportSize({ width: vp.width, height: vp.height })
  for (const route of ROUTES) {
    const slug = route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'root'
    try {
      await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 45000 })
      await page.waitForTimeout(2500)
      await page.screenshot({ path: `${OUT}/${vp.name}-${slug}.png` })
      const title = await page.title()
      console.log(`shot ${vp.name} ${route}  title="${title}"`)
    } catch (e) {
      console.log(`FAIL ${vp.name} ${route}: ${String(e).slice(0, 200)}`)
    }
  }
}

await browser.close()
console.log('done')
