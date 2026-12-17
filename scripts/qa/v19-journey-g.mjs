import { chromium } from 'playwright'
import fs from 'node:fs'

/**
 * V19 Journey G — workforce canonical reconciliation.
 *
 * Assign 30 email preparations to a rep, record 12 qualifying activities through
 * the canonical ledger writer, then prove 18 remaining reconciles across Team,
 * Rep Today, Employee 360 and Performance. Isolated fixture database only.
 */
const BASE = process.env.BASE || 'http://127.0.0.1:3219'
const PASSWORD = process.env.PASSWORD || 'staging-password-1'
const OUT = process.env.OUT || 'artifacts/v19-journey-g'
fs.mkdirSync(OUT, { recursive: true })

const PROFILE_ID = process.env.PROFILE_ID || '0d000000-4000-8000-0000-000000000001'
const PRIMARY_REP = process.env.PRIMARY_REP || '0a000000-4000-8000-0000-000000000003'
const REP_ID = process.env.REP_ID || '0a000000-4000-8000-0000-000000000004'
const TARGET = 30
const DONE = 12

const browser = await chromium.launch({ ignoreHTTPSErrors: true })
const log = (m) => console.log(`[v19-g] ${m}`)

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
    const s = await page.request.get('/api/me/status', { failOnStatusCode: false }).catch(() => null)
    if (s && s.ok()) break
    await page.waitForTimeout(300)
  }
  return { context, page }
}

const owner = await login('owner.stg@org-a.test')
log(`owner signed in -> ${owner.page.url()}`)

// 1. Give the profile an Email identity, then assign a 30-email requirement.
// A fresh profile + Email identity per run keeps the 30/12/18 population clean
// and repeatable (creating a second Email identity on one profile is correctly
// rejected).
const run = `${new Date().toISOString().slice(0, 10)}-${Date.now() % 100000}`
const onboarded = await owner.context.request.fetch(`${BASE}/api/team/profile-onboarding`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  data: {
    profile: { fullName: `V19 Journey G ${run}`, title: 'Business Development Rep' },
    channels: [{ channel: 'email', identityName: `v19-g-${run}`, repId: PRIMARY_REP }],
    repId: PRIMARY_REP,
  },
})
const onboardBody = await onboarded.json().catch(() => ({}))
const identityId = onboardBody.identities?.[0]?.id ?? null
log(`onboarding ${onboarded.status()} profile=${onboardBody.profileId} identity=${identityId}`)
if (!identityId) throw new Error(`profile onboarding failed: ${JSON.stringify(onboardBody).slice(0, 240)}`)

const setupRes = await owner.context.request.fetch(`${BASE}/api/admin/work-setup`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  data: {
    identityId,
    primaryRepId: PRIMARY_REP,
    operators: [{ repId: REP_ID, priority: 1 }],
    backups: [],
    targets: [{ activityType: 'email', targetCount: TARGET }],
    allocations: [{ activityType: 'email', repId: REP_ID, targetCount: TARGET }],
  },
})
log(`work-setup ${setupRes.status()}`)

// 2. The rep records 12 qualifying activities.
const rep = await login('member.stg@org-a.test')
let recorded = 0
for (let i = 1; i <= DONE; i += 1) {
  const res = await rep.context.request.fetch(`${BASE}/api/accountability/event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: { revenueIdentityId: identityId, activityType: 'email', sourceEventId: `v19-g-${new Date().toISOString().slice(0, 10)}-${i}` },
  })
  const body = await res.json().catch(() => ({}))
  if (res.ok() && body.recorded !== false) recorded += 1
  else log(`event ${i} failed ${res.status()} ${JSON.stringify(body).slice(0, 120)}`)
}
log(`recorded ${recorded}/${DONE}`)

// 3. Canonical authorities + surfaces.
// Per-lane canonical truth: the organization also carries unrelated fixture
// lanes, so only this identity's email lane is the subject of the assertion.
const setup = await (await owner.context.request.fetch(`${BASE}/api/admin/work-setup`)).json()
const laneRow = (setup.rows ?? []).find((row) => row.identityId === identityId)
const lane = laneRow?.lanes?.find((l) => l.activityType === 'email') ?? null
const repToday = await (await rep.context.request.fetch(`${BASE}/api/rep/today`)).json()
const repLane = (repToday.assignedIdentities ?? [])
  .flatMap((entry) => entry.targets ?? [])
  .find((t) => t.activityType === 'email') ?? null

async function capture(name, page, path) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(3000)
  const text = await page.evaluate(() => document.body.innerText)
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
  return text
}
const teamText = await capture('team', owner.page, '/team?tab=people')
const empText = await capture('employee-360', owner.page, `/team/${REP_ID}`)
const perfText = await capture('performance', rep.page, '/performance')

const has = (text, re) => re.test(text)
const checks = {
  recordedTwelve: recorded === DONE,
  laneRequirement30: lane?.targetCount === TARGET,
  laneCompleted12: lane?.completed === DONE,
  // Onboarding also seeds the channel's other preset lanes (follow-ups,
  // prospect extractions), so row-level totals exceed this lane's population;
  // the invariant is per email-preparation lane.
  laneRemaining18: (lane?.targetCount ?? 0) - (lane?.completed ?? 0) === TARGET - DONE,
  repTodayLaneRemaining18: repLane?.remaining === TARGET - DONE,
  teamShowsEmail12of30: has(teamText, /Email\s*12\s*\/\s*30/),
  employee360ShowsRecordedWork: has(empText, /\b12\b/) && has(empText, new RegExp(String(TARGET))),
  performanceShowsEmailLane: has(perfText, /12/) && has(perfText, /30|18/),
}
console.log('CANONICAL', JSON.stringify({
  lane: { targetCount: lane?.targetCount, completed: lane?.completed, remaining: (lane?.targetCount ?? 0) - (lane?.completed ?? 0), rowRequirement: laneRow?.requirement },
  repLane,
}, null, 1))
console.log('CHECKS', JSON.stringify(checks, null, 1))
console.log('VERDICT', Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL')
await browser.close()
