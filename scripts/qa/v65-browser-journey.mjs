#!/usr/bin/env node
/**
 * RELAY V6.5 — authenticated browser journey (Admin → Rep).
 *
 *   node scripts/qa/v65-browser-journey.mjs [base] [shotsDir]
 *
 * Runs against the throwaway `relay_browser_qa` database and the staging users
 * from scripts/qa/staging-fixtures.mjs. It drives the REAL server routes with a
 * REAL Better Auth session (page.evaluate fetch, never a mock), takes desktop
 * and mobile screenshots, and reconciles the last step against direct SQL.
 *
 * Never run this against production: it requires the disposable database.
 */
import { chromium } from 'playwright'
import pg from 'pg'
import { mkdirSync } from 'node:fs'

const base = process.argv[2] ?? 'http://localhost:3210'
const shots = process.argv[3] ?? 'docs/qa-shots'
mkdirSync(shots, { recursive: true })

const PASSWORD = 'staging-password-1'
const ORG_A = '0a000000-4000-8000-0000-000000000001'
const ADMIN = '0a000000-4000-8000-0000-000000000002'
const MANAGER = '0a000000-4000-8000-0000-000000000003'
const MEMBER = '0a000000-4000-8000-0000-000000000004'
const PROFILE = '0d000000-4000-8000-0000-000000000001'
const IDENTITY = '0e000000-4000-8000-0000-000000000001'
const B_OWNER = '0b000000-4000-8000-0000-000000000011'

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const browser = await chromium.launch()

async function signIn(email) {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
    await page.locator('#login-email').fill(email)
    await page.locator('#login-password').fill(PASSWORD)
    await page.locator('button.auth-submit').click()
    try {
      await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30_000 })
      return { ctx, page }
    } catch (error) {
      if (attempt === 2) {
        const body = await page.locator('body').innerText().catch(() => '')
        throw new Error(`sign-in failed for ${email} at ${page.url()}: ${body.slice(0, 200)}`)
      }
    }
  }
  throw new Error(`sign-in failed for ${email}`)
}

const api = (page, path, init) =>
  page.evaluate(
    async ({ path, init }) => {
      const response = await fetch(path, init)
      let body = null
      try {
        body = await response.json()
      } catch {}
      return { status: response.status, body }
    },
    { path, init },
  )

const json = (method, payload) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
})

// Short-lived read connection for the SQL reconciliation.
async function ledgerCompleted(repId = MEMBER) {
  const db = new pg.Client({ connectionString: process.env.QA_DATABASE_URL })
  await db.connect()
  try {
    const rows = await db.query(
      `select coalesce(sum(completed_count), 0)::int as completed
         from daily_accountability
        where organization_id = $1 and target_date = $2 and rep_id = $3`,
      [ORG_A, today(), repId],
    )
    return rows.rows[0].completed
  } finally {
    await db.end()
  }
}

const shot = async (page, name) => {
  await page.screenshot({ path: `${shots}/${name}`, fullPage: false })
}

const today = () => new Date().toISOString().slice(0, 10)

// The API returns the client-facing unified id (`assigned:<uuid>`); the task
// routes address the raw row id.
const rawTaskId = (value) => (typeof value === 'string' ? value.replace(/^assigned:/, '') : null)

try {
  // ── Admin side ──────────────────────────────────────────────────────────
  const admin = await signIn('admin.stg@org-a.test')
  check('admin signs in', !admin.page.url().includes('/login'), admin.page.url())

  await admin.page.goto(`${base}/dashboard`, { waitUntil: 'domcontentloaded' })
  await admin.page.waitForTimeout(1200)
  await shot(admin.page, '01-admin-dashboard.png')
  check('admin dashboard renders', (await admin.page.content()).includes('Dashboard'))

  await admin.page.goto(`${base}/team`, { waitUntil: 'domcontentloaded' })
  await admin.page.waitForTimeout(1500)
  await shot(admin.page, '02-admin-team.png')
  check('admin team command center renders', (await admin.page.content()).includes('Command Center'))

  await admin.page.goto(`${base}/admin/targets`, { waitUntil: 'domcontentloaded' })
  await admin.page.waitForTimeout(1500)
  await shot(admin.page, '03-admin-targets.png')
  check('admin work setup renders', (await admin.page.content()).length > 2000)

  // Assign the profile: MEMBER primary, MANAGER operator (real route, dry run first).
  const dry = await api(admin.page, '/api/team/assignments', json('POST', {
    dryRun: true,
    items: [{ profileId: PROFILE, primaryRepId: MEMBER, operators: [{ repId: MANAGER }], backups: [] }],
  }))
  check('assignment dry run reports ready', dry.status === 200 && dry.body?.results?.[0]?.ok === true, JSON.stringify(dry.body?.results?.[0]?.errors ?? []))

  const assigned = await api(admin.page, '/api/team/assignments', json('POST', {
    items: [{ profileId: PROFILE, primaryRepId: MEMBER, operators: [{ repId: MANAGER }], backups: [] }],
  }))
  check('admin assigns profile to rep', assigned.status === 200 && assigned.body?.results?.[0]?.ok === true, JSON.stringify(assigned.body))

  // Assign a task to the rep.
  const task = await api(admin.page, '/api/tasks', json('POST', {
    assigneeRepId: MEMBER,
    kind: 'REVIEW',
    title: 'V6.5 browser journey task',
    profileId: PROFILE,
    revenueIdentityId: IDENTITY,
  }))
  const taskId = rawTaskId(task.body?.task?.id)
  check('admin assigns a task', (task.status === 200 || task.status === 201) && Boolean(taskId), taskId ?? JSON.stringify(task.body))

  // ── Rep side ────────────────────────────────────────────────────────────
  const member = await signIn('member.stg@org-a.test')
  check('rep signs in', !member.page.url().includes('/login'), member.page.url())

  await member.page.goto(`${base}/tasks`, { waitUntil: 'domcontentloaded' })
  await member.page.waitForTimeout(1800)
  await shot(member.page, '04-member-tasks.png')
  check('rep sees the assigned task', (await member.page.content()).includes('V6.5 browser journey task'))

  const completed = taskId
    ? await api(member.page, `/api/tasks/${taskId}`, json('PATCH', { action: 'complete' }))
    : { status: 0, body: null }
  check('rep completes the task', completed.status === 200 && completed.body?.task?.status === 'DONE', JSON.stringify(completed.body?.task?.status ?? completed.body))

  const before = await ledgerCompleted()
  // A run-unique evidence reference: repeated requests collapse (the point of
  // the fix), so each run needs its own key to observe a fresh credit.
  const runKey = `browser-journey:dm:member:${Date.now()}`
  const activity = await api(member.page, '/api/accountability/event', json('POST', {
    revenueIdentityId: IDENTITY,
    activityType: 'dm',
    sourceEventId: runKey,
  }))
  check('rep records one valid activity', activity.status === 200 && activity.body?.recorded === true, JSON.stringify(activity.body))
  const after = await ledgerCompleted()
  check('the ledger credits exactly one action', after - before === 1, `${before} → ${after}`)

  // Admin dashboard reflects the credit.
  await admin.page.goto(`${base}/dashboard`, { waitUntil: 'domcontentloaded' })
  await admin.page.waitForTimeout(1500)
  await shot(admin.page, '05-admin-dashboard-after.png')

  // ── Reassign the follow-up ──────────────────────────────────────────────
  const followUp = await api(admin.page, '/api/tasks', json('POST', {
    assigneeRepId: MEMBER,
    kind: 'FOLLOW_UP',
    title: 'V6.5 follow-up to reassign',
    profileId: PROFILE,
    revenueIdentityId: IDENTITY,
  }))
  const followUpId = rawTaskId(followUp.body?.task?.id)
  const moved = followUpId
    ? await api(admin.page, `/api/tasks/${followUpId}`, json('PATCH', { action: 'reassign', assigneeRepId: MANAGER, reason: 'Rebalance the lane' }))
    : { status: 0, body: null }
  check('admin reassigns the follow-up', (moved.status === 200 || moved.status === 201) && moved.body?.task?.assigneeRepId === MANAGER, JSON.stringify(moved.body?.task?.assigneeRepId ?? moved.body))

  await member.page.goto(`${base}/tasks`, { waitUntil: 'domcontentloaded' })
  await member.page.waitForTimeout(1500)
  await shot(member.page, '05-member-tasks-after-reassign.png')
  // The rep's task list is profile-scoped, not private: a plain rep also sees the
  // tasks of every operator sharing their profiles. The reassignment is asserted
  // on the record, which is the authority.
  const movedDetail = followUpId
    ? await api(admin.page, `/api/tasks/${followUpId}`, {})
    : { status: 0, body: null }
  check(
    'reassigned follow-up belongs to the new rep',
    movedDetail.status === 200 && movedDetail.body?.task?.assigneeRepId === MANAGER,
    JSON.stringify(movedDetail.body?.task?.assigneeRepId ?? movedDetail.body),
  )

  // ── Mobile viewport ─────────────────────────────────────────────────────
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const mpage = await mobile.newPage()
  await mpage.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
  await mpage.locator('#login-email').fill('member.stg@org-a.test')
  await mpage.locator('#login-password').fill(PASSWORD)
  await mpage.locator('button.auth-submit').click()
  await mpage.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 60_000 })
  await mpage.goto(`${base}/tasks`, { waitUntil: 'domcontentloaded' })
  await mpage.waitForTimeout(1800)
  await shot(mpage, '06-member-tasks-mobile.png')
  await mpage.goto(`${base}/team`, { waitUntil: 'domcontentloaded' }).catch(() => {})
  await mpage.waitForTimeout(1200)
  await shot(mpage, '07-mobile-team.png')
  check('mobile rep task view renders', (await mpage.content()).length > 1500)
  await mobile.close()

  // ── Cross-organization denial ──────────────────────────────────────────
  const foreign = await signIn('bowner.stg@org-b.test')
  const denied = await api(foreign.page, '/api/team/assignments', json('POST', {
    items: [{ profileId: PROFILE, primaryRepId: B_OWNER, operators: [], backups: [] }],
  }))
  const rejected = denied.body?.rejected?.[0]
  check(
    'cross-org assignment is denied',
    denied.status === 403 || rejected?.ok === false,
    JSON.stringify(rejected?.errors ?? denied.body),
  )
  const foreignTask = await api(foreign.page, `/api/tasks/${taskId}`, json('PATCH', { action: 'complete' }))
  check('cross-org task write is denied', foreignTask.status === 403 || foreignTask.status === 404 || foreignTask.body?.task?.status !== 'DONE', String(foreignTask.status))
  await foreign.ctx.close()

  // ── Reconcile against direct SQL ────────────────────────────────────────
  const db = new pg.Client({ connectionString: process.env.QA_DATABASE_URL })
  await db.connect()
  const ledger = await db.query(
    `select coalesce(sum(completed_count), 0)::int as completed
       from daily_accountability
      where organization_id = $1 and target_date = $2 and rep_id = $3`,
    [ORG_A, today(), MEMBER],
  )
  const rows = await db.query(
    `select status from assigned_tasks where id = $1 and organization_id = $2`,
    [taskId, ORG_A],
  )
  await db.end()
  check('task is DONE in the database', rows.rows[0]?.status === 'DONE', JSON.stringify(rows.rows[0]))
  check('activity credit is persisted in SQL', ledger.rows[0].completed >= 1, JSON.stringify(ledger.rows[0]))

  await admin.ctx.close()
  await member.ctx.close()
} finally {
  await browser.close()
}

const failed = results.filter((row) => !row.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
if (failed.length > 0) {
  console.error(`FAILED: ${failed.map((row) => row.name).join(', ')}`)
  process.exit(1)
}
