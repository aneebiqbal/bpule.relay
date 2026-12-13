import { chromium } from 'playwright'
const BASE = process.env.BASE || 'http://localhost:3000'
const ROUTE = process.env.ROUTE || '/dashboard'
const OUT = process.env.OUT || '/tmp/full.png'
const WIDTH = Number(process.env.WIDTH || 1920)
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: WIDTH, height: 1080 }, deviceScaleFactor: 1 })
const page = await context.newPage()
await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.locator('#login-email').fill(process.env.EMAIL || 'owner.audit@local.test')
await page.waitForTimeout(300)
const toggle = page.getByRole('button', { name: 'Use password instead' })
if (await toggle.count()) { await toggle.first().click(); await page.locator('#login-password').waitFor() }
await page.locator('#login-password').fill(process.env.PASSWORD || 'Audit-Owner-1')
await page.waitForTimeout(300)
await page.locator('button.auth-submit').click()
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 })
await page.goto(`${BASE}${ROUTE}`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(5000)
await page.screenshot({ path: OUT, fullPage: true })
await browser.close()
console.log('saved', OUT)
