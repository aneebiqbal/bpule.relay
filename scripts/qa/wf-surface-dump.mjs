import { chromium } from 'playwright'
import fs from 'node:fs'

/**
 * Strict Workforce OS surface dump: logs in as owner + rep against the isolated
 * server and writes the exact visible text of every surface that must reconcile.
 * Fixture-only; never contacts an external service.
 */
const BASE = process.env.BASE || 'http://127.0.0.1:3002'
const PASSWORD = process.env.PASSWORD || 'scout-dev-password'
const OUT = process.env.OUT || 'artifacts/workforce-acceptance-wf'
const REP_ID = process.env.REP_ID || 'aaaaaaaa-0000-0000-0000-000000000003'
const PROFILE_ID = process.env.PROFILE_ID || '22222222-0000-4000-8000-000000000002'
fs.mkdirSync(OUT, { recursive: true })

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
  for (let i = 0; i < 30; i += 1) {
    const status = await page.request.get('/api/me/status', { failOnStatusCode: false }).catch(() => null)
    if (status && status.ok()) break
    await page.waitForTimeout(300)
  }
  return { context, page }
}

const admin = await login('hassan@scout.dev')
const rep = await login('madiha@scout.dev')

const SURFACES = [
  ['team', '/team?tab=people'],
  ['employee360', `/team/${REP_ID}`],
  ['profile360', `/team/profiles/${PROFILE_ID}`],
  ['tasks', '/tasks'],
  ['work-setup', '/admin/targets'],
  ['performance', '/performance'],
  ['reports', '/reports'],
  ['owner-dashboard', '/dashboard'],
]

const out = {}
for (const [name, path] of SURFACES) {
  await admin.page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page_wait(admin.page)
  const text = await admin.page.evaluate(() => document.body.innerText)
  out[name] = text
  fs.writeFileSync(`${OUT}/${name}.txt`, text)
  await admin.page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
}

async function page_wait(page) {
  await page.waitForTimeout(3000)
}

const repSurfaces = [['rep-dashboard', '/dashboard'], ['rep-tasks', '/tasks'], ['rep-performance', '/performance'], ['rep-today-api', null]]
for (const [name, path] of repSurfaces) {
  if (!path) continue
  await rep.page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page_wait(rep.page)
  const text = await rep.page.evaluate(() => document.body.innerText)
  out[name] = text
  fs.writeFileSync(`${OUT}/${name}.txt`, text)
  await rep.page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
}

const repToday = await (await rep.context.request.fetch(`${BASE}/api/rep/today`)).json()
const canonical = await (await admin.context.request.fetch(`${BASE}/api/admin/accountability`)).json()
fs.writeFileSync(`${OUT}/rep-today.json`, JSON.stringify(repToday, null, 2))
fs.writeFileSync(`${OUT}/canonical.json`, JSON.stringify(canonical, null, 2))

console.log(JSON.stringify({
  repToday: {
    totalTarget: repToday.totalTarget,
    totalCompleted: repToday.totalCompleted,
    totalRemaining: repToday.totalRemaining,
    identities: repToday.assignedIdentities?.map((a) => ({
      channel: a.identity.channel,
      targets: a.targets?.map((t) => ({ activityType: t.activityType, targetCount: t.targetCount, completedCount: t.completedCount, remaining: t.remaining })),
    })),
  },
  canonicalSummary: canonical.summary,
}, null, 2))

await browser.close()
