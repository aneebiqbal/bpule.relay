import { chromium } from 'playwright'
import fs from 'node:fs'

/**
 * Isolated Workforce OS acceptance (cloned local database, never production).
 *
 * Scenario: owner assigns Ibtihaj a 30-email recurring requirement on Aneeb's
 * Email identity; Ibtihaj records 12 qualifying email actions through the
 * canonical writer; the same 12/30 must reconcile across Team, Rep Dashboard,
 * Employee 360, Profile 360 and Performance.
 */
const BASE = process.env.BASE || 'http://127.0.0.1:3211'
const PASSWORD = process.env.PASSWORD || 'scout-dev-password'
const OUT = process.env.OUT || 'artifacts/workforce-acceptance'
fs.mkdirSync(OUT, { recursive: true })

const ORG = '11111111-1111-1111-1111-111111111111'
const PROFILE_ID = '22222222-0000-4000-8000-000000000002'
const IDENTITY_ID = '22222222-0000-4000-8000-000000002103'
const PRIMARY_REP = 'aaaaaaaa-0000-0000-0000-000000000001'
const REP_ID = 'aaaaaaaa-0000-0000-0000-000000000003' // Ibtihaj in this clone
const TARGET = 30
const DONE = 12

const browser = await chromium.launch({ ignoreHTTPSErrors: true })
const log = (m) => console.log(`[wf-accept] ${m}`)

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
log(`admin signed in -> ${admin.page.url()}`)
const rep = await login('madiha@scout.dev')
log(`rep signed in -> ${rep.page.url()}`)

// 1. Owner assigns the recurring 30-email requirement through the canonical writer.
const setup = await admin.context.request.fetch(`${BASE}/api/admin/work-setup`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  data: {
    identityId: IDENTITY_ID,
    primaryRepId: PRIMARY_REP,
    operators: [{ repId: REP_ID, priority: 1 }],
    backups: [],
    targets: [{ activityType: 'email', targetCount: TARGET }],
    allocations: [{ activityType: 'email', repId: REP_ID, targetCount: TARGET }],
  },
})
log(`work-setup ${setup.status()} ${JSON.stringify((await setup.json().catch(() => ({}))).ok)}`)

// 2. Ibtihaj records 12 qualifying email actions (unique source ids).
let recorded = 0
for (let i = 1; i <= DONE; i += 1) {
  const res = await rep.context.request.fetch(`${BASE}/api/accountability/event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: {
      revenueIdentityId: IDENTITY_ID,
      activityType: 'email',
      sourceEventId: `wf-accept-${new Date().toISOString().slice(0, 10)}-${i}`,
    },
  })
  const body = await res.json().catch(() => ({}))
  if (res.ok() && body.recorded !== false) recorded += 1
  else log(`event ${i} failed ${res.status()} ${JSON.stringify(body).slice(0, 140)}`)
}
log(`recorded ${recorded}/${DONE}`)

// 3. Canonical authorities.
const canonical = await (await admin.context.request.fetch(`${BASE}/api/admin/accountability`)).json()
const repToday = await (await rep.context.request.fetch(`${BASE}/api/rep/today`)).json()

const surfaces = {}
async function capture(name, page, path) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(3500)
  const text = await page.evaluate(() => document.body.innerText)
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
  surfaces[name] = text
  return text
}

const teamText = await capture('02-team', admin.page, '/team?tab=people')
const repText = await capture('03-rep-dashboard', rep.page, '/dashboard')
const empText = await capture('04-employee-360', admin.page, `/team/${REP_ID}`)
const profileText = await capture('05-profile-360', admin.page, `/team/profiles/${PROFILE_ID}`)
const perfText = await capture('06-performance', admin.page, '/performance')

const has = (text, re) => re.test(text)
const checks = {
  assignedTarget30: recorded === DONE,
  teamShowsIbtihaj: has(teamText, /Ibtihaj/),
  teamShowsEmail12of30: has(teamText, /Email\s+12\s*\/\s*30/),
  repDashboardShows12: has(repText, /12/) && has(repText, /30/),
  employee360ShowsEmailProgress: has(empText, /12/) && has(empText, /30|Email/),
  profile360ShowsEmailProgress: has(profileText, /12/) && has(profileText, /30|Email/),
  performanceShowsProgress: has(perfText, /12/) && has(perfText, /30/),
  canonicalRequirement30Completed12:
    Number(canonical?.summary?.requirement ?? canonical?.summary?.target ?? 0) === TARGET &&
    Number(canonical?.summary?.completed ?? 0) === DONE,
  repTodayRemaining18: Number(repToday?.totalRemaining ?? repToday?.remaining ?? -1) === TARGET - DONE,
}
console.log('CANONICAL', JSON.stringify({ admin: canonical?.summary ?? canonical, repToday: {
  totalTarget: repToday?.totalTarget, totalCompleted: repToday?.totalCompleted, totalRemaining: repToday?.totalRemaining,
} }, null, 1))
console.log('CHECKS', JSON.stringify(checks, null, 1))
console.log('VERDICT', Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL')

await browser.close()
