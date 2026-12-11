/**
 * V17 friction harness — real /team operational workflows.
 *
 * Drives the authenticated /team workspace with Playwright pointer clicks and
 * records, per workflow: pointer clicks, native-select changes, text fills,
 * canonical write requests, wall-clock time (first in-/team action → completion
 * signal) and whether the workflow had to leave /team.
 *
 * The eight workflows map to the V17 friction priorities:
 *   1 multi-activities   assign several daily activities on one channel, one save
 *   2 copy-template       copy a channel task template to another profile
 *   3 create-task-context create a task with profile/channel/assignee preselected
 *   4 inline-edit         edit target, assignee, due, priority, status inline
 *   5 reassign            change an assignment (transfer open work)
 *   6 review-incomplete   review incomplete work in one filter
 *   7 absent-employee     put a rep on leave / inactive
 *   8 follow-up           follow up with a rep
 *
 * Login, fixture seeding, navigation to /team and screenshots are setup and are
 * never counted. Text-fill focus clicks are counted (a real user clicks the
 * field). Native selects are counted as one click + one select.
 *
 * Usage:
 *   node scripts/qa/v17-friction.mjs
 *   ONLY=multi-activities,reassign node scripts/qa/v17-friction.mjs
 *   SHOTS=1 node scripts/qa/v17-friction.mjs
 *
 * Env:
 *   BASE_URL                    default http://127.0.0.1:3200
 *   RELAY_STAGING_DATABASE_URL  default postgres://mac@127.0.0.1:5433/relay_v17_friction
 *   USER_EMAIL / USER_PASSWORD  Better Auth fixture account
 *   OUT                         default qa-artifacts/v17/friction.json
 */
import { chromium } from 'playwright'
import pg from 'pg'
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3200'
const DB_URL =
  process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_v17_friction'
const EMAIL = process.env.USER_EMAIL ?? 'owner.stg@org-a.test'
const PASSWORD = process.env.USER_PASSWORD ?? 'staging-password-1'
const OUT = process.env.OUT ?? 'qa-artifacts/v17/friction.json'
const SHOTS = process.env.SHOTS === '1'
const ONLY = (process.env.ONLY ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)
const VIEWPORT = { width: 1440, height: 900 }
const ORG_A = '0a000000-4000-8000-0000-000000000001'
const WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const inTeam = (url) => {
  const pathname = new URL(url).pathname
  return pathname === '/team' || pathname.startsWith('/team/')
}

function log(...args) {
  console.log('[v17-friction]', ...args)
}

// ── measurement wrapper ─────────────────────────────────────────────────────

class Workflow {
  constructor(id, label) {
    this.id = id
    this.label = label
    this.clicks = 0
    this.selects = 0
    this.fills = 0
    this.writes = 0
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
      writes: this.writes,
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

function attachWriteCounter(page, wf) {
  const onResponse = (response) => {
    const request = response.request()
    if (!WRITE_METHODS.has(request.method())) return
    const url = response.url()
    if (url.includes('/api/admin/work-setup')) wf.writes += 1
    else if (url.includes('/api/team/tasks')) wf.writes += 1
    else if (url.includes('/api/tasks')) wf.writes += 1
    else if (url.includes('/api/team/assignments')) wf.writes += 1
    else if (url.includes('/api/team/availability')) wf.writes += 1
    else if (url.includes('/api/tasks/templates')) wf.writes += 1
    else if (url.includes('/api/team/people')) wf.writes += 1
  }
  page.on('response', onResponse)
  return () => page.off('response', onResponse)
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
      [ORG_A, name, `V17 QA recurring work`, repId],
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

async function waitForText(text, timeout = 15000) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout })
}

async function shot(wf) {
  if (!SHOTS) return
  const dir = path.join(path.dirname(OUT), 'shots')
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, `${wf.id}.png`), fullPage: false }).catch(() => {})
}

/** First profile card in the Profiles tab. */
async function firstProfileCard() {
  const cards = page.locator('div.rounded-xl.border.border-line\\/70.bg-bone-raised')
  await cards.first().waitFor({ timeout: 10000 })
  return cards.first()
}

async function expandFirstProfile(wf, page, index = 0) {
  const toggle = page.locator('button[aria-label^="Show channels for"]').nth(index)
  await toggle.waitFor({ timeout: 10000 })
  await clk(wf, page, toggle)
  // The editor loads its canonical row asynchronously; wait for the add control.
  await page.waitForFunction(
    () => document.body.innerText.includes('Add activity type') || document.body.innerText.includes('Add activities'),
    { timeout: 15000 },
  ).catch(() => {})
}

// ── workflows ───────────────────────────────────────────────────────────────

/** Priority 1 — assign two daily activities on one channel. */
async function multiActivities(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detachNav = attachNavigationWatcher(page, wf)
  const detachWrites = attachWriteCounter(page, wf)
  try {
    await openTab('Profiles')
    await expandFirstProfile(wf, page)

    // Scope to the FIRST channel editor so a second channel on the same
    // profile cannot add its controls to the count.
    const addSelect = page.getByLabel('Add activity type').first()
    const addGroup = page.locator('[data-testid="add-activities"]').first()
    const isLegacy = (await addSelect.count()) > 0
    const anchor = isLegacy ? addSelect : addGroup
    const editor = anchor.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')
    const saved = () => editor.getByText('Targets saved.').first().waitFor({ timeout: 20000 })
    const wrote = () => page.waitForResponse((r) => r.url().includes('/api/admin/work-setup'), { timeout: 20000 })

    if (isLegacy) {
      // Baseline: one select + immediate save per activity.
      const options = [
        ...new Set(
          await addSelect.locator('option').evaluateAll((els) => els.map((el) => el.value).filter(Boolean)),
        ),
      ]
      for (const value of options.slice(0, 2)) {
        await Promise.all([wrote(), choose(wf, page, addSelect, value)])
        await saved()
      }
      wf.note = 'baseline single-select'
    } else {
      // After: multi-select activities (staged, no save yet).
      const checkboxes = addGroup.locator('input[type="checkbox"]')
      const count = Math.min(2, await checkboxes.count())
      for (let index = 0; index < count; index += 1) {
        await clk(wf, page, checkboxes.nth(index))
      }
      await clk(wf, page, page.getByRole('button', { name: /Add( \d+)? activities?/ }).first())
      wf.note = 'multi-select activities'
    }

    // Set a target on the first two lanes.
    const laneInputs = editor.locator('input[aria-label^="Daily target for"]')
    const laneCount = Math.min(2, await laneInputs.count())
    for (let index = 0; index < laneCount; index += 1) {
      const input = laneInputs.nth(index)
      const current = Number(await input.inputValue())
      const edit = async () => {
        await clk(wf, page, input)
        await input.fill(String(current + 1))
        await input.press('Tab')
      }
      if (isLegacy) {
        await Promise.all([wrote(), edit()])
        await saved()
      } else {
        // Draft-only: the single Apply below is the save.
        await edit()
      }
    }

    if (!isLegacy) {
      await Promise.all([
        wrote(),
        clk(wf, page, editor.getByRole('button', { name: 'Apply', exact: true }).first()),
      ])
      await saved()
    }
    wf.ok = true
  } finally {
    detachNav()
    detachWrites()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

/** Priority 2 — copy a channel task template to another profile. */
async function copyTemplate(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detachNav = attachNavigationWatcher(page, wf)
  const detachWrites = attachWriteCounter(page, wf)
  try {
    await openTab('Profiles')
    // The copy control lives on a profile card ("Templates").
    const templatesButton = page.getByRole('button', { name: 'Templates', exact: true }).first()
    if (!(await templatesButton.count())) {
      wf.note = 'no copy control in /team'
      wf.error = 'no copy control in /team'
      return
    }
    await clk(wf, page, templatesButton)
    const dialog = page.locator('[role="dialog"]').filter({ hasText: /template/i })
    await dialog.waitFor({ timeout: 10000 })
    const copyHere = dialog.getByRole('button', { name: 'Copy', exact: true }).first()
    await Promise.all([
      waitForOk((url) => url.includes('/api/tasks/templates')),
      clk(wf, page, copyHere),
    ])
    wf.ok = true
  } finally {
    detachNav()
    detachWrites()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

/** Priority 3 — create tasks with profile/channel/assignee preselected. */
async function createTaskContext(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detachNav = attachNavigationWatcher(page, wf)
  const detachWrites = attachWriteCounter(page, wf)
  try {
    await openTab('Work')
    const title = page.getByLabel('Task title', { exact: true })
    await title.waitFor({ timeout: 10000 })

    // First task establishes the context.
    await fill(wf, page, title, `V17 QA task ${stamp()}`)
    const profileSelect = page.getByLabel('Profile', { exact: true })
    const profileValue = await firstOptionValue(profileSelect)
    await choose(wf, page, profileSelect, profileValue)
    const channelSelect = page.getByLabel('Channel', { exact: true })
    const channelValue = await firstOptionValue(channelSelect)
    if (channelValue) await choose(wf, page, channelSelect, channelValue)
    const chipRow = page.getByLabel('Template').locator('xpath=following-sibling::div[1]')
    const chips = chipRow.getByRole('button')
    if ((await page.locator('button[aria-pressed="true"]').count()) === 0) {
      await clk(wf, page, chips.first())
    }
    await Promise.all([
      waitForOk((url) => url.includes('/api/team/tasks')),
      clk(wf, page, page.getByRole('button', { name: /Assign task/ }).first()),
    ])

    // Second task: the context should still be selected.
    await fill(wf, page, title, `V17 QA task ${stamp()}`)
    const channelNow = await channelSelect.inputValue().catch(() => '')
    if (!channelNow) {
      const nextChannel = await firstOptionValue(channelSelect)
      if (nextChannel) await choose(wf, page, channelSelect, nextChannel)
    }
    if ((await page.locator('button[aria-pressed="true"]').count()) === 0) {
      await clk(wf, page, chips.first())
    }
    await Promise.all([
      waitForOk((url) => url.includes('/api/team/tasks')),
      clk(wf, page, page.getByRole('button', { name: /Assign task/ }).first()),
    ])
    wf.note = 'two tasks in a row'
    wf.ok = true
  } finally {
    detachNav()
    detachWrites()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

/** Priority 4 — inline edit target, assignee, due, priority, status. */
async function inlineEdit(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detachNav = attachNavigationWatcher(page, wf)
  const detachWrites = attachWriteCounter(page, wf)
  try {
    await openTab('Work')
    const row = page.locator('tbody tr').first()
    await row.waitFor({ timeout: 10000 })
    const selects = row.locator('select')
    // assignee + priority + status are the first, second and last selects.
    const assignee = selects.nth(0)
    const current = await assignee.inputValue()
    const options = await assignee.locator('option').evaluateAll((els) =>
      els.map((el) => el.value).filter(Boolean),
    )
    const next = options.find((value) => value !== current) ?? current
    await choose(wf, page, assignee, next)

    const due = row.locator('input[type="date"]').first()
    await fill(wf, page, due, '2026-12-20')
    await page.keyboard.press('Tab')

    const priority = selects.nth(1)
    const priorityOptions = await priority.locator('option').evaluateAll((els) =>
      els.map((el) => el.value).filter(Boolean),
    )
    const priorityCurrent = await priority.inputValue()
    await choose(wf, page, priority, priorityOptions.find((value) => value !== priorityCurrent) ?? priorityOptions[0])

    const status = selects.nth(2)
    const statusOptions = await status.locator('option').evaluateAll((els) =>
      els.map((el) => el.value).filter(Boolean),
    )
    const statusCurrent = await status.inputValue()
    await Promise.all([
      waitForOk((url) => /\/api\/team\/tasks\//.test(url)),
      choose(wf, page, status, statusOptions.find((value) => value !== statusCurrent) ?? statusOptions[0]),
    ])
    wf.ok = true
  } finally {
    detachNav()
    detachWrites()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

/** Priority 5 — change an assignment (transfer open work). */
async function reassign(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detachNav = attachNavigationWatcher(page, wf)
  const detachWrites = attachWriteCounter(page, wf)
  try {
    const transfer = page.getByRole('button', { name: /^Transfer( work)?$/ }).first()
    await transfer.waitFor({ timeout: 10000 })
    await clk(wf, page, transfer)
    // The transfer target select is the one whose label is "Transfer to".
    const targetSelect = page.locator('label').filter({ hasText: 'Transfer to' }).locator('select').first()
    await targetSelect.waitFor({ timeout: 10000 })
    const options = await targetSelect.locator('option').evaluateAll((els) =>
      els.map((el) => el.value).filter(Boolean),
    )
    if (options.length === 0) throw new Error('no transfer target')
    await choose(wf, page, targetSelect, options[0])
    const preview = page.getByRole('button', { name: 'Preview', exact: true })
    if (await preview.count()) {
      await clk(wf, page, preview)
      await page.getByRole('button', { name: /Transfer \d+ tasks/ }).waitFor({ timeout: 10000 })
    }
    await Promise.all([
      waitForOk((url) => url.includes('/api/team/assignments/transfer')),
      clk(wf, page, page.getByRole('button', { name: /Transfer \d+ tasks/ }).first()),
    ])
    wf.ok = true
  } finally {
    detachNav()
    detachWrites()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

/** Priority 6 — review incomplete work in one filter. */
async function reviewIncomplete(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detachNav = attachNavigationWatcher(page, wf)
  const detachWrites = attachWriteCounter(page, wf)
  try {
    await openTab('Work')
    const repFilter = page.getByLabel('Filter by person')
    if (await repFilter.count()) {
      const value = await firstOptionValue(repFilter)
      if (value) await choose(wf, page, repFilter, value)
      await page.waitForTimeout(400)
      wf.note = 'one rep filter'
      wf.ok = true
      return
    }
    // Baseline: leave /team for the rep 360 to see one rep's work.
    await goTeam()
    const link = page.locator('a[href^="/team/"]').first()
    await link.waitFor({ timeout: 10000 })
    await Promise.all([
      page.waitForURL((url) => /\/team\/[^/]+/.test(new URL(url).pathname), { timeout: 30000 }),
      clk(wf, page, link),
    ])
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.locator('a[href*="tab=work"]').first().click()
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.waitForSelector('h1', { timeout: 10000 })
    wf.note = 'rep 360 work tab'
    wf.ok = true
  } finally {
    detachNav()
    detachWrites()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

/** Priority 7 — put a rep on leave / inactive from the roster. */
async function absentEmployee(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detachNav = attachNavigationWatcher(page, wf)
  const detachWrites = attachWriteCounter(page, wf)
  try {
    const leave = page.getByRole('button', { name: 'Leave', exact: true }).first()
    if (await leave.count()) {
      await Promise.all([
        waitForOk((url) => url.includes('/api/team/availability')),
        clk(wf, page, leave),
      ])
      wf.note = 'one-click leave'
      wf.ok = true
      return
    }
    // Baseline: rep 360 → availability select → Save.
    const link = page.locator('a[href^="/team/"]').filter({ hasText: 'A Member' }).first()
    await link.waitFor({ timeout: 10000 })
    await Promise.all([
      page.waitForURL((url) => /\/team\/[^/]+/.test(new URL(url).pathname), { timeout: 30000 }),
      clk(wf, page, link),
    ])
    const availability = page.locator('#rep-availability')
    await availability.waitFor({ timeout: 10000 })
    const states = await availability.locator('option').evaluateAll((els) =>
      els.map((el) => el.value).filter(Boolean),
    )
    const current = await availability.inputValue()
    const next = states.find((value) => value !== current) ?? states[0]
    await choose(wf, page, availability, next)
    await Promise.all([
      waitForOk((url) => url.includes('/api/team/availability')),
      clk(wf, page, page.getByRole('button', { name: 'Save' }).first()),
    ])
    wf.note = 'rep 360 availability'
    wf.ok = true
  } finally {
    detachNav()
    detachWrites()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

/** Priority 8 — follow up with a rep. */
async function followUp(wf) {
  await goTeam()
  wf.startedAt = Date.now()
  const detachNav = attachNavigationWatcher(page, wf)
  const detachWrites = attachWriteCounter(page, wf)
  try {
    await clk(wf, page, page.getByRole('button', { name: 'Follow-up', exact: true }).first())
    const dialog = page.locator('[role="dialog"]').filter({ hasText: 'Assign task' })
    await dialog.waitFor({ timeout: 10000 })
    const titleInput = dialog.getByPlaceholder('What should they do?')
    await titleInput.waitFor({ timeout: 10000 })
    // The shared dialog resets its fields in an effect on open; let the
    // pre-filled title land before deciding whether to type.
    await page
      .waitForFunction(
        () => {
          const el = document.querySelector('input[placeholder="What should they do?"]')
          return Boolean(el && el.value.length > 0)
        },
        { timeout: 3000 },
      )
      .catch(() => {})
    // A roster follow-up arrives with the title pre-filled; only type when empty.
    if (!(await titleInput.inputValue())) {
      await fill(wf, page, titleInput, `V17 QA follow-up ${stamp()}`)
    }
    await Promise.all([
      waitForOk((url) => /\/api\/(?:team\/)?tasks(?:\/|$)/.test(url)),
      clk(wf, page, dialog.getByRole('button', { name: 'Assign' }).first()),
    ])
    wf.ok = true
  } finally {
    detachNav()
    detachWrites()
    wf.finishedAt = Date.now()
    await shot(wf)
  }
}

async function firstOptionValue(select) {
  const options = await select.locator('option').evaluateAll((els) =>
    els.map((el) => ({ value: el.value, text: el.textContent ?? '' })),
  )
  const usable = options.find((option) => option.value && option.text !== 'Any channel' && option.text !== 'No profile')
  if (!usable) return null
  return usable.value
}

// ── runner ──────────────────────────────────────────────────────────────────

const WORKFLOWS = [
  ['multi-activities', 'Assign multiple activities', multiActivities],
  ['copy-template', 'Copy template between profiles', copyTemplate],
  ['create-task-context', 'Create task with context', createTaskContext],
  ['inline-edit', 'Inline edit task fields', inlineEdit],
  ['reassign', 'Change assignment (transfer)', reassign],
  ['review-incomplete', 'Review incomplete work', reviewIncomplete],
  ['absent-employee', 'Manage absent employee', absentEmployee],
  ['follow-up', 'Follow up with rep', followUp],
]

await login()

const templateName = `V17 QA Recurring ${stamp()}`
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
  log(`  ${wf.ok ? '✓' : '✗'} clicks=${wf.clicks} selects=${wf.selects} fills=${wf.fills} writes=${wf.writes} time=${wf.timeMs}ms leftTeam=${wf.leftTeam}`)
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
    writes: results.reduce((sum, row) => sum + row.writes, 0),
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
console.log('V17 /team friction')
console.log(
  pad('workflow', 30),
  pad('clicks', 7),
  pad('selects', 8),
  pad('fills', 6),
  pad('writes', 7),
  pad('time', 9),
  pad('leftTeam', 9),
  'ok',
)
for (const row of results) {
  console.log(
    pad(row.label, 30),
    pad(row.clicks, 7),
    pad(row.selects, 8),
    pad(row.fills, 6),
    pad(row.writes, 7),
    pad(`${(row.timeMs / 1000).toFixed(1)}s`, 9),
    pad(row.leftTeam ? 'YES' : 'no', 9),
    row.ok ? '✓' : `✗ ${row.error ?? ''}`.slice(0, 60),
  )
}
console.log(
  pad('TOTAL', 30),
  pad(payload.totals.clicks, 7),
  pad('', 8),
  pad('', 6),
  pad(payload.totals.writes, 7),
  pad(`${(payload.totals.timeMs / 1000).toFixed(1)}s`, 9),
  pad(String(payload.totals.leftTeam), 9),
  `${payload.totals.ok}/${results.length}`,
)
console.log(`\nwrote ${OUT}`)
