import { chromium } from 'playwright'
const base = process.env.V15_BASE ?? 'http://127.0.0.1:3200'
const leadId = process.argv[2] ?? '1a000000-4000-8000-0000-000000000001'
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
let draftRequests = 0
page.on('request', (req) => {
  if (req.url().includes('/api/leads/') && req.url().endsWith('/draft')) draftRequests += 1
})
await page.route('**/api/leads/**/draft', (route) => route.abort())
await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
await page.waitForSelector('#login-email', { timeout: 60000 })
await page.locator('#login-email').fill('owner.stg@org-a.test')
await page.locator('#login-password').fill('staging-password-1')
await page.waitForFunction(() => !document.querySelector('button.auth-submit')?.hasAttribute('disabled'), null, { timeout: 30000 })
await Promise.all([
  page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 }),
  page.locator('button.auth-submit').click(),
])
await page.goto(`${base}/leads/${leadId}`, { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
const gen = page.locator('button', { hasText: /generate (connection note|reply)|reply to|send first message|send follow-up/i }).first()
await gen.waitFor({ state: 'visible', timeout: 20000 })
await gen.click()
await page.waitForSelector('[role="alert"]', { timeout: 20000 })
await page.waitForTimeout(800)
const alertEls = page.locator('[role="alert"]')
const n = await alertEls.count()
const alerts = []
for (let i = 0; i < n; i++) {
  const el = alertEls.nth(i)
  alerts.push({ text: (await el.innerText()).slice(0, 120), visible: await el.isVisible(), html: (await el.evaluate((node) => node.outerHTML)).slice(0, 220) })
}
const retry = page.locator('[role="alert"] button', { hasText: /retry/i }).first()
const retryCount = await retry.count()
const before = draftRequests
await retry.click()
await page.waitForTimeout(2000)
console.log(JSON.stringify({
  alerts,
  visibleAlertCount: alerts.filter((a) => a.visible).length,
  hasRetry: retryCount > 0,
  draftRequestsBeforeRetry: before,
  draftRequestsAfterRetry: draftRequests,
}, null, 1))
await browser.close()
