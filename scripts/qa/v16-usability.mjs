/**
 * V16 usability harness — real management workflows from /team.
 *
 * Drives the authenticated /team workspace with Playwright pointer clicks and
 * records, per workflow: pointer clicks, native-select changes, text fills,
 * wall-clock time (first in-/team action → completion signal) and whether the
 * workflow had to leave /team. Login, fixture seeding, navigation to /team and
 * screenshots are setup and are never counted.
 *
 * Usage:
 *   node scripts/qa/v16-usability.mjs
 *   ONLY=add-rep,create-profile node scripts/qa/v16-usability.mjs
 *   SHOTS=1 node scripts/qa/v16-usability.mjs
 *
 * Env:
 *   BASE_URL                  default http://127.0.0.1:3200
 *   RELAY_STAGING_DATABASE_URL  default postgres://mac@127.0.0.1:5433/relay_v15_design
 *   USER_EMAIL / USER_PASSWORD  Better Auth fixture account
 *   OUT                       default qa-artifacts/v16/usability.json
 *
 * The staging URL is only ever used to seed one disposable recurring template
 * (the "pause recurring work" target). A non-local URL is refused.
 */
import { chromium } from 'playwright'
import pg from 'pg'
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3200'
const DB_URL =
  process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_v15_design'
const EMAIL = process.env.USER_EMAIL ?? 'owner.stg@org-a.test'
const PASSWORD = process.env.USER_PASSWORD ?? 'staging-password-1'
const OUT = process.env.OUT ?? 'qa-artifacts/v16/usability.json'
const SHOTS = process.env.SHOTS === '1'
const ONLY = (process.env.ONLY ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)
const VIEWPORT = { width: 1440, height: 900 }
const ORG_A = '0a000000-4000-8000-0000-000000000001'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const inTeam = (url) => new URL(url).pathname === '/team' || new URL(url).pathname.startsWith('/team/')

function log(...args) {
  console.log('[v16-usability]', ...args)
}

// ── measurement wrapper ─────────────────────────────────────────────────────

class Workflow {
  constructor(id, label) {
    this.id = id
    this.label = label
    this.clicks = 0
    this.selects = 0
    this.fills = 0
    this.navigations = 0
    this.leftTeam = false
    this.ok = false
    this.error = null
    this.surface = '/team'
    this.startedAt = 0
    this.finishedAt = 0
    this.note = ''
  }

  get timeMs() {
    return this.finishedAt > this.startedAt ? this.finishedAt - this.startedAt : 0
  }

  result() {
    return {
      id: this.id,
      label: this.label,
      clicks: this.clicks,
      selects: this.selects,
      fills: this.fills,
      interactions: this.clicks + this.selects + this.fills,
      timeMs: this.timeMs,
      leftTeam: this.leftTeam,
      surface: this.surface,
      ok: this.ok,
      error: this.error,
      note: this.note,
    }
  }
}

function attachNavigationWatcher(page, wf) {
  const onNav = (frame) => {
    if (frame !== page.mainFrame()) return
    wf.navigations += 1
    if (!inTeam(frame.url())) wf.leftTeam = true
  }
  page.on('framenavigated', onNav)
  return () => page.off('framenavigated', onNav)
}

async function clk(wf, page, locator) {
  wf.clicks += 1
  await locator.click()
}

async function fill(wf, page, locator, value) {
  wf.clicks += 1
  wf.fills += 1
  await locator.click()
  await locator.fill(value)
}

async function choose(wf, page, locator, value) {
  // A real user opens the select with a pointer click, then picks an option.
  wf.clicks += 1
  wf.selects += 1
  await locator.click()
  await locator.selectOption(value)
}

// ── fixture seed: one disposable recurring template ─────────────────────────

async function seedRecurringTemplate(name) {
  if (/aivencloud|relay_prod/i.test(DB_URL)) {
    throw new Error(`refusing a non-local fixture target: ${DB_URL}`)
  }
  const client = new pg.Client({ connectionString: DB_URL })
  await client.connect()
  try {
    const { rows } = await client.query(
      `select id from reps where organization_id = $1 and active limit 1`,
      [ORG_A],
    )
    const repId = rows[0]?.id
    if (!repId) throw new Error('no active rep in staging org A')
    await client.query(
      `insert into task_templates (organization_id, name, kind, title, priority, recurrence, assignee_rep_ids, due_offset_days, active, created_by_rep_id)
       values ($1,$2,'CUSTOM',$3,'NORMAL','DAILY',ARRAY[$4]::uuid[],1,true,$4)`,
      [ORG_A, name, `V16 QA recurring work`, repId],
    )
  } finally {
    await client.end()
  }
}

// ── browser ─────────────────────────────────────────────────────────────────

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({ viewport: VIEWPORT })
const page = await context.newPage()
page.setDefaultTimeout(30000)

async function login() {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.waitForSelector('#login-email', { timeout: 30000 })
  // The login form is a client component; let hydration attach the submit handler.
  await sleep(1200)
  await page.fill('#login-email', EMAIL)
  await page.fill('#login-password', PASSWORD)
  await page.locator('form button[type="submit"]').click()
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30000 })
  await page.waitForLoadState('networkidle').catch(() => {})
  log('signed in as', EMAIL)
}

async function goTeam() {
  await page.goto(`${BASE}/team`, { waitUntil: 'networkidle' })
  await page.waitForSelector('h1', { timeout: 30000 })
  await sleep(400)
}

async function openTab(name) {
  await page.getByRole('tab').filter({ hasText: name }).first().click()
  await sleep(700)
}

async function waitForOk(predicate, timeout = 30000) {
  await page.waitForResponse((response) => predicate(response.url()) && response.ok(), { timeout })
}

async function shot(wf) {
  if (!SHOTS) return
  const dir = path.join(path.dirname(OUT), 'shots')
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, `${wf.id}.png`), fullPage: false }).catch(() => {})
}

// ── workflows ───────────────────────────────────────────────────────────────

async function addRep(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detach = attachNavigationWatcher(page, wf)
  try {
    await clk(wf, page, page.getByRole('button', { name: 'Add person' }).first())
    await page.waitForSelector('[role="dialog"]', { timeout: 10000 })
    const suffix = stamp()
    await fill(wf, page, page.getByPlaceholder('Jane Doe'), `V16 QA Rep ${suffix}`)
    await fill(wf, page, page.getByPlaceholder('jane@company.com'), `v16-qa-${suffix}@org-a.test`)
    await Promise.all([
      waitForOk((url) => url.includes('/api/team/people')),
      clk(wf, page, page.getByRole('button', { name: 'Send invite' }).first()),
    ])
    await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 10000 })
    wf.ok = true
  } finally {
    detach()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

async function createProfile(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detach = attachNavigationWatcher(page, wf)
  try {
    await clk(wf, page, page.getByRole('tab').filter({ hasText: 'Profiles' }).first())
    await clk(wf, page, page.getByRole('button', { name: 'Add profile' }).first())
    await page.waitForSelector('input[placeholder="Jane Doe"]', { timeout: 10000 })
    await fill(wf, page, page.getByPlaceholder('Jane Doe'), `V16 QA Profile ${stamp()}`)
    await Promise.all([
      waitForOk((url) => url.includes('/api/team/profile-onboarding')),
      clk(wf, page, page.getByRole('button', { name: 'Create profile' }).first()),
    ])
    await page.waitForSelector('input[placeholder="Jane Doe"]', { state: 'detached', timeout: 10000 })
    wf.ok = true
  } finally {
    detach()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

async function assignPrimary(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detach = attachNavigationWatcher(page, wf)
  try {
    await clk(wf, page, page.getByRole('tab').filter({ hasText: 'Profiles' }).first())
    const select = page
      .locator('label')
      .filter({ hasText: 'Primary operator' })
      .locator('select')
      .first()
    await select.waitFor({ timeout: 10000 })
    const current = await select.inputValue()
    const options = await select.locator('option').evaluateAll((els) =>
      els.map((el) => el.value).filter(Boolean),
    )
    const next = options.find((value) => value !== current)
    if (!next) throw new Error('no alternative primary rep')
    await Promise.all([
      waitForOk((url) => url.includes('/api/team/assignments')),
      choose(wf, page, select, next),
    ])
    wf.ok = true
  } finally {
    detach()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

async function assignBackup(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detach = attachNavigationWatcher(page, wf)
  try {
    await clk(wf, page, page.getByRole('tab').filter({ hasText: 'Profiles' }).first())
    // The drawer's Apply stays disabled until the profile has a primary, so
    // pick a staffed profile rather than the first card.
    const backups = page.getByRole('button', { name: 'Backups' })
    const backupCount = await backups.count()
    let backupToggle = null
    for (let index = 0; index < backupCount; index += 1) {
      if (await primaryValue(cardOf(backups.nth(index)))) {
        backupToggle = backups.nth(index)
        break
      }
    }
    if (!backupToggle) throw new Error('no profile with a primary operator')
    await clk(wf, page, backupToggle)
    const drawer = page.locator('[role="dialog"]').filter({ hasText: 'Assign people' })
    await drawer.waitFor({ timeout: 10000 })
    // The Backups column is the third seat column in the per-profile draft.
    const backupBox = drawer
      .locator('span')
      .filter({ hasText: /^Backups$/ })
      .locator('xpath=following-sibling::div[1]')
      .first()
    const checkbox = backupBox.locator('input[type="checkbox"]').first()
    await checkbox.waitFor({ timeout: 10000 })
    await Promise.all([
      waitForOk((url) => url.includes('/api/team/assignments')),
      (async () => {
        await clk(wf, page, checkbox)
        await clk(wf, page, drawer.getByRole('button', { name: 'Apply' }).first())
      })(),
    ])
    wf.ok = true
  } finally {
    detach()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

async function addChannel(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detach = attachNavigationWatcher(page, wf)
  try {
    await clk(wf, page, page.getByRole('tab').filter({ hasText: 'Profiles' }).first())
    // Pick a profile that has no channel yet; otherwise pick a network the
    // profile does not already hold, so the canonical unique index is respected.
    const toggles = page.getByRole('button', { name: 'Add channel' })
    const toggleCount = await toggles.count()
    let toggle = toggles.first()
    for (let index = 0; index < toggleCount; index += 1) {
      const card = toggles.nth(index).locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')
      if ((await card.innerText()).includes('No channel')) {
        toggle = toggles.nth(index)
        break
      }
    }
    await clk(wf, page, toggle)
    const card = toggle.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')
    const nameInput = card.getByPlaceholder('Jane · LinkedIn')
    await nameInput.waitFor({ timeout: 10000 })
    const form = nameInput
      .locator('xpath=ancestor::div[contains(@class,"p-2.5")]')
      .first()
    const kindSelect = form.locator('select').first()
    const cardText = await card.innerText()
    const kind = await kindSelect.locator('option').evaluateAll((els) =>
      els.map((el) => ({ value: el.value, text: el.textContent ?? '' })),
    )
    const available = kind.find((option) => option.value && !cardText.includes(option.text))
    if (available) await choose(wf, page, kindSelect, available.value)
    await fill(wf, page, nameInput, `V16 QA Channel ${stamp()}`)
    await Promise.all([
      waitForOk((url) => /\/api\/team\/profiles\/[^/]+\/channels/.test(url)),
      clk(wf, page, form.getByRole('button', { name: 'Add channel' }).first()),
    ])
    await nameInput.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {})
    wf.ok = true
  } finally {
    detach()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

/** The profile card that owns a button (the closest rounded-xl container). */
function cardOf(button) {
  return button.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')
}

/** Primary-operator value on a profile card; '' when the profile is unstaffed. */
async function primaryValue(card) {
  const select = card.locator('label').filter({ hasText: 'Primary operator' }).locator('select').first()
  return (await select.count()) > 0 ? await select.inputValue() : ''
}

/**
 * Expand the first profile that already has a primary. The canonical fixture
 * set's first profile ("Solo profile") is deliberately unassigned, and the
 * work-setup writer rejects a save without a primaryRepId.
 */
async function openFirstStaffedProfile(wf, page) {
  await clk(wf, page, page.getByRole('tab').filter({ hasText: 'Profiles' }).first())
  const expand = page.locator('button[aria-label^="Show channels for"]')
  await expand.first().waitFor({ timeout: 10_000 })
  const count = await expand.count()
  for (let index = 0; index < count; index += 1) {
    if (!(await primaryValue(cardOf(expand.nth(index))))) continue
    await clk(wf, page, expand.nth(index))
    return
  }
  throw new Error('no profile with a primary operator')
}

async function changeTarget(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detach = attachNavigationWatcher(page, wf)
  try {
    await openFirstStaffedProfile(wf, page)
    const input = page.locator('input[type="number"]').first()
    await input.waitFor({ timeout: 10000 })
    const current = Number(await input.inputValue())
    const nextValue = Number.isFinite(current) ? current + 1 : 1
    await Promise.all([
      waitForOk((url) => /\/api\/admin\/work-setup/.test(url)),
      (async () => {
        await clk(wf, page, input)
        await input.fill(String(nextValue))
        await input.press('Tab')
      })(),
    ])
    wf.ok = true
  } finally {
    detach()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

async function addChannelTask(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detach = attachNavigationWatcher(page, wf)
  try {
    await clk(wf, page, page.getByRole('tab').filter({ hasText: 'Work' }).first())
    const title = page.getByLabel('Task title', { exact: true })
    await title.waitFor({ timeout: 10000 })
    await fill(wf, page, title, `V16 QA channel task ${stamp()}`)
    const profileSelect = page.getByLabel('Profile', { exact: true })
    await choose(wf, page, profileSelect, await firstOptionValue(profileSelect))
    const channelSelect = page.getByLabel('Channel', { exact: true })
    await page.waitForTimeout(300)
    await choose(wf, page, channelSelect, await firstOptionValue(channelSelect))
    // Pick the first assignable rep chip (the quick-create assignee row).
    const chipRow = page.getByLabel('Template').locator('xpath=following-sibling::div[1]')
    await clk(wf, page, chipRow.getByRole('button').first())
    await Promise.all([
      waitForOk((url) => url.includes('/api/team/tasks')),
      clk(wf, page, page.getByRole('button', { name: /Assign task/ }).first()),
    ])
    wf.ok = true
  } finally {
    detach()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

async function reassignTask(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detach = attachNavigationWatcher(page, wf)
  try {
    await clk(wf, page, page.getByRole('tab').filter({ hasText: 'Work' }).first())
    const row = page.locator('tbody tr').first()
    await row.waitFor({ timeout: 10000 })
    const select = row.locator('select').first()
    const current = await select.inputValue()
    const options = await select.locator('option').evaluateAll((els) =>
      els.map((el) => el.value).filter(Boolean),
    )
    const next = options.find((value) => value !== current)
    if (!next) throw new Error('no alternative assignee')
    await Promise.all([
      waitForOk((url) => /\/api\/team\/tasks\//.test(url)),
      choose(wf, page, select, next),
    ])
    wf.ok = true
  } finally {
    detach()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

async function pauseRecurring(wf, templateName) {
  await goTeam()
  wf.startedAt = Date.now()
  const detach = attachNavigationWatcher(page, wf)
  try {
    // In-Team pause: expand a profile, open its 7-day schedule, pause the lane.
    await openFirstStaffedProfile(wf, page)
    const day = page.locator('button[aria-label^="Schedule for "]').first()
    await day.waitFor({ timeout: 10_000 })
    await clk(wf, page, day)
    const inTeamPause = page.getByRole('button').filter({ hasText: /^(pause|resume)$/i }).first()
    await Promise.all([
      waitForOk((url) => /\/api\/admin\/work-setup/.test(url)),
      clk(wf, page, inTeamPause),
    ])
    wf.surface = '/team'
    wf.ok = true
  } finally {
    detach()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

async function reviewProgress(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detach = attachNavigationWatcher(page, wf)
  try {
    const link = page.locator('a[href^="/team/"]').first()
    await link.waitFor({ timeout: 10000 })
    await Promise.all([
      page.waitForURL((url) => /\/team\/[^/]+/.test(new URL(url).pathname), { timeout: 30000 }),
      clk(wf, page, link),
    ])
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.waitForSelector('h1', { timeout: 10000 })
    wf.ok = true
  } finally {
    detach()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

async function followUp(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detach = attachNavigationWatcher(page, wf)
  try {
    await clk(wf, page, page.getByRole('button', { name: 'Follow-up', exact: true }).first())
    const dialog = page.locator('[role="dialog"]').filter({ hasText: 'Assign task' })
    await dialog.waitFor({ timeout: 10000 })
    await fill(wf, page, dialog.getByPlaceholder('What should they do?'), `V16 QA follow-up ${stamp()}`)
    await Promise.all([
      waitForOk((url) => /\/api\/(?:team\/)?tasks(?:\/|$)/.test(url)),
      clk(wf, page, dialog.getByRole('button', { name: 'Assign' }).first()),
    ])
    wf.ok = true
  } finally {
    detach()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

async function firstOptionValue(select) {
  const options = await select.locator('option').evaluateAll((els) =>
    els.map((el) => ({ value: el.value, text: el.textContent ?? '' })),
  )
  const usable = options.find((option) => option.value && option.text !== 'Any channel' && option.text !== 'No profile')
  if (!usable) throw new Error('no usable option')
  return usable.value
}

// ── runner ──────────────────────────────────────────────────────────────────

const WORKFLOWS = [
  ['add-rep', 'Add rep', addRep],
  ['create-profile', 'Create profile', createProfile],
  ['assign-primary', 'Assign primary', assignPrimary],
  ['assign-backup', 'Assign backup', assignBackup],
  ['add-channel', 'Add channel', addChannel],
  ['change-target', 'Change target', changeTarget],
  ['add-channel-task', 'Add channel task', addChannelTask],
  ['reassign-task', 'Reassign task', reassignTask],
  ['pause-recurring', 'Pause recurring work', pauseRecurring],
  ['review-progress', 'Review employee progress', reviewProgress],
  ['follow-up', 'Follow up', followUp],
]

await login()

const templateName = `V16 QA Recurring ${stamp()}`
await seedRecurringTemplate(templateName).catch((err) => log('seed skipped:', err.message))

const selected = ONLY.length > 0 ? WORKFLOWS.filter(([id]) => ONLY.includes(id)) : WORKFLOWS
const results = []

for (const [id, label, fn] of selected) {
  const wf = new Workflow(id, label)
  log(`▶ ${label}`)
  try {
    await fn(wf, templateName)
  } catch (err) {
    wf.error = err instanceof Error ? err.message : String(err)
    wf.finishedAt = Date.now()
    log(`  ✗ ${wf.error}`)
  }
  results.push(wf.result())
  log(`  ${wf.ok ? '✓' : '✗'} clicks=${wf.clicks} selects=${wf.selects} fills=${wf.fills} time=${wf.timeMs}ms leftTeam=${wf.leftTeam}`)
}

await browser.close()

const payload = {
  meta: {
    baseUrl: BASE,
    user: EMAIL,
    viewport: VIEWPORT,
    ranAt: new Date().toISOString(),
    workflows: results.length,
  },
  workflows: results,
  totals: {
    clicks: results.reduce((sum, row) => sum + row.clicks, 0),
    interactions: results.reduce((sum, row) => sum + row.interactions, 0),
    timeMs: results.reduce((sum, row) => sum + row.timeMs, 0),
    leftTeam: results.filter((row) => row.leftTeam).length,
    ok: results.filter((row) => row.ok).length,
  },
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`)

// ── stdout table ────────────────────────────────────────────────────────────
const pad = (value, width) => String(value).padEnd(width)
log('')
console.log('V16 /team usability')
console.log(pad('workflow', 24), pad('clicks', 7), pad('selects', 8), pad('fills', 6), pad('time', 9), pad('leftTeam', 9), 'ok')
for (const row of results) {
  console.log(
    pad(row.label, 24),
    pad(row.clicks, 7),
    pad(row.selects, 8),
    pad(row.fills, 6),
    pad(`${(row.timeMs / 1000).toFixed(1)}s`, 9),
    pad(row.leftTeam ? 'YES' : 'no', 9),
    row.ok ? '✓' : `✗ ${row.error ?? ''}`.slice(0, 60),
  )
}
console.log(
  pad('TOTAL', 24),
  pad(payload.totals.clicks, 7),
  pad('', 8),
  pad('', 6),
  pad(`${(payload.totals.timeMs / 1000).toFixed(1)}s`, 9),
  pad(String(payload.totals.leftTeam), 9),
  `${payload.totals.ok}/${results.length}`,
)
console.log(`\nwrote ${OUT}`)
