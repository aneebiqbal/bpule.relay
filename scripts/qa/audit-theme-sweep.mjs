import { chromium } from 'playwright'
import fs from 'node:fs'

const base = 'http://localhost:3000'
const routes = (process.env.ROUTES || '/dashboard').split(',')
const themes = (process.env.THEMES || 'light,dark').split(',')
const out = process.env.OUT || 'artifacts/theme-sweep'
fs.mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
for (const theme of themes) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  if (theme === 'dark') {
    await context.addInitScript(() => { try { localStorage.setItem('relay-theme', 'dark') } catch {} })
  }
  const page = await context.newPage()
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(1200)
  await page.locator('#login-email').fill(process.env.EMAIL || 'owner.p2@local.test')
  await page.waitForTimeout(300)
  const toggle = page.getByRole('button', { name: 'Use password instead' })
  if (await toggle.count()) { await toggle.first().click(); await page.locator('#login-password').waitFor() }
  await page.locator('#login-password').fill(process.env.PASSWORD || 'Audit-Owner-2')
  await page.waitForTimeout(300)
  await page.locator('button.auth-submit').click()
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 })
  for (const route of routes) {
    await page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(3500)
    const slug = route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'root'
    await page.screenshot({ path: `${out}/${theme}-1440-${slug}.png` })
    console.log(`shot ${theme} ${route}`)
  }
  await context.close()
}
await browser.close()
