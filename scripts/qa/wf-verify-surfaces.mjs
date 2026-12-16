import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = process.env.BASE || 'http://127.0.0.1:3211'
const PASSWORD = process.env.PASSWORD || 'scout-dev-password'
const OUT = process.env.OUT || 'artifacts/workforce-acceptance'
fs.mkdirSync(OUT, { recursive: true })
const REP_ID = 'aaaaaaaa-0000-0000-0000-000000000003'
const PROFILE_ID = '22222222-0000-4000-8000-000000000002'

const browser = await chromium.launch({ ignoreHTTPSErrors: true })
async function login(email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true })
  const page = await context.newPage()
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 60000 })
  const emailInput = page.locator('#login-email, input[type="email"]').first()
  await emailInput.waitFor({ state: 'visible', timeout: 30000 })
  const toggle = page.getByRole('button', { name: /use password/i })
  if (await toggle.count()) { await toggle.first().click(); await page.waitForTimeout(400) }
  await emailInput.fill(email)
  await page.locator('#login-password, input[type="password"]').first().fill(PASSWORD)
  await page.locator('button.auth-submit, button[type="submit"]').first().click()
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 }).catch(() => {})
  await page.waitForTimeout(1500)
  return { context, page }
}
const admin = await login('hassan@scout.dev')
const rep = await login('madiha@scout.dev')

const canonical = await (await admin.context.request.fetch(`${BASE}/api/admin/accountability`)).json()
const repToday = await (await rep.context.request.fetch(`${BASE}/api/rep/today`)).json()
console.log('admin.accountability keys:', Object.keys(canonical ?? {}))
console.log('admin.summary:', JSON.stringify(canonical?.summary ?? null))
console.log('rep.today:', JSON.stringify({
  totalTarget: repToday?.totalTarget, totalCompleted: repToday?.totalCompleted, totalRemaining: repToday?.totalRemaining,
  byIdentity: repToday?.byIdentity ?? repToday?.identities ?? null,
}))

async function dump(name, page, path) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(3500)
  const text = await page.evaluate(() => document.body.innerText)
  fs.writeFileSync(`${OUT}/${name}.txt`, text)
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => /email|12|30|18|22|34/i.test(l))
  console.log(`--- ${name} (${path}) ---`)
  console.log([...new Set(lines)].slice(0, 25).join('\n'))
}
await dump('02-team', admin.page, '/team?tab=people')
await dump('03-rep-dashboard', rep.page, '/dashboard')
await dump('04-employee-360', admin.page, `/team/${REP_ID}`)
await dump('05-profile-360', admin.page, `/team/profiles/${PROFILE_ID}`)
await dump('06-performance', admin.page, '/performance')
await browser.close()
