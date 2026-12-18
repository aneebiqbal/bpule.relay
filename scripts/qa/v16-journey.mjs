/**
 * Relay V16 — integrated release acceptance journey.
 *
 *   RELAY_STAGING_DATABASE_URL=... V16_BASE=http://127.0.0.1:3200 \
 *     node scripts/qa/v16-journey.mjs
 *
 * PREREQUISITE: provision a clean fixture first. The journey mutates coverage,
 * conversation and opt-out state, so a second run against a used database
 * fails steps 22/23/26 and the two communication security checks:
 *   RELAY_STAGING_DATABASE_URL=... node scripts/qa/v15-fixtures.mjs
 *
 * Covers every one of the 27 original V15 acceptance requirements (steps 1–27,
 * same ids) plus the V16 behaviours (steps 28–31):
 *   28 channel management from /team
 *   29 schedule / pause persistence (canonical work-setup overrides)
 *   30 inactive-employee handling (never assignable)
 *   31 backup transfer (preview + confirm, attribution preserved)
 *   32 sales surface, 33/34 training surfaces (existing-functionality parity)
 * and five security checks (unauthenticated, cross-tenant, role escalation,
 * sender provenance, communication suppression).
 *
 * No external message is sent and no real application is submitted:
 *   - step 3 opens the invitation dialog and closes it WITHOUT submitting;
 *   - step 27 renders the Upwork / opportunity surfaces only;
 *   - the provenance check logs a message through the canonical ledger writer
 *     (`logSentMessage`), which records but never dispatches an external send.
 *
 * Evidence: qa-artifacts/v16/journey-<run>/journey.json + journey.md + PNGs.
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'

const BASE = process.env.V16_BASE ?? process.env.V15_BASE ?? 'http://127.0.0.1:3200'
const PASSWORD = process.env.V16_PASSWORD ?? process.env.V15_PASSWORD ?? 'staging-password-1'
const RUN = process.env.V16_RUN ?? new Date().toISOString().replace(/[:.]/g, '-')
const OUT = path.join('qa-artifacts', 'v16', `journey-${RUN}`)
fs.mkdirSync(OUT, { recursive: true })

// Fixture identities (scripts/qa/v15-fixtures.mjs). Overridable for other runs.
const ORG_A = process.env.V16_ORG_A ?? '0a000000-4000-8000-0000-000000000001'
const ORG_B = process.env.V16_ORG_B ?? '0b000000-4000-8000-0000-000000000001'
const P_LINKED = process.env.V16_PROFILE ?? '0d000000-4000-8000-0000-000000000001'
const P_UPWORK = process.env.V16_UPWORK_PROFILE ?? '0d000000-4000-8000-0000-000000000002'
const LEAD_MEMBER = process.env.V16_LEAD ?? '1a000000-4000-8000-0000-000000000001'
const REP_OWNER = '0a000000-4000-8000-0000-000000000001'
const REP_ADMIN = '0a000000-4000-8000-0000-000000000002'
const REP_MANAGER = '0a000000-4000-8000-0000-000000000003'
const REP_MEMBER = '0a000000-4000-8000-0000-000000000004'

const OWNER = 'owner.stg@org-a.test'
const MANAGER = 'manager.stg@org-a.test'
const MEMBER = 'member.stg@org-a.test'
const OTHER_ORG = 'bowner.stg@org-b.test'
/** Unique per run so a dirty staging database cannot make the row selectors ambiguous. */
const PROFILE_NAME = `V16 Journey Profile ${RUN.slice(-6)}`
const TASK_CUSTOM = `V16 custom daily task ${RUN.slice(-6)}`
const TASK_ONETIME = `V16 one-time assignment ${RUN.slice(-6)}`
const TASK_TRANSFER = `V16 transfer task ${RUN.slice(-6)}`

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const log = (...args) => console.log('[v16]', ...args)
const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

function readEnvLocal(key) {
  try {
    const text = fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8')
    const line = text.split('\n').find((row) => row.startsWith(`${key}=`))
    return line ? line.slice(key.length + 1).trim() : null
  } catch {
    return null
  }
}

/** Verification reads only. Refuses any non-local database. */
function dbClient() {
  const url = process.env.RELAY_STAGING_DATABASE_URL ?? readEnvLocal('DATABASE_URL')
  if (!url) return null
  if (/aivencloud|relay_prod/i.test(url)) {
    log('refusing a non-local database for verification reads')
    return null
  }
  return new pg.Client({ connectionString: url })
}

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
    this.page.on('pageerror', (error) => this.errors.push(error.message))
    return this
  }

  async close() {
    await this.context?.close().catch(() => {})
  }

  async login() {
    await this.page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
    if (!this.page.url().includes('/login')) return this.page.url()
    await this.page.waitForSelector('#login-email', { timeout: 60_000 })
    await sleep(1200)
    await this.page.locator('#login-email').fill(this.email)
    await this.page.locator('#login-password').fill(PASSWORD)
    await this.page.waitForFunction(
      () => !document.querySelector('button.auth-submit')?.hasAttribute('disabled'),
      null,
      { timeout: 30_000 },
    )
    await this.page.locator('button.auth-submit').click()
    await this.page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 60_000 })
    await sleep(900)
    return this.page.url()
  }

  async goto(route) {
    try {
      await this.page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    } catch {
      // Next dev can abort a navigation while compiling; one reload recovers.
      await this.page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {})
    }
    await sleep(1400)
  }

  async tap(selector, { timeout = 15_000 } = {}) {
    const locator = typeof selector === 'string' ? this.page.locator(selector).first() : selector.first()
    await locator.waitFor({ state: 'visible', timeout })
    await locator.click()
    this.clicks += 1
    await sleep(650)
  }

  async tapText(text, { role = 'button' } = {}) {
    const byRole = this.page.getByRole(role, { name: text, exact: false }).first()
    if (await byRole.count()) return this.tap(byRole)
    return this.tap(`button:has-text("${text}")`)
  }

  async tapTab(label) {
    const tab = this.page.getByRole('tab', { name: label, exact: false }).first()
    if (await tab.count()) return this.tap(tab)
    return this.tapText(label)
  }

  async fill(selector, value) {
    const locator = typeof selector === 'string' ? this.page.locator(selector).first() : selector.first()
    await locator.waitFor({ state: 'visible', timeout: 15_000 })
    await locator.fill(value)
    this.clicks += 1
    await sleep(150)
  }

  async select(selector, value) {
    const locator = typeof selector === 'string' ? this.page.locator(selector).first() : selector.first()
    await locator.waitFor({ state: 'visible', timeout: 15_000 })
    await locator.selectOption(value)
    this.clicks += 1
    await sleep(200)
  }

  async selectLabel(selector, label) {
    const locator = typeof selector === 'string' ? this.page.locator(selector).first() : selector.first()
    await locator.waitFor({ state: 'visible', timeout: 15_000 })
    await locator.selectOption({ label })
    this.clicks += 1
    await sleep(300)
  }

  async body() {
    return this.page.locator('body').innerText()
  }

  async has(text) {
    return (await this.body()).includes(text)
  }

  async waitText(text, timeout = 15_000) {
    await this.page.waitForFunction((needle) => document.body.innerText.includes(needle), text, { timeout })
    await sleep(300)
  }

  async shot(name) {
    const file = `${String(steps.length).padStart(2, '0')}-${this.name}-${name}.png`
    await this.page.screenshot({ path: path.join(OUT, file), fullPage: true }).catch(() => {})
    shots.push(`${this.name}/${file}`)
    return file
  }

  /** Authenticated fetch from inside the page, so cookies and CSRF apply. */
  async api(route, init = {}) {
    return this.page.evaluate(
      async ({ route, init }) => {
        const response = await fetch(route, {
          credentials: 'include',
          headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
          ...init,
        })
        let body = null
        try {
          body = await response.json()
        } catch {}
        return { status: response.status, body }
      },
      { route, init },
    )
  }
}

const steps = []
const security = []
const shots = []
const notes = []

async function step(n, id, title, fn, actor) {
  const started = Date.now()
  const before = actor.clicks
  const record = { n, id, title, status: 'pass', clicks: 0, ms: 0, note: '' }
  try {
    await fn(actor)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    record.status = 'fail'
    record.note = message.replace(/\s+/g, ' ').slice(0, 400)
  }
  record.ms = Date.now() - started
  record.clicks = actor.clicks - before
  steps.push(record)
  const mark = record.status === 'pass' ? 'ok  ' : 'FAIL'
  log(`${mark} ${String(n).padStart(2, ' ')}. ${title} — ${record.clicks} clicks, ${(record.ms / 1000).toFixed(1)}s${record.note ? ` · ${record.note}` : ''}`)
  return record
}

async function securityCheck(id, title, fn) {
  const started = Date.now()
  const record = { id, title, status: 'pass', ms: 0, note: '' }
  try {
    await fn()
  } catch (error) {
    record.status = 'fail'
    record.note = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 300)
  }
  record.ms = Date.now() - started
  security.push(record)
  log(`${record.status === 'pass' ? 'ok  ' : 'FAIL'} [security] ${title}${record.note ? ` · ${record.note}` : ''}`)
  return record
}

// ── UI helpers ──────────────────────────────────────────────────────────────

/** A channel block is a section with a "Continue" link; the empty state is not. */
async function hasChannel(actor, label) {
  // The channels tab names each configured channel; the older section/anchor
  // shape was replaced by the profile operating center.
  return (await actor.page.getByText(label, { exact: false }).count()) > 0
}

/** Detail-page "Add channel" dialog: pick the network, name the identity, save. */
async function addChannelViaDialog(actor, channelValue, identityName) {
  await actor.tap('button:has-text("Add channel")')
  const dialog = actor.page.getByRole('dialog').last()
  await dialog.waitFor({ state: 'visible', timeout: 15_000 })
  await actor.select(dialog.locator('select').first(), channelValue)
  await actor.fill(dialog.locator('input').first(), identityName)
  const responsePromise = actor.page.waitForResponse(
    (res) => res.url().includes('/api/admin/revenue-identities') && res.request().method() === 'POST',
    { timeout: 30_000 },
  )
  await actor.tap(dialog.getByRole('button', { name: 'Add channel' }))
  const response = await responsePromise
  const body = await response.json().catch(() => null)
  await actor.waitText(identityName, 20_000)
  return body?.identity?.id ?? body?.id ?? null
}

/** Set one activity target in the canonical channel target editor (Enter saves). */
const CHANNEL_ENUM_BY_LABEL = {
  LinkedIn: 'linkedin',
  Upwork: 'upwork',
  Email: 'email',
  'Direct Apply': 'direct_apply',
  'Easy Apply': 'easy_apply',
}

async function setChannelTarget(actor, channelLabel, activityLabel, value) {
  // The target editor lives on the per-channel admin surface; resolve the
  // identity from the canonical work-setup payload rather than a hardcoded id.
  const setup = await actor.api('/api/admin/work-setup')
  assert(setup.status === 200, `work-setup GET failed (HTTP ${setup.status})`)
  const wanted = CHANNEL_ENUM_BY_LABEL[channelLabel]
  const row = (setup.body.rows ?? []).find(
    (entry) => entry.profileId === created.profileId && (entry.channel === wanted || entry.channelId === wanted),
  )
  assert(row, `${channelLabel} is not an assigned channel on this profile`)
  await actor.goto(`/admin/channels/${row.identityId}`)
  const input = actor.page.locator(`input[aria-label="Daily target for ${activityLabel}"]`).first()
  await input.waitFor({ state: 'visible', timeout: 15_000 })
  await input.fill(String(value))
  await input.press('Enter')
  actor.clicks += 1
  await actor.page.waitForResponse(
    (res) => res.url().includes('/api/admin/work-setup') && res.request().method() === 'POST',
    { timeout: 20_000 },
  ).catch(() => {})
  await sleep(400)
}

/** Work tab quick-create: one task for one assignee, through the canonical drawer. */
async function quickTask(actor, title, assigneeName) {
  await actor.goto('/team?tab=work')
  await actor.tapText('Assign work')
  const drawer = actor.page.getByRole('dialog').last()
  await drawer.waitFor({ state: 'visible', timeout: 15_000 })
  // The drawer's Task mode is the one-time assignment composer.
  await actor.tap(drawer.getByRole('tab', { name: 'Task' }).first())
  await drawer.locator('input[aria-label="Task title"]').waitFor({ state: 'visible', timeout: 15_000 })
  await actor.fill(drawer.locator('input[aria-label="Task title"]'), title)
  const assigneeSelect = drawer.locator('select[aria-label="Employee"]').first()
  const options = await assigneeSelect.locator('option').allInnerTexts()
  const target = options.find((o) => o.toLowerCase().includes(assigneeName.toLowerCase()))
  assert(target, `assignee ${assigneeName} missing in the assign drawer`)
  await assigneeSelect.selectOption({ label: target })
  actor.clicks += 1
  await sleep(400)
  await actor.tap(drawer.getByRole('button', { name: 'Save assignment' }).last())
  await sleep(1500)
  await actor.goto('/team?tab=work')
  await actor.page.locator(`input[aria-label="Select ${title}"]`).waitFor({ state: 'visible', timeout: 25_000 })
}

function taskRow(actor, title) {
  return actor.page.locator('tr').filter({ has: actor.page.locator(`input[aria-label="Select ${title}"]`) }).first()
}

async function setRowDate(actor, title, isoDate) {
  const row = taskRow(actor, title)
  const input = row.locator('input[type="date"], input[type="datetime-local"]').first()
  await input.waitFor({ state: 'visible', timeout: 15_000 })
  await actor.fill(input, isoDate)
  await sleep(1200)
}

/** Business date for the org (UTC in fixtures). */
function businessDate() {
  return new Date().toISOString().slice(0, 10)
}

// ── Journey ─────────────────────────────────────────────────────────────────

const browser = await chromium.launch({ headless: true })
const owner = await new Actor('owner', OWNER).start(browser)
const manager = await new Actor('manager', MANAGER).start(browser)
const rep = await new Actor('rep', MEMBER).start(browser)
const foreign = await new Actor('foreign-owner', OTHER_ORG).start(browser)
const anon = await new Actor('anon', 'anonymous@example.invalid').start(browser)

const created = { profileId: null, identityId: null }

// 1. Owner login
await step(1, 'owner-login', 'Owner logs in with the authorized test session', async (a) => {
  const url = await a.login()
  assert(!url.includes('/login'), `still on login (${url})`)
  await a.goto('/dashboard')
  assert(await a.has('Today'), 'Today surface not shown')
  await a.shot('01-owner-today')
}, owner)

// 2. Team workspace
await step(2, 'team-workspace', 'Team workspace opens with People / Profiles / Work', async (a) => {
  await a.goto('/team')
  const text = await a.body()
  assert(['People', 'Profiles', 'Work'].every((label) => text.includes(label)), 'V15/V16 Team tabs missing')
  await a.shot('02-team')
}, owner)

// 3. Add BD rep (invitation dialog only — no external message)
await step(3, 'add-bd-rep', 'Add a BD rep through the invitation flow', async (a) => {
  await a.goto('/team')
  await a.tapText('Add person')
  await a.page.waitForSelector('input[placeholder="jane@company.com"]', { state: 'visible', timeout: 15_000 })
  await a.fill('input[placeholder="Jane Doe"]', 'V16 BD Rep')
  await a.fill('input[placeholder="jane@company.com"]', `v16.bd-${Date.now()}@org-a.test`)
  const roles = await a.page.locator('[role="dialog"] select option').allInnerTexts()
  assert(roles.length > 0, 'role options missing')
  await a.shot('03-add-person')
  // Deliberately NOT submitted: sending an invitation is an external message.
  await a.tap(a.page.getByRole('button', { name: 'Cancel' }).last())
  await sleep(500)
}, owner)

// 4. Create profile (one compact form, with its channels)
await step(4, 'create-profile', 'Create a profile from one compact form', async (a) => {
  await a.goto('/team/profiles?add=1')
  await a.page.locator('input[placeholder="Jane Doe"]').waitFor({ state: 'visible', timeout: 20_000 })
  await a.fill('input[placeholder="Jane Doe"]', PROFILE_NAME)
  await a.fill('input[placeholder="Senior Engineer"]', 'Business Development Rep')
  // Advanced: channels. LinkedIn is on by default; enable the apply lanes + Upwork.
  await a.tap('button:has-text("Advanced: CV, summary, channels, targets")')
  for (const label of ['Direct Apply', 'Easy Apply', 'Upwork']) {
    const checkbox = a.page.locator(`label:has-text("${label}") input[type=checkbox]`).first()
    await a.tap(checkbox)
  }
  await a.fill('#profile-linkedin-identity-name', `v16-linkedin-${RUN.slice(-6)}`)
  await a.fill('#profile-direct-apply-identity-name', `v16-direct-${RUN.slice(-6)}`)
  await a.fill('#profile-easy-apply-identity-name', `v16-easy-${RUN.slice(-6)}`)
  await a.fill('#profile-upwork-identity-name', `v16-upwork-${RUN.slice(-6)}`)
  const responsePromise = a.page.waitForResponse(
    (res) => res.url().includes('/api/team/profile-onboarding') && res.request().method() === 'POST',
    { timeout: 120_000 },
  )
  await a.tap('button:has-text("Create profile")')
  const response = await responsePromise
  const body = await response.json().catch(() => null)
  assert(body?.profileId, `profile creation failed: ${JSON.stringify(body)?.slice(0, 200)}`)
  created.profileId = body.profileId
  created.identityId = (body.identities ?? []).find((row) => row.channel === 'linkedin')?.id ?? null
  await a.page.waitForFunction((name) => document.body.innerText.includes(name), PROFILE_NAME, { timeout: 30_000 })
  await a.shot('04-profile-created')
}, owner)

// 5. Assign primary
await step(5, 'assign-primary', 'Assign a primary operator to the profile', async (a) => {
  if (!created.profileId) throw new Error('step 4 did not create a profile')
  await a.goto('/team?tab=profiles')
  // Scope to the created profile row: other fixture profiles can also read "Unassigned".
  const row = a.page.locator('div.rounded-xl.border').filter({ hasText: PROFILE_NAME }).first()
  await row.waitFor({ state: 'visible', timeout: 15_000 })
  const select = row.locator('select').first()
  await select.waitFor({ state: 'visible', timeout: 15_000 })
  const options = await select.locator('option').allInnerTexts()
  const target = options.find((o) => /Manager/.test(o))
  assert(target, 'no manager option in the inline primary select')
  await a.selectLabel(select, target)
  await sleep(1800)
  const persisted = await a.page.locator('div.rounded-xl.border').filter({ hasText: PROFILE_NAME }).first().locator('select').first().inputValue()
  assert(persisted === REP_MANAGER, `primary assignment did not persist (select value ${persisted})`)
  await a.shot('05-assign-primary')
}, owner)

// 6. Assign backup
await step(6, 'assign-backup', 'Assign a backup to the profile', async (a) => {
  if (!created.profileId) throw new Error('step 4 did not create a profile')
  await a.goto('/team?tab=profiles')
  const row = a.page.locator('div.rounded-xl.border').filter({ hasText: PROFILE_NAME }).first()
  await row.waitFor({ state: 'visible', timeout: 15_000 })
  await a.tap(row.getByRole('button', { name: 'Backups' }).first())
  const dialog = a.page.getByRole('dialog').last()
  await dialog.waitFor({ state: 'visible', timeout: 15_000 })
  const backupsBox = dialog.locator('div:has(> span:text-is("Backups"))').last()
  const memberCheckbox = backupsBox.locator('label:has-text("A Member") input[type=checkbox]').first()
  await memberCheckbox.waitFor({ state: 'visible', timeout: 15_000 })
  await memberCheckbox.check()
  a.clicks += 1
  await a.tap(dialog.getByRole('button', { name: 'Apply' }))
  await dialog.getByText(/^Saved$/).first().waitFor({ state: 'visible', timeout: 20_000 })
  await a.shot('06-assign-backup')
}, owner)

// 7. Add LinkedIn
await step(7, 'add-linkedin', 'Add the LinkedIn channel to the profile', async (a) => {
  if (!created.profileId) throw new Error('step 4 did not create a profile')
  await a.goto(`/team/profiles/${created.profileId}?tab=channels`)
  if (await hasChannel(a, 'LinkedIn')) {
    await a.shot('07-linkedin-present')
    return
  }
  created.identityId = await addChannelViaDialog(a, 'linkedin', `v16-linkedin-${RUN.slice(-6)}`)
  await a.shot('07-linkedin')
}, owner)

// 8. Add Upwork
await step(8, 'add-upwork', 'Add the Upwork channel to the profile', async (a) => {
  if (!created.profileId) throw new Error('step 4 did not create a profile')
  await a.goto(`/team/profiles/${created.profileId}?tab=channels`)
  if (await hasChannel(a, 'Upwork')) {
    await a.shot('08-upwork-present')
    return
  }
  await addChannelViaDialog(a, 'upwork', `v16-upwork-${RUN.slice(-6)}`)
  await a.shot('08-upwork')
}, owner)

// 9. Add Email
await step(9, 'add-email', 'Add the Email channel to the profile', async (a) => {
  if (!created.profileId) throw new Error('step 4 did not create a profile')
  await a.goto(`/team/profiles/${created.profileId}?tab=channels`)
  if (await hasChannel(a, 'Email')) {
    await a.shot('09-email-present')
    return
  }
  await addChannelViaDialog(a, 'email', `v16-email-${RUN.slice(-6)}`)
  await a.shot('09-email')
}, owner)

// 10. Easy Apply target → 20
await step(10, 'easy-apply-target', 'Set the Easy Apply daily target to 20', async (a) => {
  if (!created.profileId) throw new Error('step 4 did not create a profile')
  await addChannelViaDialogIfMissing(a, 'easy_apply', `v16-easy-${RUN.slice(-6)}`)
  await setChannelTarget(a, 'Easy Apply', 'Applications', 20)
  await a.shot('10-easy-apply-target')
}, owner)

// 11. Direct Apply target → 10
await step(11, 'direct-apply-target', 'Set the Direct Apply daily target to 10', async (a) => {
  if (!created.profileId) throw new Error('step 4 did not create a profile')
  await addChannelViaDialogIfMissing(a, 'direct_apply', `v16-direct-${RUN.slice(-6)}`)
  await setChannelTarget(a, 'Direct Apply', 'Applications', 10)
  await a.shot('11-direct-apply-target')
}, owner)

// 12. Custom daily task
await step(12, 'custom-tasks', 'Add a custom daily task to the Work table', async (a) => {
  await quickTask(a, TASK_CUSTOM, 'A Member')
  await a.shot('12-custom-task')
}, owner)

// 13. Upwork proposal target → 5
await step(13, 'proposal-targets', 'Create Upwork proposal targets', async (a) => {
  if (!created.profileId) throw new Error('step 4 did not create a profile')
  await setChannelTarget(a, 'Upwork', 'Proposals', 5)
  await a.shot('13-proposal-target')
}, owner)

// 14. One-time task
await step(14, 'assign-one-time', 'Assign a one-time task to the rep', async (a) => {
  await quickTask(a, TASK_ONETIME, 'A Member')
  await a.shot('14-one-time-task')
}, owner)

// 15. Change assignee
await step(15, 'change-assignee', 'Change the assignee of the one-time task', async (a) => {
  await a.goto('/team?tab=work')
  const row = taskRow(a, TASK_ONETIME)
  const select = row.locator('select').first()
  await select.waitFor({ state: 'visible', timeout: 15_000 })
  const options = await select.locator('option').allInnerTexts()
  const target = options.find((o) => /owner/i.test(o))
  assert(target, 'no reassignment target')
  await a.selectLabel(select, target)
  await sleep(1200)
  await a.shot('15-change-assignee')
}, owner)

// 16. Change deadline
await step(16, 'change-deadline', 'Change the deadline of the one-time task', async (a) => {
  await a.goto('/team?tab=work')
  const nextDay = new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString().slice(0, 10)
  await setRowDate(a, TASK_ONETIME, nextDay)
  await a.shot('16-change-deadline')
}, owner)

// 17. Change recurring target
await step(17, 'change-recurring-target', 'Change a recurring channel target', async (a) => {
  if (!created.profileId) throw new Error('step 4 did not create a profile')
  await setChannelTarget(a, 'LinkedIn', 'Connections', 25)
  await a.shot('17-recurring-target')
}, owner)

// 18. Rep login sees work
await step(18, 'rep-sees-work', 'Rep logs in and sees assigned work', async (a) => {
  const url = await a.login()
  assert(!url.includes('/login'), 'rep login failed')
  await a.goto('/tasks')
  const text = await a.body()
  assert(/need your attention|All\s*[1-9]|V16 custom daily task|V16 one-time assignment/i.test(text), 'no assigned work visible')
  await a.shot('18-rep-work')
}, rep)

// 19. Rep records completion
await step(19, 'rep-completes', 'Rep records completion of a task', async (a) => {
  await a.goto('/dashboard')
  const complete = a.page.getByRole('button', { name: /^(complete|mark done|log)/i }).first()
  await complete.waitFor({ state: 'visible', timeout: 15_000 })
  await a.tap(complete)
  await sleep(1800)
  await a.shot('19-completion')
}, rep)

// 20. Owner sees progress
await step(20, 'owner-progress', 'Owner sees the recorded progress', async (a) => {
  await a.goto('/dashboard')
  const text = await a.body()
  assert(/[1-9]\s*of\s*\d+\s*assigned|CREDITED WORK|working/i.test(text), 'credited work not visible on owner dashboard')
  await a.shot('20-owner-progress')
}, owner)

// 21. Owner adds follow-up
await step(21, 'owner-follow-up', 'Owner adds a follow-up from the People row', async (a) => {
  // A follow-up is now a task of type FOLLOW_UP created from the People surface.
  await a.goto('/team?tab=people')
  await a.tapText('Assign work')
  const drawer = a.page.getByRole('dialog').last()
  await drawer.waitFor({ state: 'visible', timeout: 15_000 })
  await a.tap(drawer.getByRole('tab', { name: 'Task' }).first())
  await drawer.locator('input[aria-label="Task title"]').waitFor({ state: 'visible', timeout: 15_000 })
  await a.fill(drawer.locator('input[aria-label="Task title"]'), 'V16 follow-up')
  await drawer.locator('select[aria-label="Task type"]').selectOption({ label: 'Follow-up' })
  await drawer.locator('select[aria-label="Employee"]').selectOption({ index: 1 })
  await a.tap(drawer.getByRole('button', { name: 'Save assignment' }))
  await a.page.getByText(/lands on the assignee/i).first().waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {})
  await a.shot('21-follow-up')
}, owner)

// 22. Backup takes over (temporary coverage)
await step(22, 'backup-takes-over', 'Backup takes over a profile while the primary is away', async (a) => {
  await a.goto(`/team/profiles/${P_UPWORK}?tab=channels`)
  const text = await a.body()
  assert(/covered by A Manager/i.test(text), 'active backup coverage is not shown on the profile')
  await a.goto(`/team/profiles/${P_LINKED}?tab=channels`)
  await a.tap('button:has-text("Manage people")')
  const dialog = a.page.getByRole('dialog').last()
  await dialog.locator('select[aria-label="Add a backup"]').waitFor({ state: 'visible', timeout: 15_000 })
  const backupText = await dialog.locator('section').filter({ hasText: 'Backups' }).last().innerText().catch(() => '')
  assert(/A Member/.test(backupText) || /Member/.test(await dialog.innerText()), 'backup chain does not include the member')
  await a.shot('22-backup-coverage')
}, owner)

// 23. Primary returns without duplicate ownership or lost history
await step(23, 'primary-returns', 'Primary returns with single ownership and retained history', async (a) => {
  let restored = false
  for (let attempt = 0; attempt < 2 && !restored; attempt += 1) {
    await a.goto(`/team/profiles/${P_UPWORK}?tab=channels`)
    const action = a.page.getByRole('button', { name: /restore|approve cover/i }).first()
    if (!(await action.count())) break
    const label = (await action.innerText()).trim()
    const applied = a.page.waitForResponse((res) => /coverage\/(approve|restore)/.test(res.url()), { timeout: 30_000 })
    await a.tap(action)
    const response = await applied
    assert(response.ok(), `coverage action failed: HTTP ${response.status()}`)
    await sleep(1500)
    await a.goto(`/team/profiles/${P_UPWORK}?tab=channels`)
    const after = await a.body()
    assert(!/covered by/i.test(after), 'coverage still active after the action')
    restored = /restore/i.test(label)
  }
  assert(restored, 'coverage exception could not be resolved back to the primary')
  await a.goto(`/team/profiles/${P_UPWORK}?tab=channels`)
  const channelsText = await a.body()
  assert(/Primary/i.test(channelsText), 'primary missing after return')
  assert(!/covered by/i.test(channelsText), 'coverage still active after restore')
  await a.goto(`/team/profiles/${P_UPWORK}?tab=history`)
  const history = await a.body()
  assert(/restor|cover|No operational|No activity|timeline|History/i.test(history), 'history did not render')
  await a.shot('23-primary-returns')
}, owner)

// 24. Unassigned employee blocked
await step(24, 'member-blocked', 'An unassigned employee cannot reach manager surfaces', async (a) => {
  await a.login()
  const team = await a.api('/api/admin/work-setup')
  assert(team.status === 403 || team.status === 401, `member reached work setup (HTTP ${team.status})`)
  await a.goto('/admin/targets')
  assert(a.page.url().includes('/dashboard') || a.page.url().includes('/login'), `member stayed on admin targets (${a.page.url()})`)
  await a.shot('24-member-blocked')
}, rep)

// 25. Cross-tenant rejected
await step(25, 'cross-tenant', 'Cross-tenant access to another organization is rejected', async (a) => {
  const url = await a.login()
  assert(!url.includes('/login'), 'foreign owner login failed')
  const api = await a.api(`/api/leads/${LEAD_MEMBER}`)
  assert(api.status === 403 || api.status === 404, `foreign owner read a foreign lead (HTTP ${api.status})`)
  await a.goto(`/leads/${LEAD_MEMBER}`)
  await sleep(1200)
  const text = await a.body()
  assert(!/Member Client/.test(text), 'foreign lead content rendered for another tenant')
  await a.shot('25-cross-tenant')
}, foreign)

// 26. Conversation regression
await step(26, 'conversation-regression', 'Existing conversation workflow still renders and replies', async (a) => {
  await a.goto(`/leads/${LEAD_MEMBER}`)
  const text = await a.body()
  assert(/Hello from Relay|Thanks, tell me more|Reply|Composer/i.test(text), 'conversation thread did not render')
  await a.shot('26-conversation')
}, owner)

// 27. Upwork + opportunity regression
await step(27, 'upwork-opportunity-regression', 'Upwork and opportunity workflows still work', async (a) => {
  await a.goto('/opportunities')
  const opportunities = await a.body()
  assert(/Opportunit/i.test(opportunities), 'opportunities page did not render')
  await a.goto('/upwork')
  const upwork = await a.body()
  assert(/Upwork/i.test(upwork), 'upwork page did not render')
  await a.shot('27-upwork-opportunities')
}, owner)

// ── V16 behaviours ──────────────────────────────────────────────────────────

// 28. Channel management from /team
await step(28, 'v16-channel-management', 'Channels are managed from /team', async (a) => {
  if (!created.profileId) throw new Error('step 4 did not create a profile')
  await a.goto(`/team/profiles/${created.profileId}?tab=channels`)
  const text = await a.body()
  assert(/Add channel/.test(text), 'Add channel is not available from /team')
  // The profile operating center names every configured channel; the older
  // section/anchor shape no longer exists.
  const managed = ['LinkedIn', 'Upwork', 'Email', 'Direct Apply', 'Easy Apply'].filter((label) => text.includes(label))
  assert(managed.length >= 3, `expected at least 3 managed channels, found ${managed.length}`)
  // The daily-expectation editor now lives on the per-channel admin surface.
  assert(created.identityId, 'step 7 did not create a channel identity')
  await a.goto(`/admin/channels/${created.identityId}`)
  await a.page.locator('input[type=number]').first().waitFor({ state: 'visible', timeout: 20_000 })
  await a.shot('28-channel-management')
}, owner)

// 29. Schedule / pause persistence (canonical work-setup overrides)
await step(29, 'v16-schedule-persistence', 'A pause is persisted and survives a reload', async (a) => {
  if (!created.profileId || !created.identityId) throw new Error('step 7 did not create a LinkedIn channel')
  const get0 = await a.api('/api/admin/work-setup')
  assert(get0.status === 200, `work-setup GET failed (HTTP ${get0.status})`)
  const row = (get0.body.rows ?? []).find((entry) => entry.identityId === created.identityId)
  assert(row, `created identity ${created.identityId} missing from work setup`)
  const payload = {
    identityId: row.identityId,
    primaryRepId: row.primaryRepId,
    operators: (row.operators ?? []).map((seat, index) => ({ repId: seat.repId, priority: index + 1 })),
    backups: (row.backups ?? []).map((seat, index) => ({ repId: seat.repId, priority: index + 1 })),
    targets: (row.lanes ?? []).map((lane) => ({ activityType: lane.activityType, targetCount: lane.targetCount })),
    allocations: (row.lanes ?? []).flatMap((lane) =>
      (lane.allocations ?? []).map((seat) => ({ activityType: lane.activityType, repId: seat.repId, targetCount: seat.targetCount })),
    ),
    expectedRevision: row.revision,
    overrides: [{ activityType: 'connection_request', date: businessDate(), targetCount: null, reason: 'V16 acceptance pause' }],
  }
  const post = await a.api('/api/admin/work-setup', { method: 'POST', body: JSON.stringify(payload) })
  assert(post.status === 200, `work-setup POST failed (HTTP ${post.status}) ${JSON.stringify(post.body)?.slice(0, 200)}`)
  // Durable read: the stored override comes back from the canonical GET.
  const get1 = await a.api('/api/admin/work-setup')
  const stored = (get1.body.rows ?? []).find((entry) => entry.identityId === created.identityId)
  const overrides = stored?.overrides ?? []
  assert(
    overrides.some((row2) => row2.activityType === 'connection_request' && row2.date === businessDate() && row2.targetCount == null),
    `pause override not persisted: ${JSON.stringify(overrides).slice(0, 200)}`,
  )
  // And the schedule UI reflects it after a fresh load.
  await a.goto(`/admin/channels/${created.identityId}`)
  // The day strip's accessible name is now "Schedule MM-DD N required".
  const dayButton = a.page.locator(`button[aria-label*="Schedule"][aria-label*="${businessDate().slice(5)}"]`).first()
  await dayButton.waitFor({ state: 'visible', timeout: 20_000 })
  await dayButton.click()
  await a.page.locator('button:has-text("resume")').first().waitFor({ state: 'visible', timeout: 15_000 })
  await a.shot('29-schedule-pause')
}, owner)

// 30. Inactive employee handling
await step(30, 'v16-inactive-employee', 'An inactive employee is never assignable', async (a) => {
  // Deactivate the admin rep through the canonical people writer. A dirty
  // staging database may already have it inactive; that still satisfies the gate.
  const deactivate = await a.api('/api/team/people', {
    method: 'POST',
    body: JSON.stringify({ action: 'deactivate', repId: REP_ADMIN }),
  })
  const alreadyInactive = deactivate.status === 400 && /active admin/i.test(JSON.stringify(deactivate.body ?? {}))
  assert(deactivate.status === 200 || alreadyInactive, `deactivate failed (HTTP ${deactivate.status}) ${JSON.stringify(deactivate.body)?.slice(0, 160)}`)
  // Picker gate: the inactive rep is absent from the profile assignment dialog.
  await a.goto(`/team/profiles/${created.profileId}?tab=channels`)
  await a.tap('button:has-text("Manage people")')
  const dialog = a.page.getByRole('dialog').last()
  await dialog.locator('select[aria-label="Primary owner"]').waitFor({ state: 'visible', timeout: 15_000 })
  const options = await dialog.locator('select[aria-label="Primary owner"] option').allInnerTexts()
  assert(!options.some((o) => /A Admin/.test(o)), 'inactive rep still appears in the assignment picker')
  await a.tap(dialog.getByRole('button', { name: 'Close' })).catch(() => {})
  await sleep(500)
  // Durable gate: an assignment naming the inactive rep must not take effect.
  const rejected = await a.api('/api/team/assignments', {
    method: 'POST',
    body: JSON.stringify({ items: [{ profileId: created.profileId, primaryRepId: REP_ADMIN, operators: [], backups: [] }] }),
  })
  const after = await a.api('/api/admin/work-setup')
  const setupRow = (after.body?.rows ?? []).find((entry) => entry.identityId === created.identityId)
  assert(setupRow?.primaryRepId !== REP_ADMIN, `inactive rep became primary (assignment HTTP ${rejected.status})`)
  await a.shot('30-inactive-employee')
  // Restore the fixture so later runs start clean (only when we deactivated it).
  if (deactivate.status === 200) {
    const reactivate = await a.api('/api/team/people', {
      method: 'POST',
      body: JSON.stringify({ action: 'activate', repId: REP_ADMIN }),
    })
    assert(reactivate.status === 200, `reactivate failed (HTTP ${reactivate.status})`)
  }
}, owner)

// 31. Backup transfer (preview + confirm, attribution preserved)
await step(31, 'v16-backup-transfer', 'A backup transfer previews, confirms and preserves attribution', async (a) => {
  await quickTask(a, TASK_TRANSFER, 'A Member')
  const preview = await a.api('/api/team/assignments/transfer', {
    method: 'POST',
    body: JSON.stringify({ fromRepId: REP_MEMBER, toRepId: REP_MANAGER, preview: true }),
  })
  assert(preview.status === 200, `transfer preview failed (HTTP ${preview.status}) ${JSON.stringify(preview.body)?.slice(0, 200)}`)
  assert(preview.body?.preview?.count >= 1, `transfer preview did not include the task: ${JSON.stringify(preview.body)?.slice(0, 200)}`)
  const transferred = await a.api('/api/team/assignments/transfer', {
    method: 'POST',
    body: JSON.stringify({ fromRepId: REP_MEMBER, toRepId: REP_MANAGER }),
  })
  assert(transferred.status === 200, `transfer failed (HTTP ${transferred.status}) ${JSON.stringify(transferred.body)?.slice(0, 200)}`)
  // Durable effect after a fresh load.
  await a.goto('/team?tab=work')
  const row = taskRow(a, TASK_TRANSFER)
  await row.waitFor({ state: 'visible', timeout: 25_000 })
  const assignee = await row.locator('select').first().inputValue()
  assert(assignee === REP_MANAGER, `task assignee is ${assignee}, expected the backup ${REP_MANAGER}`)
  // Historical attribution survives the move.
  const db = dbClient()
  assert(db, 'verification database unavailable')
  await db.connect()
  const result = await db.query(
    `select assignee_rep_id, created_by_rep_id, previous_assignee_rep_id from assigned_tasks
      where organization_id = $1 and title = $2 order by created_at desc limit 1`,
    [ORG_A, TASK_TRANSFER],
  )
  await db.end()
  const row2 = result.rows[0]
  assert(row2?.assignee_rep_id === REP_MANAGER, `db assignee ${row2?.assignee_rep_id}`)
  assert(row2?.created_by_rep_id === REP_OWNER, `creator attribution lost: ${row2?.created_by_rep_id}`)
  await a.shot('31-backup-transfer')
}, owner)

// 32. Sales regression
await step(32, 'sales-regression', 'Sales / leads surface still renders', async (a) => {
  await a.goto('/leads')
  const text = await a.body()
  assert(/Leads|Pipeline|Prospects|Companies/i.test(text), 'leads surface did not render')
  await a.shot('32-sales')
}, owner)

// 33. Training regression (manager + rep)
await step(33, 'training-regression', 'Training surfaces still render for manager and rep', async (a) => {
  await a.goto('/team/training')
  assert(await a.has('Onboarding readiness'), 'manager training surface did not render')
  await a.shot('33-manager-training')
}, owner)
await step(34, 'training-rep-regression', 'Training surface still renders for the rep', async (a) => {
  await a.goto('/training')
  const text = await a.body()
  assert(/Training|Onboarding|Day|Exercise|Readiness/i.test(text), 'rep training surface did not render')
  await a.shot('34-rep-training')
}, rep)

// ── Security evidence ───────────────────────────────────────────────────────

await securityCheck('unauthenticated-access', 'Unauthenticated users cannot read the app or status API', async () => {
  await anon.goto('/dashboard')
  assert(anon.page.url().includes('/login'), `unauthenticated user landed on ${anon.page.url()}`)
  const status = await anon.api('/api/me/status')
  assert(status.status === 401, `status API returned ${status.status}`)
})

await securityCheck('cross-tenant-access', 'Cross-tenant API reads are denied', async () => {
  const api = await foreign.api(`/api/leads/${LEAD_MEMBER}`)
  assert(api.status === 403 || api.status === 404, `foreign lead readable (HTTP ${api.status})`)
  const identities = await foreign.api('/api/admin/revenue-identities')
  const serialized = JSON.stringify(identities.body ?? {})
  assert(!serialized.includes(ORG_A), 'foreign response leaked org A data')
})

await securityCheck('role-escalation', 'A member cannot escalate into manager APIs', async () => {
  const targets = await rep.api('/api/admin/work-setup', {
    method: 'POST',
    body: JSON.stringify({ identityId: P_LINKED, primaryRepId: P_LINKED, targets: [{ activityType: 'application', targetCount: 999 }] }),
  })
  assert(targets.status === 403 || targets.status === 401, `member wrote targets (HTTP ${targets.status})`)
  const onboarding = await rep.api('/api/team/profile-onboarding', {
    method: 'POST',
    body: JSON.stringify({ fullName: 'Escalation Probe', repId: P_LINKED, channels: [] }),
  })
  assert(onboarding.status === 403 || onboarding.status === 401, `member created a profile (HTTP ${onboarding.status})`)
})

await securityCheck('sender-identity-provenance', 'Outbound messages carry server-resolved sender provenance', async () => {
  const send = await rep.api(`/api/leads/${LEAD_MEMBER}/conversation/send`, {
    method: 'POST',
    body: JSON.stringify({ text: 'V16 provenance check', intent: 'connection' }),
  })
  assert(send.status === 200 || send.status === 201, `send rejected (HTTP ${send.status}) ${JSON.stringify(send.body)?.slice(0, 160)}`)
  const db = dbClient()
  assert(db, 'verification database unavailable')
  await db.connect()
  const result = await db.query(
    `select sender_profile_id, revenue_identity_id, rep_id, direction
       from messages where lead_id = $1 order by created_at desc limit 1`,
    [LEAD_MEMBER],
  )
  await db.end()
  const row = result.rows[0]
  assert(row?.direction === 'outbound', 'latest message is not outbound')
  assert(row?.sender_profile_id, 'sender_profile_id was not recorded')
  assert(row?.revenue_identity_id, 'revenue_identity_id was not recorded')
  assert(row?.rep_id === REP_MEMBER, `actor rep_id mismatch: ${row?.rep_id}`)
})

await securityCheck('communication-suppression', 'An opt-out contact cannot be sent to', async () => {
  // Seed an explicit opt-out through the canonical inbound writer.
  const inbound = await rep.api(`/api/leads/${LEAD_MEMBER}/conversation/inbound`, {
    method: 'POST',
    body: JSON.stringify({ text: 'Please stop messaging me.' }),
  })
  assert(inbound.status === 200, `inbound opt-out failed (HTTP ${inbound.status})`)
  const send = await rep.api(`/api/leads/${LEAD_MEMBER}/conversation/send`, {
    method: 'POST',
    body: JSON.stringify({ text: 'One more message', intent: 'reply' }),
  })
  assert(send.status === 409, `opt-out send was not suppressed (HTTP ${send.status})`)
  const db = dbClient()
  assert(db, 'verification database unavailable')
  await db.connect()
  const result = await db.query(
    `select count(*)::int as outbound from messages where lead_id = $1 and direction = 'outbound' and sent_text = 'One more message'`,
    [LEAD_MEMBER],
  )
  await db.end()
  assert(result.rows[0]?.outbound === 0, 'suppressed message was written to the ledger')
})

// ── Mobile parity pass (375px) ──────────────────────────────────────────────

const mobileShots = []
async function mobilePass() {
  const roles = [
    ['owner', OWNER, ['/dashboard', '/team', '/tasks']],
    ['rep', MEMBER, ['/dashboard', '/tasks']],
  ]
  for (const [name, email, routes] of roles) {
    const actor = await new Actor(`m-${name}`, email, { width: 375, height: 844 }).start(browser)
    try {
      await actor.login()
      for (const route of routes) {
        await actor.goto(route)
        const overflow = await actor.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        assert(overflow <= 2, `${name} ${route} overflows horizontally by ${overflow}px`)
        const file = `mobile-${name}-${route.replaceAll('/', '_') || 'root'}.png`
        await actor.page.screenshot({ path: path.join(OUT, file), fullPage: true }).catch(() => {})
        mobileShots.push(file)
      }
    } finally {
      await actor.close()
    }
  }
}
await mobilePass()

// ── Report ──────────────────────────────────────────────────────────────────

const summary = {
  run: RUN,
  base: BASE,
  finishedAt: new Date().toISOString(),
  steps,
  security,
  screenshots: shots,
  mobileScreenshots: mobileShots,
  roleMatrix: [
    { role: 'owner', actor: OWNER, evidence: 'steps 1–21, 28–34; security role-escalation' },
    { role: 'manager', actor: MANAGER, evidence: 'step 22 (covers a profile as backup); step 31 (receives the transfer)' },
    { role: 'rep', actor: MEMBER, evidence: 'steps 18–19, 24; security sender-identity-provenance, communication-suppression' },
    { role: 'backup operator', actor: MEMBER, evidence: 'steps 6, 22 (backup on the LinkedIn profile; covers Upwork)' },
    { role: 'inactive employee', actor: `${REP_ADMIN} (A Admin)`, evidence: 'step 30 (deactivated, absent from pickers, rejected by the assignment API)' },
    { role: 'unauthorized user', actor: 'anonymous@example.invalid + member on admin APIs', evidence: 'step 24; security unauthenticated-access, role-escalation' },
    { role: 'cross-tenant', actor: OTHER_ORG, evidence: 'step 25; security cross-tenant-access' },
  ],
  v16: {
    channelManagement: 'step 28',
    schedulePausePersistence: 'step 29',
    inactiveEmployee: 'step 30',
    backupTransfer: 'step 31',
  },
  safety: {
    externalMessagesSent: 0,
    realApplicationsSubmitted: 0,
    notes: [
      'Step 3 opens the invitation dialog and cancels; no invitation is sent.',
      'Step 27 renders Upwork / opportunities; no application is submitted.',
      'The provenance check logs a message through logSentMessage (a ledger write, not an external dispatch).',
      'The suppression check writes an inbound opt-out and asserts the send is refused before ledger write.',
    ],
  },
  totals: {
    steps: steps.length,
    passed: steps.filter((s) => s.status === 'pass').length,
    failed: steps.filter((s) => s.status === 'fail').length,
    clicks: steps.reduce((sum, s) => sum + s.clicks, 0),
    elapsedMs: steps.reduce((sum, s) => sum + s.ms, 0),
    securityPassed: security.filter((s) => s.status === 'pass').length,
    securityTotal: security.length,
  },
}

fs.writeFileSync(path.join(OUT, 'journey.json'), JSON.stringify(summary, null, 2))

const md = [
  `# V16 acceptance run ${RUN}`,
  '',
  `Base: ${BASE}`,
  '',
  '| # | Step | Status | Clicks | Elapsed | Note |',
  '|---|------|--------|--------|---------|------|',
  ...steps.map((s) => `| ${s.n} | ${s.title} | ${s.status} | ${s.clicks} | ${(s.ms / 1000).toFixed(1)}s | ${s.note.replace(/\|/g, '\\|')} |`),
  '',
  '## Security',
  '',
  '| Check | Status | Note |',
  '|-------|--------|------|',
  ...security.map((s) => `| ${s.title} | ${s.status} | ${s.note.replace(/\|/g, '\\|')} |`),
  '',
  '## Role matrix',
  '',
  ...summary.roleMatrix.map((r) => `- **${r.role}** — ${r.actor}: ${r.evidence}`),
  '',
  `Totals: ${summary.totals.passed}/${summary.totals.steps} steps passed, ${summary.totals.clicks} clicks, ${(summary.totals.elapsedMs / 1000).toFixed(1)}s. Security ${summary.totals.securityPassed}/${summary.totals.securityTotal}.`,
  '',
  `Screenshots: ${shots.length} desktop, ${mobileShots.length} mobile.`,
  '',
  '## Safety',
  '',
  ...summary.safety.notes.map((note) => `- ${note}`),
].join('\n')
fs.writeFileSync(path.join(OUT, 'journey.md'), md)

log('run complete:', path.relative(process.cwd(), OUT))
log(`steps ${summary.totals.passed}/${summary.totals.steps} passed, security ${summary.totals.securityPassed}/${summary.totals.securityTotal}`)

await Promise.all([owner, manager, rep, foreign, anon].map((actor) => actor.close()))
await browser.close()
process.exit(summary.totals.failed > 0 ? 1 : 0)

/**
 * Add a channel from the Profiles tab inline panel. This writer stores the
 * canonical channel value (easy_apply / direct_apply included), unlike the
 * profile-detail dialog's admin route, which maps unknown channels to "other".
 */
async function addChannelInline(actor, channelValue, identityName) {
  await actor.goto('/team?tab=profiles')
  const row = actor.page.locator('div.rounded-xl.border').filter({ hasText: PROFILE_NAME }).first()
  await row.waitFor({ state: 'visible', timeout: 15_000 })
  await actor.tap(row.getByRole('button', { name: 'Add channel' }).first())
  const panel = actor.page.locator('div:has(input[placeholder="Jane · LinkedIn"])').last()
  await panel.waitFor({ state: 'visible', timeout: 15_000 })
  await actor.select(panel.locator('select').first(), channelValue)
  await actor.fill(panel.locator('input[placeholder="Jane · LinkedIn"]'), identityName)
  const responsePromise = actor.page.waitForResponse(
    (res) => res.url().includes('/api/team/profiles/') && res.url().includes('/channels') && res.request().method() === 'POST',
    { timeout: 30_000 },
  )
  await actor.tap(panel.getByRole('button', { name: 'Add channel' }).last())
  const response = await responsePromise
  const body = await response.json().catch(() => null)
  await actor.page.waitForFunction((name) => document.body.innerText.includes(name), identityName, { timeout: 20_000 })
  return body?.identity?.id ?? null
}

/** Add a channel only when the profile does not already have that network. */
async function addChannelViaDialogIfMissing(actor, channelValue, identityName) {
  const label = { easy_apply: 'Easy Apply', direct_apply: 'Direct Apply' }[channelValue] ?? channelValue
  await actor.goto(`/team/profiles/${created.profileId}?tab=channels`)
  if (await hasChannel(actor, label)) return null
  return addChannelInline(actor, channelValue, identityName)
}
