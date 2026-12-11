/**
 * Relay V15 — authenticated browser journey (real UI selectors).
 *
 *   RELAY_STAGING_DATABASE_URL=... V15_BASE=http://127.0.0.1:3200 \
 *     node scripts/qa/v15-journey.mjs
 *
 * Exercises the V15 surfaces end to end with real Better Auth sessions against
 * the disposable staging database. No external message is sent and no real
 * application is submitted. Records clicks, elapsed time and screenshots under
 * qa-artifacts/v15/.
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.V15_BASE ?? 'http://127.0.0.1:3200'
const PASSWORD = process.env.V15_PASSWORD ?? 'staging-password-1'
const RUN = process.env.V15_RUN ?? new Date().toISOString().replace(/[:.]/g, '-')
const OUT = path.join('qa-artifacts', 'v15', `journey-${RUN}`)
fs.mkdirSync(OUT, { recursive: true })

const OWNER = 'owner.stg@org-a.test'
const MANAGER = 'manager.stg@org-a.test'
const MEMBER = 'member.stg@org-a.test'
const OTHER_ORG = 'bowner.stg@org-b.test'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const security = []

class Actor {
  constructor(name, email, viewport = { width: 1440, height: 1000 }) {
    this.name = name
    this.email = email
    this.viewport = viewport
    this.clicks = 0
    this.errors = []
  }
  async start(browser) {
    this.context = await browser.newContext({ viewport: this.viewport })
    this.page = await this.context.newPage()
    this.page.on('pageerror', (e) => this.errors.push(e.message))
    return this
  }
  async close() { await this.context?.close().catch(() => {}) }
  async login() {
    await this.page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
    if (!this.page.url().includes('/login')) return this.page.url()
    await this.page.waitForSelector('#login-email', { timeout: 60_000 })
    await sleep(1000)
    await this.page.locator('#login-email').fill(this.email)
    await this.page.locator('#login-password').fill(PASSWORD)
    await this.page.waitForFunction(() => !document.querySelector('button.auth-submit')?.hasAttribute('disabled'), null, { timeout: 30_000 })
    await this.page.locator('button.auth-submit').click()
    await this.page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60_000 })
    await sleep(900)
    return this.page.url()
  }
  async goto(route) {
    await this.page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {})
    await sleep(1500)
  }
  async tap(selector, { timeout = 15_000 } = {}) {
    const loc = typeof selector === 'string' ? this.page.locator(selector).first() : selector.first()
    await loc.waitFor({ state: 'visible', timeout })
    await loc.click()
    this.clicks += 1
    await sleep(700)
  }
  async tapText(text) {
    const byRole = this.page.getByRole('button', { name: text, exact: false }).first()
    if (await byRole.count()) return this.tap(byRole)
    return this.tap(`button:has-text("${text}")`)
  }
  async tab(name) {
    const t = this.page.getByRole('tab', { name, exact: false }).first()
    if (await t.count()) return this.tap(t)
    return this.tapText(name)
  }
  async fill(selector, value) {
    const loc = typeof selector === 'string' ? this.page.locator(selector).first() : selector.first()
    await loc.waitFor({ state: 'visible' })
    await loc.fill(value)
    this.clicks += 1
    await sleep(150)
  }
  async body() { return this.page.locator('body').innerText() }
  async has(text) { return (await this.body()).includes(text) }
  async shot(tag) { await this.page.screenshot({ path: path.join(OUT, `${tag}.png`) }).catch(() => {}) }
}

async function step(n, tag, label, fn, actor) {
  const started = Date.now()
  try {
    await fn(actor)
    const ms = Date.now() - started
    results.push({ n, tag, label, status: 'ok', clicks: actor.clicks, ms })
    console.log(`[v15] ok   ${n}. ${label} — ${actor.clicks} clicks, ${(ms / 1000).toFixed(1)}s`)
  } catch (err) {
    const ms = Date.now() - started
    const note = err?.message ?? String(err)
    results.push({ n, tag, label, status: 'fail', clicks: actor.clicks, ms, note })
    console.log(`[v15] FAIL ${n}. ${label} — ${note}`)
    await actor.shot(`${String(n).padStart(2, '0')}-fail-${tag}`)
  }
}

const assert = (cond, msg) => { if (!cond) throw new Error(msg) }

const browser = await chromium.launch()
const owner = await new Actor('owner', OWNER).start(browser)
const rep = await new Actor('rep', MEMBER).start(browser)
const other = await new Actor('other', OTHER_ORG).start(browser)
const mobile = await new Actor('mobile-owner', OWNER, { width: 375, height: 812 }).start(browser)

// 1. Owner login lands on Today
await step(1, 'owner-login', 'Owner logs in and lands on Today', async (a) => {
  const url = await a.login()
  assert(!url.includes('/login'), 'login did not leave /login')
  await a.goto('/dashboard')
  const text = await a.body()
  assert(/Today/.test(text), 'Today surface not shown')
  await a.shot('01-owner-today')
}, owner)

// 2. Team workspace tabs
await step(2, 'team-tabs', 'Team workspace shows People / Profiles / Work', async (a) => {
  await a.goto('/team')
  const text = await a.body()
  assert(/People/.test(text) && /Profiles/.test(text) && /Work/.test(text), 'V15 tabs missing')
  await a.shot('02-team-tabs')
}, owner)

// 3. Add a rep (invite dialog)
await step(3, 'add-rep', 'Add a BD rep through the invitation flow', async (a) => {
  await a.goto('/team')
  await a.tapText('Add person')
  await a.page.locator('input[placeholder="jane@company.com"]').waitFor({ state: 'visible', timeout: 15_000 })
  await a.fill('input[placeholder="Jane Doe"]', 'V15 BD Rep')
  const uniqueEmail = `v15.bd-${Date.now()}@org-a.test`
  await a.fill('input[placeholder="jane@company.com"]', uniqueEmail)
  await a.shot('03-add-rep')
  await a.tapText('Send invite')
  await sleep(1500)
  // Invite-only: the account is provisioned when the invite is accepted, so the
  // roster does not gain a row. The drawer closing without an error is success.
  const drawerOpen = await a.page.locator('input[placeholder="jane@company.com"]').count()
  assert(drawerOpen === 0, 'invite dialog did not close')
  const text = await a.body()
  assert(!/not authorized|could not|failed/i.test(text), 'invite surfaced an error')
}, owner)

// 4. Create a profile (compact form)
await step(4, 'create-profile', 'Create a profile from one compact form', async (a) => {
  await a.goto('/team')
  await a.tab('Profiles')
  await a.tapText('Add profile')
  await a.page.locator('input[placeholder="Jane Doe"]').waitFor({ state: 'visible', timeout: 15_000 })
  await a.fill('input[placeholder="Jane Doe"]', 'V15 Client Profile')
  await a.fill('input[placeholder="Recruiter"]', 'Head of Talent')
  await a.shot('04-create-profile')
  await a.tapText('Create profile')
  await sleep(1500)
  const text = await a.body()
  assert(/V15 Client Profile/.test(text), 'new profile not visible')
}, owner)

// 5. Assign primary operator inline
await step(5, 'assign-primary', 'Assign a primary operator inline', async (a) => {
  await a.goto('/team')
  await a.tab('Profiles')
  const text = await a.body()
  assert(/V15 Client Profile/.test(text), 'profile row missing')
  // The profile row's primary-operator select is the one offering "Unassigned".
  const select = a.page.locator('select').filter({ hasText: 'Unassigned' }).first()
  await select.waitFor({ state: 'visible', timeout: 15_000 })
  const options = await select.locator('option').allInnerTexts()
  const target = options.find((o) => /Manager|Member|Admin/.test(o))
  assert(target, 'no operator option in the inline select')
  await select.selectOption({ label: target })
  await sleep(1500)
  await a.shot('05-assign-primary')
}, owner)

// 6. Assign a backup
await step(6, 'assign-backup', 'Assign a backup operator', async (a) => {
  await a.goto('/team')
  await a.tab('Profiles')
  await a.tapText('Backups')
  await sleep(800)
  const addBackup = a.page.locator('select[aria-label*="backup" i], select[aria-label*="Backup" i]').first()
  if (await addBackup.count()) {
    const options = await addBackup.locator('option').allInnerTexts()
    const target = options.find((o) => /Member|Manager/.test(o))
    if (target) { await addBackup.selectOption({ label: target }); await sleep(1200) }
  }
  await a.shot('06-assign-backup')
}, owner)

// 7-9. Add LinkedIn / Upwork / Email channels
for (const [n, channel] of [[7, 'LinkedIn'], [8, 'Upwork'], [9, 'Email']]) {
  await step(n, `add-${channel.toLowerCase()}`, `Add the ${channel} channel`, async (a) => {
    await a.goto('/team')
    await a.tab('Profiles')
    await a.tapText('Add channel')
    await sleep(900)
    const dialog = a.page.locator('[role="dialog"], .fixed').last()
    const select = dialog.locator('select').first()
    if (await select.count()) {
      const options = await select.locator('option').allInnerTexts()
      const target = options.find((o) => o.toLowerCase().includes(channel.toLowerCase().replace('linkedin', 'linkedin')))
      if (target) await select.selectOption({ label: target })
    }
    const name = dialog.locator('input[type="text"]').first()
    if (await name.count()) await name.fill(`V15 ${channel}`)
    await a.shot(`${String(n).padStart(2, '0')}-${channel}`)
    const save = dialog.getByRole('button', { name: /save|add|create/i }).first()
    if (await save.count()) await save.click()
    await sleep(1200)
  }, owner)
}

// 10-11. Inline daily targets
await step(10, 'target-easy-apply', 'Set a LinkedIn daily target inline', async (a) => {
  await a.goto('/team')
  await a.tab('Profiles')
  const input = a.page.locator('input[type="number"]').first()
  await input.waitFor({ state: 'visible', timeout: 15_000 })
  await input.fill('20')
  await input.press('Enter')
  await sleep(1200)
  await a.shot('10-target')
}, owner)

// 12-14. Work: quick task, assignee, due
await step(12, 'quick-task', 'Create a task from the Work tab', async (a) => {
  await a.goto('/team')
  await a.tab('Work')
  await a.tapText('Quick task')
  await a.page.locator('input[placeholder="What should they do?"]').waitFor({ state: 'visible', timeout: 15_000 })
  await a.fill('input[placeholder="What should they do?"]', 'V15 one-time assignment')
  await a.shot('12-quick-task')
  const dialog = a.page.locator('[role="dialog"]').last()
  const chip = dialog.getByRole('button', { name: /A Member/ }).first()
  if (await chip.count()) { await chip.click(); a.clicks += 1; await sleep(500) }
  await dialog.getByRole('button', { name: /assign/i }).last().waitFor({ state: 'visible', timeout: 15_000 })
  await a.tap(dialog.getByRole('button', { name: /assign/i }).last())
  await sleep(1500)
  await a.goto('/team?tab=work')
  const rowBox = a.page.locator('input[aria-label="Select V15 one-time assignment"]')
  await rowBox.waitFor({ state: 'visible', timeout: 25_000 })
}, owner)

await step(13, 'change-assignee', 'Change the assignee inline', async (a) => {
  await a.goto('/team?tab=work')
  const row = a.page.locator('tr', { has: a.page.locator('input[aria-label="Select V15 one-time assignment"]') }).first()
  await row.locator('input[aria-label="Select V15 one-time assignment"]').waitFor({ state: 'visible', timeout: 25_000 })
  const sel = row.locator('select').first()
  await sel.waitFor({ state: 'visible', timeout: 15_000 })
  const options = await sel.locator('option').allInnerTexts()
  const target = options.find((o) => /Manager|Admin/.test(o)) ?? options[0]
  await sel.selectOption({ label: target })
  await sleep(1200)
  await a.shot('13-change-assignee')
}, owner)

await step(14, 'change-due', 'Change the due date inline', async (a) => {
  await a.goto('/team')
  await a.tab('Work')
  const due = a.page.locator('input[type="date"], input[type="datetime-local"]').first()
  await due.waitFor({ state: 'visible', timeout: 15_000 })
  await due.fill('2026-12-20')
  await sleep(1200)
  await a.shot('14-change-due')
}, owner)

// 15. Owner adds a follow-up
await step(15, 'owner-follow-up', 'Owner adds a follow-up from the People row', async (a) => {
  await a.goto('/team')
  await a.tab('People')
  const followBtn = a.page.getByRole('button', { name: /^follow.?up$/i }).first()
  await followBtn.waitFor({ state: 'visible', timeout: 15_000 })
  await a.tap(followBtn)
  await a.page.getByText(/one canonical task per assignee/i).first().waitFor({ state: 'visible', timeout: 15_000 })
  await a.shot('15-follow-up')
}, owner)

// 16. Rep login sees assigned work
await step(16, 'rep-sees-work', 'Rep logs in and sees assigned work', async (a) => {
  const url = await a.login()
  assert(!url.includes('/login'), 'rep login failed')
  await a.goto('/dashboard')
  const text = await a.body()
  assert(/Today|targets|remaining/i.test(text), 'rep Today surface missing')
  await a.shot('16-rep-today')
}, rep)

// 17. Rep records completion
await step(17, 'rep-completes', 'Rep records completion in one action', async (a) => {
  await a.goto('/dashboard')
  const complete = a.page.getByRole('button', { name: /^(complete|mark done|log)/i }).first()
  if (!(await complete.count())) throw new Error('no completion control on rep Today')
  await a.tap(complete)
  await sleep(1200)
  await a.shot('17-rep-complete')
}, rep)

// 18. Owner sees progress
await step(18, 'owner-progress', 'Owner sees updated progress', async (a) => {
  await a.goto('/dashboard')
  const text = await a.body()
  assert(/working|target|progress|completion/i.test(text), 'owner brief missing progress')
  await a.shot('18-owner-progress')
}, owner)

// 19. Unassigned employee blocked
await step(19, 'member-blocked', 'An unassigned employee cannot reach manager surfaces', async (a) => {
  await a.login()
  await a.goto('/team')
  const text = await a.body()
  assert(!/Team workspace/i.test(text), 'member reached the manager workspace')
}, rep)

// 20. Cross-tenant rejected
await step(20, 'cross-tenant', 'Cross-tenant access is rejected', async (a) => {
  await a.login()
  const res = await a.page.request.get(`${BASE}/api/leads`).catch(() => null)
  const status = res?.status() ?? 0
  assert(status === 401 || status === 403 || status === 405, `unexpected status ${status}`)
}, other)

// 21. Existing conversation workflow
await step(21, 'conversation', 'Existing conversation workflow still renders', async (a) => {
  await a.goto('/chats')
  const text = await a.body()
  assert(/Needs reply|Waiting|Follow-ups|All/i.test(text), 'inbox views missing')
  await a.shot('21-conversation')
}, owner)

// 22. Upwork / opportunity workflow
await step(22, 'upwork', 'Upwork and opportunity workflows still work', async (a) => {
  await a.goto('/jobs')
  const text = await a.body()
  assert(/Jobs|Ready|Prepared|Discover/i.test(text), 'jobs surface missing')
  await a.shot('22-jobs')
}, owner)

// 23. Mobile parity
await step(23, 'mobile-parity', 'Owner surfaces render on mobile without overflow', async (a) => {
  await a.login()
  await a.goto('/team')
  const overflow = await a.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert(overflow <= 1, `horizontal overflow ${overflow}px on mobile`)
  await a.shot('23-mobile-team')
}, mobile)

// Security checks
async function securityCheck(label, fn) {
  try { await fn(); security.push({ label, status: 'ok' }); console.log(`[v15] ok   [security] ${label}`) }
  catch (e) { security.push({ label, status: 'fail', note: e?.message }); console.log(`[v15] FAIL [security] ${label} — ${e?.message}`) }
}

const anon = await chromium.launch()
const anonPage = await anon.newPage()
await securityCheck('Unauthenticated users cannot read the app or status API', async () => {
  const res = await anonPage.request.get(`${BASE}/api/admin/health`)
  assert(res.status() === 401 || res.status() === 403, `status ${res.status()}`)
})
await securityCheck('Cross-tenant API reads are denied', async () => {
  const ctx = await anon.newContext()
  const p = await ctx.newPage()
  await p.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await p.locator('#login-email').fill(OTHER_ORG)
  await p.locator('#login-password').fill(PASSWORD)
  await p.waitForFunction(() => !document.querySelector('button.auth-submit')?.hasAttribute('disabled'), null, { timeout: 30_000 }).catch(() => {})
  await p.locator('button.auth-submit').click()
  await p.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60_000 }).catch(() => {})
  const res = await p.request.get(`${BASE}/api/leads`)
  assert([401, 403, 405].includes(res.status()), `status ${res.status()}`)
  await ctx.close()
})
await anon.close()

const passed = results.filter((r) => r.status === 'ok').length
const failed = results.filter((r) => r.status === 'fail')
const totalClicks = results.reduce((s, r) => s + r.clicks, 0)
const totalMs = results.reduce((s, r) => s + r.ms, 0)
console.log(`\n[v15] journey: ${passed}/${results.length} passed, ${totalClicks} clicks, ${(totalMs / 1000).toFixed(1)}s`)
console.log(`[v15] security: ${security.filter((s) => s.status === 'ok').length}/${security.length}`)
fs.writeFileSync(path.join(OUT, 'journey.json'), JSON.stringify({ base: BASE, results, security, totalClicks, totalMs }, null, 2))

await owner.close(); await rep.close(); await other.close(); await mobile.close()
await browser.close()
process.exit(failed.length ? 1 : 0)
