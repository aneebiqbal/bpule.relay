/**
 * V17 accountability — daily BD lifecycle proof on the isolated staging clone.
 *
 *   RELAY_STAGING_DATABASE_URL=postgres://mac@127.0.0.1:5433/relay_v15_design \
 *     V17_BASE=http://127.0.0.1:3200 node scripts/qa/v17-accountability.mjs
 *
 * Runs the disposable V15 fixtures, then drives the real authenticated Team and
 * Today surfaces with Playwright and verifies the canonical stores directly.
 *
 * Assertions:
 *   1. working-day schedules are respected (no recurring work on a non-working day)
 *   2. a paused (deactivated) recurring template generates no work
 *   3. an inactive rep receives no new assignment
 *   4. REPLACE coverage: primary away → backup operates; primary returns → single
 *      ownership and history retained
 *   5. manual and system-recorded progress stay distinguishable
 *   6. recurring work is idempotent (stable key, one row per day/rep)
 *   7. a target edit never rewrites daily_accountability
 *   8. overdue and blocked work is immediately visible to the owner
 *
 * No external message is sent and no real application is submitted. The target
 * is refused unless it is a local disposable database.
 *
 * NOTE (file ownership): `scripts/qa/**` belongs to WS1 (prod). This file is
 * named `v17-accountability.mjs` because the V17 contract assigns the
 * accountability evidence here; it is the only `scripts/qa/v17*` file this
 * workstream creates. See docs/v17/accountability.md.
 */
import { chromium } from 'playwright'
import pg from 'pg'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const BASE = process.env.V17_BASE ?? 'http://127.0.0.1:3200'
const DB_URL =
  process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_v15_design'
const PASSWORD = process.env.V17_PASSWORD ?? 'staging-password-1'
const RUN = process.env.V17_RUN ?? new Date().toISOString().replace(/[:.]/g, '-')
const OUT = path.join('qa-artifacts', 'v17', `accountability-${RUN}`)
fs.mkdirSync(OUT, { recursive: true })

if (/aivencloud|relay_prod/i.test(DB_URL) || !/127\.0\.0\.1|localhost/.test(DB_URL)) {
  console.error(`refusing a non-local database target: ${DB_URL}`)
  process.exit(2)
}

// Fixture ids (scripts/qa/v15-fixtures.mjs).
const ORG = '0a000000-4000-8000-0000-000000000001'
const REP_OWNER = '0a000000-4000-8000-0000-000000000001'
const REP_ADMIN = '0a000000-4000-8000-0000-000000000002'
const REP_MANAGER = '0a000000-4000-8000-0000-000000000003'
const REP_MEMBER = '0a000000-4000-8000-0000-000000000004'
const REP_SUSPENDED = '0a000000-4000-8000-0000-000000000005'
const P_LINKED = '0d000000-4000-8000-0000-000000000001'
const I_LINKED = '0e000000-4000-8000-0000-000000000001'
const I_UPWORK = '0e000000-4000-8000-0000-000000000002'
const COVERAGE_ID = '0d000000-4000-8000-0000-000000000099'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const results = []
const log = (...args) => console.log('[v17-accountability]', ...args)

function record(id, title, ok, detail) {
  results.push({ id, title, ok, detail })
  log(`${ok ? 'ok  ' : 'FAIL'} ${id}. ${title}${detail ? ` — ${detail}` : ''}`)
}

async function step(id, title, fn) {
  try {
    const detail = await fn()
    record(id, title, true, detail)
    return true
  } catch (err) {
    record(id, title, false, err instanceof Error ? err.message : String(err))
    return false
  }
}

const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

/** A Next error page means the request never rendered; retry rather than assert. */
const isErrorPage = (body) =>
  /Application error|Internal Server Error|AuthDatabaseError|too many clients/i.test(body)

/** Raw assigned-task UUID from a unified id (`assigned:<uuid>`). */
const rawId = (id) => (typeof id === 'string' && id.startsWith('assigned:') ? id.slice('assigned:'.length) : id)

/** Check/uncheck an assignee checkbox by its own label text (nested labels). */
async function setAssignee(dialog, name, checked) {
  const boxes = dialog.locator('input[type="checkbox"]')
  const count = await boxes.count()
  for (let i = 0; i < count; i += 1) {
    const text = await boxes
      .nth(i)
      .evaluate((el) => el.closest('label')?.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    if (text === name) {
      if (checked) await boxes.nth(i).check()
      else await boxes.nth(i).uncheck()
      return
    }
  }
  throw new Error(`assignee checkbox "${name}" not found`)
}

// ── Fixtures ────────────────────────────────────────────────────────────────

if (process.env.V17_SKIP_FIXTURES !== '1') {
  log('reseeding disposable fixtures…')
  execFileSync(process.execPath, ['scripts/qa/v15-fixtures.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, RELAY_STAGING_DATABASE_URL: DB_URL },
    stdio: 'inherit',
  })
}

const db = new pg.Client({ connectionString: DB_URL })
await db.connect()

const orgRow = await db.query(
  `select timezone, working_days from organizations where id = $1`,
  [ORG],
)
const TIMEZONE = orgRow.rows[0]?.timezone ?? 'UTC'
const WORKING_DAYS = Array.isArray(orgRow.rows[0]?.working_days) ? orgRow.rows[0].working_days : [1, 2, 3, 4, 5]
const today = new Date().toISOString().slice(0, 10)

function weekday(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}
function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
function isWorking(date) {
  return WORKING_DAYS.includes(weekday(date))
}
/** The next date (within 14 days) that is / is not a working day. */
function nextDateWith(working, from = today) {
  for (let i = 0; i < 14; i += 1) {
    const candidate = addDays(from, i)
    if (isWorking(candidate) === working) return candidate
  }
  throw new Error('no matching date in 14 days')
}
const WORK_DATE = nextDateWith(true, addDays(today, 1))
const OFF_DATE = nextDateWith(false, addDays(today, 1))
log(`today=${today} working=${isWorking(today)} workDate=${WORK_DATE} offDate=${OFF_DATE}`)

// Deterministic task state for this run. Scoped to the disposable fixture org;
// the fixtures reset does not clear templates, so without this a prior run's
// active template would add occurrences and break the idempotency counts.
await db.query(`delete from task_events where organization_id = $1`, [ORG])
await db.query(`delete from assigned_tasks where organization_id = $1`, [ORG])
await db.query(`delete from task_templates where organization_id = $1`, [ORG])

// ── Browser actors ──────────────────────────────────────────────────────────

const browser = await chromium.launch()

class Actor {
  constructor(name, email) {
    this.name = name
    this.email = email
  }
  async start() {
    this.context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    this.page = await this.context.newPage()
    this.page.on('pageerror', (error) => log(`pageerror:${this.name}`, error.message))
    return this
  }
  async close() {
    await this.context?.close().catch(() => {})
  }
  async login() {
    await this.page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
    await this.page.waitForSelector('#login-email', { timeout: 60_000 })
    await sleep(800)
    await this.page.locator('#login-email').fill(this.email)
    await this.page.locator('#login-password').fill(PASSWORD)
    await this.page.waitForFunction(
      () => !document.querySelector('button.auth-submit')?.hasAttribute('disabled'),
      null,
      { timeout: 30_000 },
    )
    await this.page.locator('button.auth-submit').click()
    await this.page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 60_000 })
    await sleep(1000)
    return this.page.url()
  }
  async goto(route) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await this.page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {})
      await sleep(3000)
      if (this.page.url().includes('/login')) await this.login()
      const body = await this.body()
      if (!isErrorPage(body)) return
      log(`${this.name} hit an error page on ${route}; reloading`)
      await sleep(1500)
    }
  }
  /** Poll the rendered body until it contains `text` (heavy pages render in stages). */
  async waitForBody(text, timeout = 30_000) {
    const start = Date.now()
    let body = ''
    while (Date.now() - start < timeout) {
      body = await this.body()
      if (body.includes(text)) return body
      if (isErrorPage(body)) {
        log(`${this.name} hit an error page waiting for "${text}"; reloading`)
        await this.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
        await sleep(2500)
        continue
      }
      await sleep(500)
    }
    throw new Error(`page never rendered "${text}"`)
  }
  async body() {
    return this.page.locator('body').innerText()
  }
  async shot(tag) {
    await this.page.screenshot({ path: path.join(OUT, `${tag}.png`) }).catch(() => {})
  }
  async ensureLoggedIn() {
    const status = await this.context.request.fetch(`${BASE}/api/me/status`)
    if (status.status() === 401) await this.login()
  }
  async api(method, route, body) {
    let result = { status: 0, json: {} }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await this.context.request.fetch(`${BASE}${route}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        data: body ? JSON.stringify(body) : undefined,
      })
      const json = await response.json().catch(() => ({}))
      result = { status: response.status(), json }
      // A 500 on a read is usually a transient pool exhaustion; retry it.
      // A 401 means the shared clone was reseeded mid-run; re-authenticate.
      if (result.status === 401) {
        log(`${this.name} session expired; re-authenticating`)
        await this.login()
        continue
      }
      if (method !== 'GET' || response.status() !== 500) return result
      log(`${this.name} GET ${route} returned 500; retrying`)
      await sleep(1500)
    }
    return result
  }
}

const owner = await new Actor('owner', 'owner.stg@org-a.test').start()
const member = await new Actor('member', 'member.stg@org-a.test').start()
const manager = await new Actor('manager', 'manager.stg@org-a.test').start()

const TASK_TITLE = `V17 lifecycle task ${RUN.slice(-6)}`
const DAILY_TITLE = `V17 daily recurring ${RUN.slice(-6)}`
const PAUSED_TITLE = `V17 paused recurring ${RUN.slice(-6)}`
const OVERDUE_TITLE = `V17 overdue task ${RUN.slice(-6)}`
const BLOCKED_TITLE = `V17 blocked task ${RUN.slice(-6)}`

// ── 1. Owner assigns work ───────────────────────────────────────────────────

await step('assign', 'Owner assigns work on the Team surface and the rep sees it', async () => {
  const url = await owner.login()
  assert(!url.includes('/login'), 'owner login failed')
  await owner.goto('/tasks?assign=1')
  const dialog = owner.page.locator('[role="dialog"]').first()
  await dialog.waitFor({ state: 'visible', timeout: 30_000 })
  // The composer defaults to the first rep; make the assignee exactly A Member.
  await setAssignee(dialog, 'A Admin', false)
  await setAssignee(dialog, 'A Member', true)
  await dialog.locator('input[placeholder="What should they do?"]').fill(TASK_TITLE)
  await dialog.getByRole('button', { name: 'Assign', exact: true }).click()
  await owner.page.waitForTimeout(2000)

  const listed = await owner.api('GET', `/api/tasks?assignee=${REP_MEMBER}`)
  assert(listed.status === 200, `task list failed: ${listed.status}`)
  const match = (listed.json.tasks ?? []).find((task) => task.title === TASK_TITLE)
  assert(match, 'assigned task not found in the canonical task list')
  assert(match.status === 'OPEN', `expected OPEN, got ${match.status}`)
  assert(match.assigneeRepId === REP_MEMBER, 'assignee is not the member')

  await owner.goto('/dashboard')
  const body = await owner.waitForBody('Who needs attention')
  assert(body.includes(TASK_TITLE), 'owner Team surface does not show the assigned task')
  await owner.shot('01-owner-assigned')
  return `task ${match.id} OPEN for member`
})

// ── 2. Rep sees today's assignments and completes the work ──────────────────

let completedTaskId = null
await step('complete', 'Rep sees today\'s assignment and completes it; owner sees accurate progress', async () => {
  const url = await member.login()
  assert(!url.includes('/login'), 'member login failed')
  await member.goto('/dashboard')
  const body = await member.waitForBody(TASK_TITLE)
  assert(body.includes(TASK_TITLE), 'rep Today does not show the assignment')
  const myTasks = member.page.locator('section[aria-label="My tasks"]')
  assert(await myTasks.getByRole('button', { name: 'Mark done' }).count() > 0, 'no completion control')
  await member.shot('02-member-sees-task')
  await myTasks.getByRole('button', { name: 'Mark done' }).first().click()
  await member.page.waitForTimeout(2500)

  const after = await member.api('GET', `/api/tasks?assignee=${REP_MEMBER}&includeCompleted=1`)
  const done = (after.json.tasks ?? []).find((task) => task.title === TASK_TITLE)
  completedTaskId = done?.id ?? null
  assert(done, 'completed task missing from the list')
  assert(done.status === 'DONE', `expected DONE, got ${done.status}`)

  // The owner's Team queue is the same canonical list: the completed task leaves
  // the open queue and the open count drops.
  await owner.goto('/dashboard')
  const ownerBody = await owner.waitForBody('Who needs attention')
  assert(!ownerBody.includes(TASK_TITLE), 'completed task is still in the owner open queue')
  const openMatch = ownerBody.match(/(\d+) open · overdue first/)
  assert(openMatch, 'owner open-work count not found')
  await owner.shot('03-owner-after-complete')
  return `task ${done.id} DONE; owner open count ${openMatch[1]}`
})

// ── 3. Overdue and blocked work is immediately visible to the owner ─────────

await step('overdue-blocked', 'Overdue and blocked work is immediately visible to the owner', async () => {
  const past = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
  const overdue = await owner.api('POST', '/api/tasks', {
    assigneeRepId: REP_MEMBER,
    kind: 'CUSTOM',
    title: OVERDUE_TITLE,
    dueAt: past,
  })
  assert(overdue.status === 201, `overdue task create failed: ${overdue.status} ${JSON.stringify(overdue.json)}`)
  const blocked = await owner.api('POST', '/api/tasks', {
    assigneeRepId: REP_MEMBER,
    kind: 'CUSTOM',
    title: BLOCKED_TITLE,
  })
  assert(blocked.status === 201, `blocked task create failed: ${blocked.status}`)
  const blockedId = rawId(blocked.json.tasks?.[0]?.id)
  const wait = await owner.api('PATCH', `/api/tasks/${blockedId}`, { action: 'waiting', waitingOn: 'ADMIN' })
  assert(wait.status === 200, `mark blocked failed: ${wait.status} ${JSON.stringify(wait.json)}`)
  assert(wait.json.task.status === 'WAITING', 'task is not WAITING')

  await owner.goto('/dashboard')
  const body = await owner.waitForBody('Who needs attention')
  assert(body.includes(OVERDUE_TITLE), 'overdue task not visible to owner')
  assert(body.includes(BLOCKED_TITLE), 'blocked task not visible to owner')
  assert(body.includes('Overdue'), 'overdue chip not rendered')
  assert(body.includes('Blocked'), 'blocked chip not rendered')
  const summary = body.match(/(\d+) overdue · (\d+) blocked/)
  assert(summary, 'attention summary missing overdue/blocked counts')
  await owner.shot('04-owner-overdue-blocked')
  return `summary "${summary[0]}"`
})

// ── 4. Working-day schedule ────────────────────────────────────────────────

await step('working-day', 'Working-day schedule: no recurring work on a non-working day', async () => {
  const created = await owner.api('POST', '/api/tasks', {
    assigneeRepId: REP_MEMBER,
    kind: 'CUSTOM',
    title: DAILY_TITLE,
    recurrence: 'DAILY',
    dueAt: null,
  })
  assert(created.status === 201, `recurring create failed: ${created.status} ${JSON.stringify(created.json)}`)
  const templateId = created.json.template?.id
  assert(templateId, 'recurring template not created')

  // Non-working date: nothing is generated, even for DAILY.
  const off = await owner.api('POST', '/api/tasks/recur', { businessDate: OFF_DATE })
  assert(off.status === 200, `recur failed: ${off.status}`)
  assert(off.json.created === 0, `expected 0 on non-working ${OFF_DATE}, got ${off.json.created}`)

  // Working date: generated exactly once, then idempotent.
  const on = await owner.api('POST', '/api/tasks/recur', { businessDate: WORK_DATE })
  assert(on.status === 200, `recur failed: ${on.status}`)
  assert(on.json.created === 1, `expected 1 on working ${WORK_DATE}, got ${on.json.created}`)
  const again = await owner.api('POST', '/api/tasks/recur', { businessDate: WORK_DATE })
  assert(again.status === 200, `recur replay failed: ${again.status}`)
  assert(again.json.created === 0, `replay created ${again.json.created}`)
  assert(again.json.skipped >= 1, 'replay did not skip the existing occurrence')

  const rows = await db.query(
    `select count(*)::int as n from assigned_tasks
     where organization_id = $1 and recurrence_template_id = $2 and recurrence_key like $3`,
    [ORG, templateId, `%:${WORK_DATE}:%`],
  )
  assert(rows.rows[0].n === 1, `expected exactly 1 stored occurrence, got ${rows.rows[0].n}`)
  return `${OFF_DATE} created 0; ${WORK_DATE} created 1 then 0; stored rows ${rows.rows[0].n}`
})

// ── 5. Paused recurring work ────────────────────────────────────────────────

await step('paused', 'A paused (deactivated) recurring template generates no work', async () => {
  const created = await owner.api('POST', '/api/tasks', {
    assigneeRepId: REP_MEMBER,
    kind: 'CUSTOM',
    title: PAUSED_TITLE,
    recurrence: 'WEEKDAYS',
    dueAt: null,
  })
  assert(created.status === 201, `recurring create failed: ${created.status}`)
  const templateId = created.json.template?.id
  await db.query(`update task_templates set active = false where id = $1`, [templateId])

  const paused = await owner.api('POST', '/api/tasks/recur', { businessDate: WORK_DATE })
  assert(paused.status === 200, `recur failed: ${paused.status}`)
  assert(paused.json.created === 0, `paused template created ${paused.json.created}`)
  const rows = await db.query(
    `select count(*)::int as n from assigned_tasks
     where organization_id=$1 and recurrence_template_id=$2 and recurrence_key like $3`,
    [ORG, templateId, `%:${WORK_DATE}:%`],
  )
  assert(rows.rows[0].n === 0, `paused template stored ${rows.rows[0].n} rows for ${WORK_DATE}`)

  // Reactivating resumes generation — the pause is a dated intent, not a deletion.
  await db.query(`update task_templates set active = true where id = $1`, [templateId])
  const resumed = await owner.api('POST', '/api/tasks/recur', { businessDate: WORK_DATE })
  assert(resumed.json.created === 1, `reactivated template created ${resumed.json.created}`)
  return `paused created 0 (0 rows); reactivated created ${resumed.json.created}`
})

// ── 6. Inactive reps receive no new work ────────────────────────────────────

await step('inactive', 'Inactive reps receive no new assignments', async () => {
  await db.query(`update reps set active = false where id = $1`, [REP_SUSPENDED])
  const direct = await owner.api('POST', '/api/tasks', {
    assigneeRepId: REP_SUSPENDED,
    kind: 'CUSTOM',
    title: `V17 inactive ${RUN.slice(-6)}`,
  })
  assert(direct.status === 403, `inactive direct assign returned ${direct.status}`)

  const recurring = await owner.api('POST', '/api/tasks', {
    assigneeRepId: REP_SUSPENDED,
    kind: 'CUSTOM',
    title: `V17 inactive recurring ${RUN.slice(-6)}`,
    recurrence: 'DAILY',
    dueAt: null,
  })
  assert(recurring.status === 201, `recurring create failed: ${recurring.status}`)
  const templateId = recurring.json.template?.id
  const generated = await owner.api('POST', '/api/tasks/recur', { businessDate: WORK_DATE })
  assert(generated.json.created === 0, `inactive assignee generated ${generated.json.created}`)
  const rows = await db.query(
    `select count(*)::int as n from assigned_tasks where organization_id=$1 and recurrence_template_id=$2`,
    [ORG, templateId],
  )
  assert(rows.rows[0].n === 0, `inactive assignee stored ${rows.rows[0].n} rows`)

  // The composer must not offer the inactive rep.
  await owner.goto('/tasks?assign=1')
  const dialog = owner.page.locator('[role="dialog"]').first()
  await dialog.waitFor({ state: 'visible', timeout: 30_000 })
  const names = await dialog.locator('input[type="checkbox"]').evaluateAll((inputs) =>
    inputs.map((input) => input.closest('label')?.textContent?.trim() ?? ''),
  )
  assert(!names.some((name) => name.includes('A Suspended')), 'inactive rep still offered in the composer')
  await owner.page.keyboard.press('Escape')
  await db.query(`update reps set active = true where id = $1`, [REP_SUSPENDED])
  return `direct 403; recurring stored 0; composer excluded the inactive rep`
})

// ── 7. Backup coverage ──────────────────────────────────────────────────────

await step('coverage', 'REPLACE coverage: backup operates while primary is away; primary returns with history', async () => {
  // History that predates the coverage window and must survive it.
  await db.query(
    `insert into daily_accountability
       (organization_id, rep_id, revenue_identity_id, activity_type, target_date, target_count, completed_count, status, closed, source_event_ids, created_at, updated_at)
     values ($1,$2,$3,'connection_request',$4,20,3,'on_track',false,'{activity:hist:id-1}',now(),now())
     on conflict (rep_id, revenue_identity_id, activity_type, target_date)
     do update set completed_count = 3, source_event_ids = '{activity:hist:id-1}'`,
    [ORG, REP_MANAGER, I_LINKED, today],
  )
  const before = await db.query(
    `select completed_count from daily_accountability where organization_id=$1 and rep_id=$2 and revenue_identity_id=$3 and target_date=$4`,
    [ORG, REP_MANAGER, I_LINKED, today],
  )
  assert(before.rows[0]?.completed_count === 3, 'history seed failed')

  // Primary (manager) away: REPLACE coverage to the member.
  const managerUrl = await manager.login()
  assert(!managerUrl.includes('/login'), 'manager login failed')
  await db.query(
    `insert into coverage_assignments
       (id, organization_id, profile_id, primary_rep_id, covering_rep_id, effective_from, effective_until,
        reason, status, coverage_mode, approved_by, created_by, created_at, updated_at)
     values ($1,$2,$3,$4,$5,$6,null,'V17 coverage','ACTIVE','REPLACE',$7,$7,now(),now())
     on conflict (id) do update set
       coverage_mode='REPLACE', status='ACTIVE', effective_from=$6, effective_until=null, revoked_at=null`,
    [COVERAGE_ID, ORG, P_LINKED, REP_MANAGER, REP_MEMBER, today, REP_OWNER],
  )

  // Canonical execution scope: the primary is excluded, the backup operates.
  const managerScope = await manager.api('GET', '/api/rep/assigned-profiles')
  assert(managerScope.status === 200, `manager scope failed: ${managerScope.status}`)
  const managerIds = (managerScope.json.profiles ?? []).map((row) => row.identity.id)
  assert(!managerIds.includes(I_LINKED), 'primary still executes the replaced identity')

  const memberScope = await member.api('GET', '/api/rep/assigned-profiles')
  assert(memberScope.status === 200, `member scope failed: ${memberScope.status}`)
  const covered = (memberScope.json.profiles ?? []).find((row) => row.identity.id === I_LINKED)
  assert(covered, 'backup does not execute the covered identity')
  assert(covered.access === 'coverage', `expected coverage access, got ${covered.access}`)

  await manager.goto('/dashboard')
  await manager.waitForBody('Who needs attention')
  const managerBody = await manager.body()
  assert(!managerBody.includes('A LinkedIn'), 'primary still sees the replaced identity')

  await member.goto('/dashboard')
  try {
    await member.waitForBody('A LinkedIn')
  } catch (error) {
    await member.shot('05-member-covered-fail')
    const fallback = await member.body()
    throw new Error(
      `backup does not see the covered identity (body ${fallback.length} chars, has A LinkedIn=${fallback.includes('A LinkedIn')})`,
    )
  }
  await member.shot('05-member-covered')

  // Primary returns: coverage expires, ownership is unchanged, history remains.
  await db.query(`update coverage_assignments set effective_until = $1 where id = $2`, [addDays(today, -1), COVERAGE_ID])
  const restored = await manager.api('GET', '/api/rep/assigned-profiles')
  assert(restored.status === 200, `manager scope after restore failed: ${restored.status}`)
  const restoredRow = (restored.json.profiles ?? []).find((row) => row.identity.id === I_LINKED)
  assert(restoredRow, 'primary did not regain the identity after coverage ended')
  assert(restoredRow.access === 'primary', `expected primary access, got ${restoredRow.access}`)

  const owners = await db.query(
    `select role, active from profile_coverage where organization_id=$1 and profile_id=$2 order by role`,
    [ORG, P_LINKED],
  )
  const primaries = owners.rows.filter((row) => row.role === 'PRIMARY' && row.active)
  assert(primaries.length === 1, `expected exactly one active PRIMARY, got ${primaries.length}`)

  const after = await db.query(
    `select completed_count from daily_accountability where organization_id=$1 and rep_id=$2 and revenue_identity_id=$3 and target_date=$4`,
    [ORG, REP_MANAGER, I_LINKED, today],
  )
  assert(after.rows[0]?.completed_count === 3, 'history was rewritten by the coverage window')
  await manager.goto('/dashboard')
  await manager.waitForBody('Who needs attention')
  await manager.shot('06-manager-restored')
  return 'primary excluded while covered; restored after as primary; 1 PRIMARY; history 3 retained'
})

// ── 8. Manual vs system progress ────────────────────────────────────────────

await step('manual-system', 'Manual and system-recorded progress stay distinguishable', async () => {
  await db.query(
    `insert into daily_accountability
       (organization_id, rep_id, revenue_identity_id, activity_type, target_date, target_count, completed_count, status, closed, source_event_ids, created_at, updated_at)
     values ($1,$2,$3,'dm',$4,10,1,'on_track',false,'{manual:id-1:dm:v17}',now(),now()),
            ($1,$2,$3,'proposal',$4,10,1,'on_track',false,'{reply:msg-1:id-1}',now(),now())
     on conflict (rep_id, revenue_identity_id, activity_type, target_date)
     do update set source_event_ids = excluded.source_event_ids`,
    [ORG, REP_MEMBER, I_LINKED, today],
  )
  await member.goto('/dashboard')
  const body = await member.waitForBody('Completed activities')
  const match = body.match(/(\d+) manual · (\d+) system/)
  assert(match, 'completed-activities origin hint not found')
  assert(Number(match[1]) >= 1, `expected at least 1 manual, got ${match[1]}`)
  assert(Number(match[2]) >= 1, `expected at least 1 system, got ${match[2]}`)
  await member.shot('07-manual-system')
  return `completed activities "${match[0]}"`
})

// ── 9. Target edit leaves history intact ────────────────────────────────────

await step('target-edit', 'A target edit does not rewrite daily_accountability', async () => {
  // Historical rows for a past date.
  const historyDate = addDays(today, -3)
  await db.query(
    `insert into daily_accountability
       (organization_id, rep_id, revenue_identity_id, activity_type, target_date, target_count, completed_count, status, closed, source_event_ids, created_at, updated_at)
     values ($1,$2,$3,'proposal',$4,8,5,'on_track',true,'{activity:past:id-1}',now(),now())
     on conflict (rep_id, revenue_identity_id, activity_type, target_date) do nothing`,
    [ORG, REP_MEMBER, I_UPWORK, historyDate],
  )
  const snapshot = await db.query(
    `select completed_count, target_count, status, closed from daily_accountability
     where organization_id=$1 and rep_id=$2 and revenue_identity_id=$3 and target_date=$4`,
    [ORG, REP_MEMBER, I_UPWORK, historyDate],
  )
  assert(snapshot.rows.length === 1, 'history row missing')

  // Edit an assigned task's quantity target.
  const created = await owner.api('POST', '/api/tasks', {
    assigneeRepId: REP_MEMBER,
    kind: 'CUSTOM',
    title: `V17 target edit ${RUN.slice(-6)}`,
    quantityTarget: 4,
  })
  const taskId = rawId(created.json.tasks?.[0]?.id)
  const edited = await owner.api('PATCH', `/api/tasks/${taskId}`, {
    action: 'edit',
    quantityTarget: 9,
  })
  assert(edited.status === 200, `target edit failed: ${edited.status} ${JSON.stringify(edited.json)}`)
  assert(edited.json.task.quantityTarget === 9, 'quantity target not updated')

  // Edit a plan lane's target too.
  await db.query(
    `update daily_target_plans set target_count = 99 where organization_id=$1 and revenue_identity_id=$2 and activity_type='proposal'`,
    [ORG, I_UPWORK],
  )

  const after = await db.query(
    `select completed_count, target_count, status, closed from daily_accountability
     where organization_id=$1 and rep_id=$2 and revenue_identity_id=$3 and target_date=$4`,
    [ORG, REP_MEMBER, I_UPWORK, historyDate],
  )
  assert(after.rows.length === 1, 'history row disappeared')
  assert(
    JSON.stringify(after.rows[0]) === JSON.stringify(snapshot.rows[0]),
    `history changed: ${JSON.stringify(snapshot.rows[0])} → ${JSON.stringify(after.rows[0])}`,
  )
  return `history row unchanged (${JSON.stringify(after.rows[0])})`
})

// ── Evidence ────────────────────────────────────────────────────────────────

const passed = results.filter((row) => row.ok).length
const report = {
  run: RUN,
  base: BASE,
  database: DB_URL,
  today,
  isWorkingDay: isWorking(today),
  workDate: WORK_DATE,
  offDate: OFF_DATE,
  passed,
  failed: results.length - passed,
  results,
}
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))
const markdown = `# V17 accountability lifecycle — ${RUN}

- App: ${BASE}
- Database: ${DB_URL}
- Today: ${today} (${isWorking(today) ? 'working day' : 'non-working day'})
- Working date probed: ${WORK_DATE}
- Non-working date probed: ${OFF_DATE}
- Result: ${passed}/${results.length} assertions passed

| # | Assertion | Result | Detail |
|---|---|---|---|
${results.map((row) => `| ${row.id} | ${row.title} | ${row.ok ? 'ok' : 'FAIL'} | ${String(row.detail ?? '').replace(/\|/g, '\\|')} |`).join('\n')}
`
fs.writeFileSync(path.join(OUT, 'report.md'), markdown)

await Promise.all([owner.close(), member.close(), manager.close()])
await browser.close()
await db.end()

log(`evidence: ${path.join(OUT, 'report.md')}`)
if (results.some((row) => !row.ok)) {
  log(`${results.length - passed} assertion(s) failed`)
  process.exitCode = 1
} else {
  log('all assertions passed')
}
