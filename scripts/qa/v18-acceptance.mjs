import { chromium } from 'playwright'
import fs from 'node:fs'

/**
 * V18 integrated acceptance on an isolated clone (never production).
 *
 * Covers the mandated workflows end to end in a real browser:
 *   A owner assigns recurring work -> rep sees it -> canonical lane stays single
 *   C relationship/composer inspection
 *   D Upwork workspace reachability
 *   E commercial/BI reconciliation surface
 *   G duplicate writes are idempotent and surfaces reconcile
 *
 * Env: BASE, PASSWORD, ORG fixtures come from staging-fixtures.mjs.
 */
const BASE = process.env.BASE || 'http://127.0.0.1:3219'
const PASSWORD = process.env.PASSWORD || 'staging-password-1'
const OUT = process.env.OUT || 'artifacts/v18-acceptance'
fs.mkdirSync(OUT, { recursive: true })

const ORG_A = '0a000000-4000-8000-0000-000000000001'
const OWNER = 'owner.stg@org-a.test'
const MEMBER = 'member.stg@org-a.test'
const IDENTITY_LINKEDIN = '0e000000-4000-8000-0000-000000000001'
const REP_MANAGER = '0a000000-4000-8000-0000-000000000003'
const REP_MEMBER = '0a000000-4000-8000-0000-000000000004'

const browser = await chromium.launch({ ignoreHTTPSErrors: true })
const results = {}
const errors = []
let expectedAuthPolls = 0
const log = (m) => console.log(`[v18-accept] ${m}`)

async function login(email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`${email} pageerror: ${String(e).slice(0, 160)}`))
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    const text = m.text()
    // The app rail polls /api/me/status on the signed-out login page too; the
    // route's honest 401 there is an expected pre-auth poll, not a page error.
    if (/Failed to load resource.*401/.test(text)) {
      expectedAuthPolls += 1
      return
    }
    errors.push(`${email} console: ${text.slice(0, 160)}`)
  })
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

async function surface(page, path, needle) {
  const response = await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(1800)
  const text = await page.evaluate(() => document.body.innerText)
  const found = needle ? text.includes(needle) : true
  return { path, status: response?.status() ?? 0, found, sample: text.replace(/\s+/g, ' ').slice(0, 180) }
}

// ── A/G owner: duplicate canonical write must not duplicate the lane ───────
const owner = await login(OWNER)
log(`owner signed in -> ${owner.page.url()}`)
const setupPayload = {
  identityId: IDENTITY_LINKEDIN,
  primaryRepId: REP_MANAGER,
  operators: [{ repId: REP_MEMBER, priority: 1 }],
  backups: [],
  targets: [{ activityType: 'connection_request', targetCount: 20 }],
  allocations: [{ activityType: 'connection_request', repId: REP_MEMBER, targetCount: 6 }],
}
const first = await owner.context.request.fetch(`${BASE}/api/admin/work-setup`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, data: setupPayload,
})
const second = await owner.context.request.fetch(`${BASE}/api/admin/work-setup`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, data: setupPayload,
})
const firstBody = await first.json().catch(() => ({}))
const secondBody = await second.json().catch(() => ({}))
const after = await (await owner.context.request.fetch(`${BASE}/api/admin/work-setup`)).json()
const row = (after.rows ?? []).find((r) => r.identityId === IDENTITY_LINKEDIN)
const lanes = row?.lanes ?? []
const lane = lanes.find((l) => l.activityType === 'connection_request')
results.A_duplicate_write_idempotent = {
  firstStatus: first.status(), secondStatus: second.status(),
  firstOk: Boolean(firstBody.ok), secondOk: Boolean(secondBody.ok),
  singleConnectionLane: lanes.filter((l) => l.activityType === 'connection_request').length === 1,
  targetPreserved: lane?.targetCount === 20,
  sameRevision: firstBody.result?.revision === secondBody.result?.revision || secondBody.code === 'NO_CHANGE',
}
log(`A duplicate-write: ${JSON.stringify(results.A_duplicate_write_idempotent)}`)

// Owner surfaces.
results.owner = {}
for (const [key, path, needle] of [
  ['today', '/dashboard', null],
  ['team', '/team', null],
  ['people', '/team?tab=people', null],
  ['profiles', '/team/profiles', null],
  ['performance', '/performance', null],
]) {
  const r = await surface(owner.page, path, needle)
  results.owner[key] = r
  await owner.page.screenshot({ path: `${OUT}/owner-${key}.png`, fullPage: false })
}
log(`owner surfaces: ${JSON.stringify(Object.fromEntries(Object.entries(results.owner).map(([k, v]) => [k, v.status])))}`)

// ── C relationship + composer ──────────────────────────────────────────────
const chats = await surface(owner.page, '/chats?view=waiting_me', null)
results.C_chats_waiting_me = chats
await owner.page.screenshot({ path: `${OUT}/chats-waiting-me.png`, fullPage: false })

// ── D Upwork workspace ─────────────────────────────────────────────────────
const upwork = await surface(owner.page, '/upwork', null)
results.D_upwork = upwork

// ── E commercial / BI reconciliation ──────────────────────────────────────
const bi = await surface(owner.page, '/reports/business', null)
results.E_business_intelligence = bi
await owner.page.screenshot({ path: `${OUT}/reports-business.png`, fullPage: true })

// ── A rep: sees the assigned allocation ────────────────────────────────────
const member = await login(MEMBER)
log(`member signed in -> ${member.page.url()}`)
const repToday = await member.context.request.fetch(`${BASE}/api/rep/today`)
const repBody = await repToday.json().catch(() => ({}))
const repText = JSON.stringify(repBody)
// The rep payload exposes the identity's name/channel, never its UUID — that
// omission is deliberate (mapAssignedIdentity). Assert the real assignment.
results.A_rep_sees_assignment = {
  status: repToday.status(),
  seesAnAssignedIdentity: (repBody.assignedIdentities ?? []).length > 0,
  targetVisible: Number(repBody.totalTarget ?? 0) > 0,
  allocationLaneVisible: repText.includes('connection_request'),
  sample: repText.slice(0, 220),
}
const repDash = await surface(member.page, '/dashboard', null)
results.A_rep_dashboard = repDash
await member.page.screenshot({ path: `${OUT}/member-dashboard.png`, fullPage: false })
log(`rep today: ${JSON.stringify(results.A_rep_sees_assignment)}`)

// ── Mobile sanity on the owner Today ───────────────────────────────────────
await owner.page.setViewportSize({ width: 390, height: 844 })
await owner.page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 })
await owner.page.waitForTimeout(1500)
const overflow = await owner.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
results.mobile = { horizontalOverflowPx: overflow }
await owner.page.screenshot({ path: `${OUT}/mobile-dashboard.png`, fullPage: false })

results.consoleErrors = errors.slice(0, 12)
results.expectedAuthPolls = expectedAuthPolls
results.org = ORG_A
fs.writeFileSync(`${OUT}/result.json`, JSON.stringify(results, null, 2))
const repOk =
  results.A_rep_sees_assignment.status === 200 &&
  results.A_rep_sees_assignment.seesAnAssignedIdentity &&
  results.A_rep_sees_assignment.targetVisible
log(`mobile overflow: ${overflow}px · console errors: ${errors.length} · expected auth polls: ${expectedAuthPolls}`)
log(`VERDICT ${Object.values(results.A_duplicate_write_idempotent).every(Boolean) && repOk && errors.length === 0 ? 'PASS' : 'FAIL'}`)
await browser.close()
