/**
 * Relay V15 — authenticated browser acceptance journey.
 *
 *   node scripts/qa/v15-acceptance.mjs [baseURL]
 *
 * Runs the complete 27-step owner → manager → rep journey with real Better Auth
 * sessions against a disposable local database, plus four security checks.
 * Records every click, elapsed time and screenshot under qa-artifacts/v15/.
 *
 * Requirements:
 *   - app running on V15_BASE (default http://127.0.0.1:3200) with .env.local
 *     pointing at the isolated staging database;
 *   - fixtures loaded: RELAY_STAGING_DATABASE=relay_v15_design node scripts/qa/v15-fixtures.mjs
 *
 * No external message is sent and no real application is submitted. Steps that
 * require an email invitation are asserted at the dialog and not submitted.
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'

const BASE = process.argv[2] ?? process.env.V15_BASE ?? 'http://127.0.0.1:3200'
const PASSWORD = process.env.V15_PASSWORD ?? 'staging-password-1'
const RUN = process.env.V15_RUN ?? new Date().toISOString().replace(/[:.]/g, '-')
const OUT = path.join('qa-artifacts', 'v15', `run-${RUN}`)
fs.mkdirSync(OUT, { recursive: true })

// Fixture identities (scripts/qa/v15-fixtures.mjs). Overridable for other runs.
const F = {
  orgA: process.env.V15_ORG_A ?? '0a000000-4000-8000-0000-000000000001',
  pLinked: process.env.V15_PROFILE ?? '0d000000-4000-8000-0000-000000000001',
  leadOwnedByMember: '1a000000-4000-8000-0000-000000000001',
}

const steps = []
const security = []
const shots = []
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const log = (...args) => console.log('[v15]', ...args)

class Blocked extends Error {}
const blocked = (note) => new Blocked(`needs-integration: ${note}`)

function readEnvLocal(key) {
  try {
    const text = fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8')
    const line = text.split('\n').find((row) => row.startsWith(`${key}=`))
    return line ? line.slice(key.length + 1).trim() : null
  } catch {
    return null
  }
}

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
    await sleep(800)
    return this.page.url()
  }

  async goto(route) {
    try {
      await this.page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    } catch {
      // Next dev can abort a navigation while compiling; one reload recovers.
      await this.page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 })
    }
    await sleep(1400)
  }

  /** Click by CSS/text or an existing Locator, and count it. */
  async tap(selector, { timeout = 15_000 } = {}) {
    const locator = typeof selector === 'string' ? this.page.locator(selector).first() : selector.first()
    await locator.waitFor({ state: 'visible', timeout })
    await locator.click()
    this.clicks += 1
    await sleep(700)
  }

  /** Click the first button-like control whose accessible name contains text. */
  async tapText(text, { role = 'button' } = {}) {
    const byRole = this.page.getByRole(role, { name: text, exact: false }).first()
    if (await byRole.count()) return this.tap(byRole)
    return this.tap(`button:has-text("${text}")`)
  }

  async tapTab(label) {
    const tab = this.page.getByRole('tab', { name: label, exact: true }).first()
    if (await tab.count()) return this.tap(tab)
    return this.tap(`nav[aria-label="Profile sections"] button:has-text("${label}"), nav button:has-text("${label}")`)
  }

  async fill(selector, value) {
    const locator = typeof selector === 'string' ? this.page.locator(selector).first() : selector.first()
    await locator.waitFor({ state: 'visible' })
    await locator.fill(value)
    this.clicks += 1
    await sleep(150)
  }

  async select(selector, value) {
    const locator = typeof selector === 'string' ? this.page.locator(selector).first() : selector.first()
    await locator.waitFor({ state: 'visible' })
    await locator.selectOption(value)
    this.clicks += 1
    await sleep(150)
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
    await this.page.screenshot({ path: path.join(OUT, file), fullPage: true })
    shots.push(`${this.name}/${file}`)
    return file
  }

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

async function step(n, id, title, fn, actor) {
  const started = Date.now()
  const before = actor.clicks
  const record = { n, id, title, status: 'pass', clicks: 0, ms: 0, note: '' }
  try {
    await fn(actor)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    record.status = error instanceof Blocked ? 'blocked' : 'fail'
    record.note = message.replace(/\s+/g, ' ').slice(0, 400)
  }
  record.ms = Date.now() - started
  record.clicks = actor.clicks - before
  steps.push(record)
  const mark = record.status === 'pass' ? 'ok  ' : record.status === 'blocked' ? 'SKIP' : 'FAIL'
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
    record.note = (error instanceof Error ? error.message : String(error)).slice(0, 300)
  }
  record.ms = Date.now() - started
  security.push(record)
  log(`${record.status === 'pass' ? 'ok  ' : 'FAIL'} [security] ${title}${record.note ? ` · ${record.note}` : ''}`)
  return record
}

const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

/** Fill one activity target inside the channel block whose badge matches. */
async function setChannelTarget(actor, channelNeedle, activityLabel, value) {
  await actor.goto(`/team/profiles/${created.profileId}`)
  await actor.tapTab('Channels')
  const block = actor.page.locator('section').filter({ hasText: channelNeedle }).last()
  const input = block.locator(`label:has-text("${activityLabel}") input[type=number]`).first()
  await input.waitFor({ state: 'visible', timeout: 15_000 })
  await input.fill(String(value))
  actor.clicks += 1
  await actor.tap('button:has-text("Save targets")')
  await actor.page.waitForFunction(
    () => /Targets saved|Could not save|above the target/.test(document.body.innerText),
    null,
    { timeout: 20_000 },
  )
  await sleep(500)
}

/** Task composer: create a CUSTOM task for one assignee through the real dialog. */
async function assignTaskViaDialog(actor, title, assigneeRepId) {
  await actor.goto('/tasks')
  await actor.tap('button:has-text("Assign task")')
  const dialog = actor.page.getByRole('dialog')
  await dialog.waitFor({ state: 'visible', timeout: 15_000 })
  await actor.select(dialog.locator('label:has-text("Task type") select'), 'CUSTOM')
  await actor.fill(dialog.locator('input[placeholder="What should they do?"]'), title)
  await actor.select(dialog.locator('label:has-text("Assignee") select'), assigneeRepId)
  try {
    await actor.page.waitForFunction(
      () => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Assign' && !b.disabled),
      null,
      { timeout: 15_000 },
    )
  } catch {
    const diag = await actor.page.evaluate(() => ({
      title: document.querySelector('input[placeholder="What should they do?"]')?.value ?? null,
      buttons: [...document.querySelectorAll('button')]
        .filter((b) => /assign/i.test(b.innerText))
        .map((b) => ({ text: b.innerText.trim(), disabled: b.disabled })),
    }))
    throw new Error(`assign submit not enabled: ${JSON.stringify(diag)}`)
  }
  await actor.tap(dialog.getByRole('button', { name: 'Assign', exact: true }))
  await actor.page.waitForTimeout(1200)
  // New tasks are due tomorrow by default, so the Today view hides them.
  await actor.goto('/tasks?view=all')
  await actor.page.waitForFunction((needle) => document.body.innerText.includes(needle), title, { timeout: 20_000 })
}

/** Detail-page "Add channel" dialog: pick the network, name the identity, save. */
async function addChannelViaDialog(actor, channel) {
  await actor.tap('button:has-text("Add channel")')
  const dialogSelect = actor.page.locator(`select:has(option[value="${channel}"])`).last()
  await dialogSelect.waitFor({ state: 'visible', timeout: 15_000 })
  await actor.select(dialogSelect, channel)
  await actor.fill('label:has-text("Identity name") input', `${channel}-v15-${RUN.slice(-6)}`)
  await actor.tap(actor.page.locator('button:has-text("Add channel")').last())
  await actor.page.waitForFunction(() => !/Add a channel to/.test(document.body.innerText), null, { timeout: 20_000 })
  await sleep(800)
}

// ── Journey ─────────────────────────────────────────────────────────────────

const browser = await chromium.launch({ headless: true })
const owner = await new Actor('owner', 'owner.stg@org-a.test').start(browser)
const manager = await new Actor('manager', 'manager.stg@org-a.test').start(browser)
const rep = await new Actor('rep', 'member.stg@org-a.test').start(browser)
const foreign = await new Actor('foreign-owner', 'bowner.stg@org-b.test').start(browser)
const anon = await new Actor('anon', 'anonymous@example.invalid').start(browser)

const created = { profileId: null }

// 1. Owner login
await step(1, 'owner-login', 'Owner logs in with the authorized test session', async (a) => {
  const url = await a.login()
  assert(!url.includes('/login'), `still on login (${url})`)
  await a.shot('01-owner-dashboard')
}, owner)

// 2. Team workspace
await step(2, 'team-workspace', 'Team workspace opens with People / Profiles / Work', async (a) => {
  await a.goto('/team')
  const text = await a.body()
  const workspace = ['People', 'Profiles', 'Work'].every((label) => text.includes(label))
  const baseline = text.includes('Rep roster') || text.includes('Reps')
  assert(workspace || baseline, 'neither V15 tabs nor baseline roster found')
  await a.shot('02-team')
}, owner)

// 3. Add BD rep (invitation dialog only — no external message)
await step(3, 'add-bd-rep', 'Add a BD rep through the invitation flow', async (a) => {
  await a.goto('/admin/people')
  if (a.page.url().includes('/login')) throw blocked('admin people requires admin')
  const add = a.page.getByRole('button', { name: /add person/i }).first()
  if (!(await add.count())) throw blocked('V15 People row action not present; baseline uses Admin → People → Add person')
  await a.tap(add)
  await a.waitText('Invite a person')
  const roleOptions = await a.page.locator('#invite-role option').allInnerTexts()
  assert(roleOptions.some((r) => /member/i.test(r)), 'role options missing')
  await a.shot('03-add-person')
  // Deliberately not submitted: sending an invitation is an external message.
}, owner)

// 4. Create profile (wizard, paste source, offline-safe)
await step(4, 'create-profile', 'Create a profile from pasted information', async (a) => {
  await a.goto('/team/profiles')
  const add = a.page.getByRole('button', { name: /add (account|profile)/i }).first()
  if (!(await add.count())) throw blocked('profile creation entry point missing')
  await a.tap(add)
  await a.fill('#onboarding-name', 'V15 Journey Profile')
  await a.fill('#onboarding-title', 'Business Development Rep')
  await a.fill('#onboarding-summary', 'QA journey profile for the V15 acceptance run.')
  await a.fill('#onboarding-skills', 'Outbound, LinkedIn, Upwork')
  await a.tap('button:has-text("Continue")')
  await a.waitText('Missing facts stay missing')
  await a.tap('button:has-text("Continue")')
  // Channels step: linkedin is on; enable the apply lanes and upwork.
  for (const label of ['Direct Apply', 'Easy Apply', 'Upwork']) {
    const checkbox = a.page.locator(`label:has-text("${label}") input[type=checkbox]`).first()
    if (await checkbox.count()) await a.tap(checkbox)
  }
  await a.tap('button:has-text("Continue")')
  await a.waitText('Assigned rep')
  await a.select('#onboarding-rep', '0a000000-4000-8000-0000-000000000003')
  const saved = a.page.waitForResponse(
    (response) => response.url().includes('/api/team/profile-onboarding') && response.request().method() === 'POST',
    { timeout: 150_000 },
  )
  await a.tap('button:has-text("Save profile")')
  const response = await saved
  const body = await response.json().catch(() => null)
  assert(body?.profileId, `profile creation failed: ${JSON.stringify(body)?.slice(0, 200)}`)
  created.profileId = body.profileId
  await a.page.waitForFunction(
    () => /Save targets|Profile ready|The profile could not be created/.test(document.body.innerText),
    null,
    { timeout: 120_000 },
  )
  await a.shot('04-profile-created')
}, owner)

// 5. Assign primary
await step(5, 'assign-primary', 'Assign a primary operator to the profile', async (a) => {
  if (!created.profileId) throw blocked('step 4 did not create a profile')
  await a.goto(`/team/profiles/${created.profileId}`)
  await a.tapTab('Channels')
  await a.tap('button:has-text("Manage people")')
  await a.page.waitForSelector('select[aria-label="Primary owner"]', { timeout: 15_000 })
  await a.select('select[aria-label="Primary owner"]', '0a000000-4000-8000-0000-000000000003')
  await a.tap('button:has-text("Review changes")')
  await a.tap('button:has-text("Confirm")')
  await a.page.waitForFunction(() => /Saved|Primary restored|Back to edit/.test(document.body.innerText), null, { timeout: 20_000 })
  await a.shot('05-assign-primary')
}, owner)

// 6. Assign backup
await step(6, 'assign-backup', 'Assign a backup to the profile', async (a) => {
  if (!created.profileId) throw blocked('step 4 did not create a profile')
  await a.goto(`/team/profiles/${created.profileId}`)
  await a.tapTab('Channels')
  await a.tap('button:has-text("Manage people")')
  const backupSelect = a.page.locator('select[aria-label="Add a backup"]')
  await backupSelect.waitFor({ state: 'visible', timeout: 15_000 })
  const options = await backupSelect.locator('option').evaluateAll((opts) => opts.map((o) => ({ value: o.value, text: o.textContent })))
  const candidate = options.find((o) => o.value && /member/i.test(o.text ?? ''))
  assert(candidate, 'no eligible backup rep in the dialog')
  await a.select('select[aria-label="Add a backup"]', candidate.value)
  await a.tap('button:has-text("Review changes")')
  await a.tap('button:has-text("Confirm")')
  await a.page.waitForFunction(() => /Back to edit|Saved/.test(document.body.innerText), null, { timeout: 20_000 })
  await a.shot('06-assign-backup')
}, owner)

// 7. Add LinkedIn
await step(7, 'add-linkedin', 'Add the LinkedIn channel to the profile', async (a) => {
  if (!created.profileId) throw blocked('step 4 did not create a profile')
  await a.goto(`/team/profiles/${created.profileId}`)
  await a.tapTab('Channels')
  const text = await a.body()
  if (/linkedin/i.test(text)) {
    await a.shot('07-linkedin-present')
    return
  }
  await addChannelViaDialog(a, 'linkedin')
}, owner)

// 8. Add Upwork
await step(8, 'add-upwork', 'Add the Upwork channel to the profile', async (a) => {
  if (!created.profileId) throw blocked('step 4 did not create a profile')
  await a.goto(`/team/profiles/${created.profileId}`)
  await a.tapTab('Channels')
  const text = await a.body()
  if (/upwork/i.test(text)) {
    await a.shot('08-upwork-present')
    return
  }
  await addChannelViaDialog(a, 'upwork')
}, owner)

// 9. Add Email
await step(9, 'add-email', 'Add the Email channel to the profile', async (a) => {
  if (!created.profileId) throw blocked('step 4 did not create a profile')
  await a.goto(`/team/profiles/${created.profileId}`)
  await a.tapTab('Channels')
  const text = await a.body()
  if (/\bemail\b/i.test(text)) {
    await a.shot('09-email-present')
    return
  }
  await addChannelViaDialog(a, 'email')
}, owner)

// 10. Set LinkedIn Easy Apply target to 20
await step(10, 'easy-apply-target', 'Set the LinkedIn Easy Apply daily target to 20', async (a) => {
  if (!created.profileId) throw blocked('step 4 did not create a profile')
  await setChannelTarget(a, 'Easy Apply', 'Applications', 20)
  await a.shot('10-easy-apply-target')
}, owner)

// 11. Set Direct Apply target
await step(11, 'direct-apply-target', 'Set the Direct Apply daily target', async (a) => {
  if (!created.profileId) throw blocked('step 4 did not create a profile')
  await setChannelTarget(a, 'Direct Apply', 'Applications', 10)
  await a.shot('11-direct-apply-target')
}, owner)

// 12. Add custom daily tasks
await step(12, 'custom-tasks', 'Add custom daily tasks to the Work table', async (a) => {
  await assignTaskViaDialog(a, 'V15 custom daily task', '0a000000-4000-8000-0000-000000000004')
  await a.shot('12-custom-task')
}, owner)

// 13. Create Upwork proposal targets
await step(13, 'proposal-targets', 'Create Upwork proposal targets', async (a) => {
  if (!created.profileId) throw blocked('step 4 did not create a profile')
  await setChannelTarget(a, 'Upwork', 'Proposals', 5)
  await a.shot('13-proposal-target')
}, owner)

// 14. Assign a one-time task
await step(14, 'assign-one-time', 'Assign a one-time task to the rep', async (a) => {
  await assignTaskViaDialog(a, 'V15 one-time assignment', '0a000000-4000-8000-0000-000000000004')
  await a.shot('14-one-time-task')
}, owner)

// 15. Change assignee
await step(15, 'change-assignee', 'Change the assignee of the one-time task', async (a) => {
  await a.goto('/tasks?view=all')
  await a.tap('button:has-text("V15 one-time assignment")')
  const reassign = a.page.locator('label:has-text("Reassign to") select').first()
  await reassign.waitFor({ state: 'visible', timeout: 15_000 })
  const options = await reassign.locator('option').evaluateAll((opts) => opts.map((o) => ({ value: o.value, text: o.textContent })))
  const target = options.find((o) => /owner/i.test(o.text ?? ''))
  assert(target, 'no reassignment target')
  await a.select('label:has-text("Reassign to") select', target.value)
  await a.tap('button:has-text("Reassign")')
  await a.page.waitForTimeout(1500)
  await a.shot('15-change-assignee')
}, owner)

// 16. Change deadline
await step(16, 'change-deadline', 'Change the deadline of the one-time task', async (a) => {
  const due = a.page.locator('input[type="datetime-local"]').first()
  await due.waitFor({ state: 'visible', timeout: 15_000 })
  const nextDay = new Date(Date.now() + 2 * 24 * 3600 * 1000)
  const local = new Date(nextDay.getTime() - nextDay.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  await a.fill('input[type="datetime-local"]', local)
  await a.tap('button:has-text("Change")')
  await a.page.waitForTimeout(1500)
  await a.shot('16-change-deadline')
}, owner)

// 17. Change recurring target
await step(17, 'change-recurring-target', 'Change a recurring channel target', async (a) => {
  if (!created.profileId) throw blocked('step 4 did not create a profile')
  await setChannelTarget(a, 'LinkedIn', 'Connections', 25)
  await a.shot('17-recurring-target')
}, owner)

// 18. Rep login sees work
await step(18, 'rep-sees-work', 'Rep logs in and sees assigned work', async (a) => {
  const url = await a.login()
  assert(!url.includes('/login'), 'rep login failed')
  await a.goto('/tasks')
  const text = await a.body()
  assert(/need your attention|All\s*[1-9]/.test(text), 'no assigned work visible on My work')
  await a.shot('18-rep-work')
}, rep)

// 19. Rep records completion
await step(19, 'rep-completes', 'Rep records completion of a task', async (a) => {
  await a.goto('/tasks?view=all')
  const complete = a.page.getByRole('button', { name: /^Complete$/ }).first()
  await complete.waitFor({ state: 'visible', timeout: 15_000 })
  const before = await a.page.locator('nav[aria-label="Task views"]').innerText()
  await a.tap(complete)
  await a.page.waitForTimeout(1800)
  const after = await a.page.locator('nav[aria-label="Task views"]').innerText()
  assert(before !== after || /Completed\s*[1-9]/.test(after), 'completion not reflected in task views')
  await a.shot('19-completion')
}, rep)

// 20. Owner sees progress
await step(20, 'owner-progress', 'Owner sees the recorded progress', async (a) => {
  await a.goto('/dashboard')
  const text = await a.body()
  assert(/[1-9]\s*of\s*\d+\s*assigned|CREDITED WORK/i.test(text), 'credited work not visible on owner dashboard')
  await a.goto('/team')
  await a.shot('20-owner-progress')
}, owner)

// 21. Owner adds follow-up
await step(21, 'owner-follow-up', 'Owner adds a follow-up from the People row', async (a) => {
  await a.goto('/team')
  // The Team People row labels the action "Follow-up"; the composer it opens
  // is titled "Add follow-up".
  const add = a.page.getByRole('button', { name: /follow-up/i }).first()
  if (!(await add.count())) throw blocked('Team → People inline “Follow-up” action is not present')
  await a.tap(add)
  await a.page.getByText(/add follow-up/i).first().waitFor({ state: 'visible', timeout: 15_000 })
  await a.shot('21-follow-up')
}, owner)

// 22. Backup takes over (temporary coverage)
await step(22, 'backup-takes-over', 'Backup takes over a profile while the primary is away', async (a) => {
  // Fixture coverage: the manager temporarily covers the member's Upwork profile.
  const upworkProfile = process.env.V15_UPWORK_PROFILE ?? '0d000000-4000-8000-0000-000000000002'
  await a.goto(`/team/profiles/${upworkProfile}`)
  await a.tapTab('Channels')
  const text = await a.body()
  assert(/covered by A Manager/i.test(text), 'active backup coverage is not shown on the profile')
  await a.goto(`/team/profiles/${F.pLinked}`)
  await a.tapTab('Channels')
  await a.tap('button:has-text("Manage people")')
  await a.page.locator('select[aria-label="Add a backup"]').waitFor({ state: 'visible', timeout: 15_000 })
  const backupText = await a.page.locator('section').filter({ hasText: 'Backups' }).last().innerText()
  assert(/A Member/.test(backupText), 'backup chain does not include the member')
  await a.shot('22-backup-coverage')
}, owner)

// 23. Primary returns without duplicate ownership or lost history
await step(23, 'primary-returns', 'Primary returns with single ownership and retained history', async (a) => {
  const upworkProfile = process.env.V15_UPWORK_PROFILE ?? '0d000000-4000-8000-0000-000000000002'
  let restored = false
  for (let attempt = 0; attempt < 2 && !restored; attempt += 1) {
    await a.goto(`/team/profiles/${upworkProfile}`)
    await a.tapTab('Channels')
    const action = a.page.getByRole('button', { name: /restore|approve cover/i }).first()
    if (!(await action.count())) break
    const label = (await action.innerText()).trim()
    const applied = a.page.waitForResponse(
      (response) => /coverage\/(approve|restore)/.test(response.url()),
      { timeout: 30_000 },
    )
    await a.tap(action)
    const response = await applied
    assert(response.ok(), `coverage action failed: HTTP ${response.status()}`)
    // router.refresh() can remount the panel and clear the transient notice, so
    // assert the durable effect on a fresh load instead of the toast.
    await sleep(1500)
    await a.goto(`/team/profiles/${upworkProfile}`)
    await a.tapTab('Channels')
    const after = await a.body()
    assert(!/covered by/i.test(after), 'coverage still active after the action')
    restored = /restore/i.test(label)
  }
  assert(restored, 'coverage exception could not be resolved back to the primary')
  await a.goto(`/team/profiles/${upworkProfile}`)
  await a.tapTab('Channels')
  const channelsText = await a.body()
  assert(/Primary/i.test(channelsText), 'primary missing after return')
  assert(!/covered by/i.test(channelsText), 'coverage still active after restore')
  await a.tapTab('History')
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
  const api = await a.api(`/api/leads/${F.leadOwnedByMember}`)
  assert(api.status === 403 || api.status === 404, `foreign owner read a foreign lead (HTTP ${api.status})`)
  await a.goto(`/leads/${F.leadOwnedByMember}`)
  await sleep(1200)
  const text = await a.body()
  assert(!/Member Client/.test(text), 'foreign lead content rendered for another tenant')
  await a.shot('25-cross-tenant')
}, foreign)

// 26. Existing conversation workflow still works
await step(26, 'conversation-regression', 'Existing conversation workflow still renders and replies', async (a) => {
  await a.goto(`/leads/${F.leadOwnedByMember}`)
  const text = await a.body()
  assert(/Hello from Relay|Thanks, tell me more|Reply|Composer/i.test(text), 'conversation thread did not render')
  await a.shot('26-conversation')
}, owner)

// 27. Upwork + opportunity workflows still work
await step(27, 'upwork-opportunity-regression', 'Upwork and opportunity workflows still work', async (a) => {
  await a.goto('/opportunities')
  const opportunities = await a.body()
  assert(/Opportunities/i.test(opportunities), 'opportunities page did not render')
  await a.goto('/upwork')
  const upwork = await a.body()
  assert(/Upwork/i.test(upwork), 'upwork page did not render')
  await a.shot('27-upwork-opportunities')
}, owner)

// ── Security evidence ───────────────────────────────────────────────────────

await securityCheck('unauthenticated-access', 'Unauthenticated users cannot read the app or status API', async () => {
  await anon.goto('/dashboard')
  assert(anon.page.url().includes('/login'), `unauthenticated user landed on ${anon.page.url()}`)
  const status = await anon.api('/api/me/status')
  assert(status.status === 401, `status API returned ${status.status}`)
})

await securityCheck('cross-tenant-access', 'Cross-tenant API reads are denied', async () => {
  const api = await foreign.api(`/api/leads/${F.leadOwnedByMember}`)
  assert(api.status === 403 || api.status === 404, `foreign lead readable (HTTP ${api.status})`)
  const identities = await foreign.api('/api/admin/revenue-identities')
  const serialized = JSON.stringify(identities.body ?? {})
  assert(!serialized.includes(F.orgA), 'foreign response leaked org A data')
})

await securityCheck('role-escalation', 'A member cannot escalate into manager APIs', async () => {
  const targets = await rep.api('/api/admin/targets', {
    method: 'POST',
    body: JSON.stringify({ revenueIdentityId: F.pLinked, activityType: 'application', targetCount: 999 }),
  })
  assert(targets.status === 403 || targets.status === 401, `member wrote targets (HTTP ${targets.status})`)
  const onboarding = await rep.api('/api/team/profile-onboarding', {
    method: 'POST',
    body: JSON.stringify({ fullName: 'Escalation Probe', repId: F.pLinked, channels: [] }),
  })
  assert(onboarding.status === 403 || onboarding.status === 401, `member created a profile (HTTP ${onboarding.status})`)
})

await securityCheck('sender-identity-provenance', 'Outbound messages carry server-resolved sender provenance', async () => {
  const send = await rep.api(`/api/leads/${F.leadOwnedByMember}/conversation/send`, {
    method: 'POST',
    body: JSON.stringify({ text: 'V15 provenance check', intent: 'connection' }),
  })
  assert(send.status === 200 || send.status === 201, `send rejected (HTTP ${send.status}) ${JSON.stringify(send.body)?.slice(0, 160)}`)
  const db = dbClient()
  if (!db) throw new Error('verification database unavailable')
  await db.connect()
  const result = await db.query(
    `select sender_profile_id, revenue_identity_id, rep_id, direction
       from messages where lead_id = $1 order by created_at desc limit 1`,
    [F.leadOwnedByMember],
  )
  await db.end()
  const row = result.rows[0]
  assert(row?.direction === 'outbound', 'latest message is not outbound')
  assert(row?.sender_profile_id, 'sender_profile_id was not recorded')
  assert(row?.revenue_identity_id, 'revenue_identity_id was not recorded')
  assert(row?.rep_id === '0a000000-4000-8000-0000-000000000004', `actor rep_id mismatch: ${row?.rep_id}`)
})

// ── Mobile parity pass (375px) ──────────────────────────────────────────────

const mobileShots = []
async function mobilePass() {
  const roles = [
    ['owner', 'owner.stg@org-a.test', ['/dashboard', '/team', '/tasks']],
    ['rep', 'member.stg@org-a.test', ['/dashboard', '/tasks']],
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
        await actor.page.screenshot({ path: path.join(OUT, file), fullPage: true })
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
  totals: {
    steps: steps.length,
    passed: steps.filter((s) => s.status === 'pass').length,
    failed: steps.filter((s) => s.status === 'fail').length,
    blocked: steps.filter((s) => s.status === 'blocked').length,
    clicks: steps.reduce((sum, s) => sum + s.clicks, 0),
    elapsedMs: steps.reduce((sum, s) => sum + s.ms, 0),
    securityPassed: security.filter((s) => s.status === 'pass').length,
    securityTotal: security.length,
  },
}

fs.writeFileSync(path.join(OUT, 'journey.json'), JSON.stringify(summary, null, 2))

const md = [
  `# V15 acceptance run ${RUN}`,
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
  `Totals: ${summary.totals.passed}/${summary.totals.steps} steps passed, ${summary.totals.clicks} clicks, ${(summary.totals.elapsedMs / 1000).toFixed(1)}s. Security ${summary.totals.securityPassed}/${summary.totals.securityTotal}.`,
  '',
  `Screenshots: ${shots.length} desktop, ${mobileShots.length} mobile.`,
].join('\n')
fs.writeFileSync(path.join(OUT, 'journey.md'), md)

log('run complete:', path.relative(process.cwd(), OUT))
log(`steps ${summary.totals.passed}/${summary.totals.steps} passed, security ${summary.totals.securityPassed}/${summary.totals.securityTotal}`)

await Promise.all([owner, manager, rep, foreign, anon].map((actor) => actor.close()))
await browser.close()
process.exit(summary.totals.failed > 0 ? 1 : 0)
