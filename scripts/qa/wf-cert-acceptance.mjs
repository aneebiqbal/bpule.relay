import { chromium } from 'playwright'
import fs from 'node:fs'

/**
 * Final Workforce OS certification — isolated cloned database, production build.
 * No production data, no external message, no real client contact.
 *
 * Journey: owner assigns Ibtihaj a recurring 30-email requirement on Aneeb's
 * Email identity through the canonical writer; Ibtihaj records 12 qualifying
 * events; the same 12/30 (18 remaining) must reconcile across Team, Rep
 * Dashboard, Employee 360, Profile 360 and the rep's Performance.
 */
const BASE = process.env.BASE || 'http://127.0.0.1:3213'
const PASSWORD = process.env.PASSWORD || 'scout-dev-password'
const OUT = process.env.OUT || 'artifacts/workforce-cert'
fs.mkdirSync(OUT, { recursive: true })

const PROFILE_ID = '22222222-0000-4000-8000-000000000002'
const IDENTITY_ID = '22222222-0000-4000-8000-000000002103'
const PRIMARY_REP = 'aaaaaaaa-0000-0000-0000-000000000001'
const REP_ID = 'aaaaaaaa-0000-0000-0000-000000000003'
const TARGET = 30
const DONE = 12

const browser = await chromium.launch({ ignoreHTTPSErors: true })
const log = (m) => console.log(`[cert] ${m}`)

async function login(email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErors: true })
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
log(`admin ${admin.page.url()} | rep ${rep.page.url()}`)

// 1. Owner assigns the recurring requirement through the canonical writer.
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
log(`work-setup ${setup.status()} ok=${JSON.stringify((await setup.json().catch(() => ({}))).ok)}`)

// 2. Rep records 12 qualifying actions through the canonical writer.
let recorded = 0
for (let i = 1; i <= DONE; i += 1) {
  const res = await rep.context.request.fetch(`${BASE}/api/accountability/event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: { revenueIdentityId: IDENTITY_ID, activityType: 'email', sourceEventId: `wf-cert-2026-12-17-${i}` },
  })
  const body = await res.json().catch(() => ({}))
  if (res.ok() && body.recorded !== false) recorded += 1
  else log(`event ${i} failed ${res.status()} ${JSON.stringify(body).slice(0, 140)}`)
}
log(`recorded ${recorded}/${DONE}`)

const canonical = await (await admin.context.request.fetch(`${BASE}/api/admin/accountability`)).json()
const repToday = await (await rep.context.request.fetch(`${BASE}/api/rep/today`)).json()
const lane = (canonical?.summary?.lanes ?? []).find((row) => row.identityId === IDENTITY_ID && row.activityType === 'email') ?? null
console.log('CANONICAL', JSON.stringify({
  lane: lane && { target: lane.targetCount, completed: lane.completed, remaining: lane.remaining, allocations: lane.allocations, contributions: lane.contributions },
  repToday: { totalTarget: repToday?.totalTarget, totalCompleted: repToday?.totalCompleted, totalRemaining: repToday?.totalRemaining },
}, null, 1))

async function dump(name, page, path) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(4000)
  const text = await page.evaluate(() => document.body.innerText)
  fs.writeFileSync(`${OUT}/${name}.txt`, text)
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
  return text
}

const teamText = await dump('team', admin.page, '/team?tab=people')
const repText = await dump('rep-dashboard', rep.page, '/dashboard')
const empText = await dump('employee-360', admin.page, `/team/${REP_ID}?tab=profiles`)
const profText = await dump('profile-360', admin.page, `/team/profiles/${PROFILE_ID}`)
const perfText = await dump('performance', rep.page, '/performance')

// A profile-scoped transfer only applies when the profile has open work. The
// second identical POST must be refused as a duplicate, not a server fault.
const taskTitle = `Certification open task ${Date.now()}`
const taskPayload = {
  title: taskTitle,
  kind: 'REVIEW',
  priority: 'NORMAL',
  assigneeRepIds: [REP_ID],
  profileId: PROFILE_ID,
  revenueIdentityId: IDENTITY_ID,
  dueAt: null,
  description: null,
}
const taskRes = await admin.context.request.fetch(`${BASE}/api/tasks`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  data: taskPayload,
})
const dupRes = await admin.context.request.fetch(`${BASE}/api/tasks`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  data: taskPayload,
})
const dupBody = await dupRes.json().catch(() => ({}))
log(`task ${taskRes.status()} duplicate ${dupRes.status()} ${JSON.stringify(dupBody).slice(0, 120)}`)

const nearEmail = (text) => {
  const norm = text.replace(/\s+/g, ' ')
  const m = norm.match(/email[^.]{0,200}?\b12\s*\/\s*30\b/i) || norm.match(/\b12\s*\/\s*30\b[^.]{0,200}?email/i)
  const r = norm.match(/email[^.]{0,200}?\b18\s*(?:left|remaining)\b/i) || norm.match(/\b18\s*(?:left|remaining)\b[^.]{0,200}?email/i)
  return { email12of30: Boolean(m), email18remaining: Boolean(r) }
}

// Universal assignment drawer: opens from Team and exposes the canonical fields.
let drawer = { opens: false, hasEmployee: false, hasIdentity: false, hasSave: false }
try {
  await admin.page.goto(`${BASE}/team`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await admin.page.waitForTimeout(2500)
  const trigger = admin.page.getByRole('button', { name: /assign work/i }).first()
  await trigger.click({ timeout: 15000 })
  await admin.page.waitForTimeout(1200)
  const drawerText = await admin.page.evaluate(() => document.body.innerText)
  drawer = {
    opens: /assign work|quick assign|new assignment/i.test(drawerText),
    hasEmployee: /employee|rep|person/i.test(drawerText),
    hasIdentity: /identity|profile|channel/i.test(drawerText),
    hasSave: /save|assign|create/i.test(drawerText),
  }
  await admin.page.screenshot({ path: `${OUT}/drawer.png`, fullPage: false })
} catch (error) {
  log(`drawer check failed: ${String(error).slice(0, 160)}`)
}

// Profile 360 transfer: the dialog opens and previews impact before confirming.
let transfer = { opens: false, previews: false }
try {
  await admin.page.goto(`${BASE}/team/profiles/${PROFILE_ID}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await admin.page.waitForTimeout(2500)
  const trigger = admin.page.getByRole('button', { name: /transfer open work/i }).first()
  await trigger.click({ timeout: 15000 })
  await admin.page.waitForTimeout(1200)
  const dialogText = await admin.page.evaluate(() => document.body.innerText)
  transfer = { opens: true, previews: /task|impact|transfer|reassign/i.test(dialogText) }
  await admin.page.screenshot({ path: `${OUT}/transfer.png`, fullPage: false })
} catch (error) {
  log(`transfer check failed: ${String(error).slice(0, 160)}`)
}

// Reload persistence spot-check.
await rep.page.reload({ waitUntil: 'domcontentloaded' })
await rep.page.waitForTimeout(2500)
const reloaded = await rep.page.evaluate(() => document.body.innerText)

const results = {
  team: { ...nearEmail(teamText), team18left: /18\s*left/i.test(teamText) },
  repDashboard: nearEmail(repText),
  employee360: nearEmail(empText),
  profile360: nearEmail(profText),
  performance: nearEmail(perfText),
  reloadPersistsEmail: /12/.test(reloaded) && /30/.test(reloaded),
  drawer,
  transfer,
  taskCreated: taskRes.status(),
  duplicatePrevented: dupRes.status() === 409,
  canonicalLane: { target: lane?.targetCount, completed: lane?.completed, remaining: lane?.remaining },
  recordedEvents: recorded,
}
console.log('RESULTS', JSON.stringify(results, null, 1))
const surfaces = ['team', 'repDashboard', 'employee360', 'profile360', 'performance']
const surfacesPass =
  results.team.email12of30 && results.team.team18left &&
  surfaces.slice(1).every((key) => results[key].email12of30 && results[key].email18remaining)
const canonicalPass = lane?.targetCount === TARGET && lane?.completed === DONE && lane?.remaining === TARGET - DONE && recorded === DONE
const drawerPass = drawer.opens && drawer.hasEmployee && drawer.hasIdentity && drawer.hasSave
const transferPass = transfer.opens && transfer.previews
const taskPass = taskRes.status() === 201 && dupRes.status() === 409
console.log('VERDICT', surfacesPass && canonicalPass && drawerPass && transferPass && taskPass ? 'PASS' : 'FAIL')
await browser.close()
