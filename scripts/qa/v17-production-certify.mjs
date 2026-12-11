/**
 * V17 production certification — read-only, authenticated, desktop + mobile.
 *
 *   BASE_URL=https://relay.bpulse.dev \
 *   EMAIL=hassan@scout.dev PASSWORD=scout-dev-password \
 *   node scripts/qa/v17-production-certify.mjs
 *
 * Staging (structural parity):
 *   BASE_URL=http://127.0.0.1:3203 EMAIL=owner.stg@org-a.test PASSWORD=staging-password-1 \
 *   REP_EMAIL=member.stg@org-a.test REP_PASSWORD=staging-password-1 EXPECTED_SHA= \
 *   OUT=qa-artifacts/v17/staging node scripts/qa/v17-production-certify.mjs
 *
 * READ-ONLY: navigations and GET APIs only. The target and schedule editors are
 * asserted to exist and be enabled; nothing is saved. The follow-up composer is
 * opened and closed; nothing is submitted. No production record is created,
 * updated or deleted and no message is sent.
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.BASE_URL || 'https://relay.bpulse.dev'
const EMAIL = process.env.EMAIL || process.env.SMOKE_EMAIL || 'hassan@scout.dev'
const PASSWORD = process.env.PASSWORD || process.env.SMOKE_PASSWORD || 'scout-dev-password'
const REP_EMAIL = process.env.REP_EMAIL || ''
const REP_PASSWORD = process.env.REP_PASSWORD || PASSWORD
// The contract baseline was f72b8ced. Production moved several times during
// the certification window (f72b8ced → 2bc550bb → 0cf1d71e → f8360b10) as the
// V17 workstreams landed; this is the live tip at the time of the run. Override
// with EXPECTED_SHA to pin a different build.
const EXPECTED_SHA = process.env.EXPECTED_SHA ?? 'f8360b105ac8806b0bdc1e7117d9ef372c01517e'
const OUT = process.env.OUT || 'qa-artifacts/v17'
const VIEWPORTS = [
  { label: 'desktop', width: 1440, height: 1000 },
  { label: 'mobile', width: 375, height: 844 },
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const log = (...args) => console.log('[v17-cert]', ...args)
const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

fs.mkdirSync(OUT, { recursive: true })

const results = []
const shots = []

const browser = await chromium.launch({ headless: true })

function attachErrorCapture(page, bucket) {
  page.on('pageerror', (error) => bucket.push(`pageerror: ${error.message.slice(0, 200)}`))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    // A refused API call is a network message, not a page defect.
    if (/Failed to load resource/.test(text)) return
    bucket.push(`console: ${text.slice(0, 200)}`)
  })
}

async function login(page, email = EMAIL, password = PASSWORD) {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForSelector('#login-email', { timeout: 60000 })
  // The submit handler attaches after hydration; the button stays disabled until then.
  await sleep(900)
  await page.fill('#login-email', email)
  await page.fill('#login-password', password)
  await page.waitForFunction(
    () => !document.querySelector('button.auth-submit')?.hasAttribute('disabled'),
    null,
    { timeout: 30000 },
  )
  await Promise.all([
    page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 60000 }),
    page.locator('button.auth-submit').click(),
  ])
  await sleep(1600)
  assert(!page.url().includes('/login'), `login failed for ${email} (still ${page.url()})`)
}

async function apiGet(page, route) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: 'include' })
    let body = null
    try {
      body = await response.json()
    } catch {}
    return { status: response.status, body }
  }, route)
}

async function overflowPx(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}

async function shot(page, name) {
  const file = `${name}.png`
  await page.screenshot({ path: path.join(OUT, file), fullPage: true }).catch(() => {})
  shots.push(file)
  return file
}

/**
 * Run one surface assertion. `fn` receives the page and must throw on failure.
 * Errors and overflow are attributed to the surface that produced them.
 */
async function check(viewport, surface, page, errors, fn) {
  const started = Date.now()
  const before = errors.length
  const entry = { viewport, surface, ok: false, gated: false, ms: 0, detail: '', errors: [], overflow: null }
  try {
    const outcome = await fn()
    if (outcome && typeof outcome === 'object' && outcome.gated) {
      entry.gated = true
      entry.detail = outcome.detail || ''
    } else {
      entry.detail = outcome || ''
    }
    entry.ok = true
  } catch (error) {
    entry.detail = error instanceof Error ? error.message : String(error)
  }
  entry.ms = Date.now() - started
  entry.errors = errors.slice(before)
  entry.ok = entry.ok && entry.errors.length === 0
  if (entry.errors.length) entry.detail = `${entry.detail} · ${entry.errors.join(' | ')}`.trim()
  try {
    entry.overflow = await overflowPx(page)
    if (entry.overflow > 2) {
      entry.ok = false
      entry.detail = `${entry.detail} · horizontal overflow ${entry.overflow}px`.trim()
    }
  } catch {}
  results.push(entry)
  const mark = entry.ok ? (entry.gated ? 'GATE' : 'ok  ') : 'FAIL'
  log(
    `${mark} ${viewport.padEnd(7)} ${surface.padEnd(22)} ${(entry.ms / 1000).toFixed(1)}s${entry.detail ? ` — ${entry.detail}` : ''}`,
  )
  return entry
}

// ── Desktop + mobile manager pass ───────────────────────────────────────────

for (const viewport of VIEWPORTS) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
  const page = await context.newPage()
  const errors = []
  attachErrorCapture(page, errors)

  await check(viewport.label, 'login', page, errors, async () => {
    await login(page)
    return page.url()
  })

  await check(viewport.label, 'api-identity', page, errors, async () => {
    const version = await apiGet(page, '/api/version')
    const deploy = await apiGet(page, '/api/deploy-status')
    assert(version.status === 200, `GET /api/version HTTP ${version.status}`)
    assert(deploy.status === 200, `GET /api/deploy-status HTTP ${deploy.status}`)
    const sha = version.body?.sha ?? null
    const deploySha = deploy.body?.sha ?? null
    if (EXPECTED_SHA) {
      assert(sha === EXPECTED_SHA, `/api/version sha ${sha}, expected ${EXPECTED_SHA}`)
      assert(deploySha === EXPECTED_SHA, `/api/deploy-status sha ${deploySha}, expected ${EXPECTED_SHA}`)
    }
    return `version sha=${sha ?? 'null'} deploy=${deploy.body?.state ?? '?'}/${deploySha ?? 'null'}`
  })

  // Team → People
  await check(viewport.label, 'team-people', page, errors, async () => {
    await page.goto(`${BASE}/team`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(1800)
    const tabs = await page.locator('[role="tab"]').allInnerTexts()
    for (const label of ['People', 'Profiles', 'Work']) {
      assert(tabs.some((t) => t.includes(label)), `Team tab ${label} missing (${tabs.join(', ')})`)
    }
    const text = await page.locator('body').innerText()
    assert(/Member roster/.test(text), 'People roster missing')
    assert(/Team overview/.test(text), 'Team overview strip missing')
    const rows = await page.locator('tbody tr').count()
    assert(rows > 0, 'People roster has no rows')
    await shot(page, `${viewport.label}-team-people`)
    return `${rows} roster rows`
  })

  // Team → Profiles
  await check(viewport.label, 'team-profiles', page, errors, async () => {
    await page.goto(`${BASE}/team?tab=profiles`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(1800)
    const text = await page.locator('body').innerText()
    assert(/Profile directory/.test(text), 'Profile directory missing')
    assert(/Channel plans|Target progress/.test(text), 'Target progress panel missing')
    const cards = await page.locator('button[aria-label^="Show channels for"]').count()
    assert(cards > 0, 'no expandable profile cards')
    await shot(page, `${viewport.label}-team-profiles`)
    return `${cards} profile cards`
  })

  // Team → Work
  await check(viewport.label, 'team-work', page, errors, async () => {
    await page.goto(`${BASE}/team?tab=work`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(1800)
    const text = await page.locator('body').innerText()
    assert(/Assigned work/.test(text), 'Assigned work panel missing')
    assert(/Quick create|Quick task/.test(text), 'Quick create missing')
    const rows = await page.locator('tbody tr').count()
    assert(rows > 0, 'Work table has no rows')
    await shot(page, `${viewport.label}-team-work`)
    return `${rows} work rows`
  })

  // Profile detail + channel management
  let profileId = null
  await check(viewport.label, 'profile-detail', page, errors, async () => {
    await page.goto(`${BASE}/team?tab=profiles`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(1500)
    const href = await page.locator('a[href^="/team/profiles/"]').first().getAttribute('href')
    assert(href, 'no profile link on the Profiles tab')
    profileId = href.split('/').filter(Boolean).pop()
    await page.goto(`${BASE}/team/profiles/${profileId}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(1800)
    const text = await page.locator('body').innerText()
    for (const tab of ['Overview', 'Channels', 'Schedule', 'Knowledge', 'Execution', 'History']) {
      assert(text.includes(tab), `profile detail tab ${tab} missing`)
    }
    const addChannel = await page.getByRole('button', { name: /add channel/i }).count()
    await shot(page, `${viewport.label}-profile-detail`)
    if (!addChannel) {
      return { gated: true, detail: `${profileId} · read-only (account lacks MANAGE_REVENUE_IDENTITIES)` }
    }
    return profileId
  })

  // Channel management on the detail page (Channels tab)
  if (profileId) {
    await check(viewport.label, 'channel-management', page, errors, async () => {
      await page.goto(`${BASE}/team/profiles/${profileId}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await sleep(1500)
      await page.getByRole('button', { name: 'Channels', exact: true }).first().click()
      await sleep(1200)
      const text = await page.locator('body').innerText()
      assert(/who operates each channel|channels/i.test(text), 'channel management panel missing')
      const addChannel = await page.getByRole('button', { name: /add channel/i }).count()
      const manage = await page.getByRole('button', { name: 'Manage people' }).count()
      await shot(page, `${viewport.label}-channel-management`)
      if (!addChannel && !manage) {
        return { gated: true, detail: 'channel list renders read-only (account lacks MANAGE_REVENUE_IDENTITIES)' }
      }
      assert(addChannel > 0, 'Add channel missing on the Channels tab')
      assert(manage > 0, 'Manage people control missing')
      return `${manage} Manage people controls`
    })
  }

  // Target editor + schedule editor inside an expanded profile. Fixture data
  // varies, so expand profiles until one exposes the canonical target editor.
  await check(viewport.label, 'target-editor', page, errors, async () => {
    await page.goto(`${BASE}/team?tab=profiles`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(1500)
    // Expand by stable profile name: expanding flips the button's aria-label to
    // "Hide channels for …", so a positional index would drift.
    const names = await page
      .locator('button[aria-label^="Show channels for"]')
      .evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label').replace('Show channels for ', '')))
    let count = 0
    for (const name of names) {
      await page.locator(`button[aria-label="Show channels for ${name}"]`).click()
      await sleep(1700)
      count = await page.locator('input[type="number"][aria-label^="Daily target for"]').count()
      if (count > 0) break
      const hide = page.locator(`button[aria-label="Hide channels for ${name}"]`)
      if (await hide.count()) await hide.click()
      await sleep(600)
    }
    assert(count > 0, 'no daily target inputs in any expanded profile')
    const enabled = await page.locator('input[type="number"][aria-label^="Daily target for"]').first().isEnabled()
    assert(enabled, 'the daily target input is disabled')
    await shot(page, `${viewport.label}-target-editor`)
    return `${count} target inputs`
  })

  await check(viewport.label, 'schedule-editor', page, errors, async () => {
    let count = await page.locator('button[aria-label^="Schedule for "]').count()
    if (count === 0) {
      const toggle = page.locator('button[aria-label^="Show channels for"]').first()
      await toggle.click()
      await sleep(1800)
      count = await page.locator('button[aria-label^="Schedule for "]').count()
    }
    assert(count >= 7, `schedule strip has ${count} day buttons, expected at least 7`)
    const text = await page.locator('body').innerText()
    assert(/WORKING-DAY SCHEDULE/.test(text), 'working-day schedule label missing')
    await shot(page, `${viewport.label}-schedule-editor`)
    return `${count} schedule day buttons`
  })

  // Backup coverage
  await check(viewport.label, 'backup-coverage', page, errors, async () => {
    await page.goto(`${BASE}/team?tab=profiles`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(1500)
    const backups = await page.getByRole('button', { name: 'Backups', exact: true }).count()
    let coveredBy = ''
    let backupInfo = ''
    if (profileId) {
      await page.goto(`${BASE}/team/profiles/${profileId}?tab=channels`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await sleep(1500)
      const text = await page.locator('body').innerText()
      const match = text.match(/covered by ([^\n]+)/)
      coveredBy = match ? match[1].trim() : ''
      backupInfo = (text.match(/no backups|backups:?/i) || [''])[0]
    }
    assert(backupInfo || coveredBy, 'backup coverage information missing on the profile')
    await shot(page, `${viewport.label}-backup-coverage`)
    if (!backups) {
      return {
        gated: true,
        detail: `backup coverage read-only (${coveredBy || backupInfo}) · assignment control unavailable (account lacks MANAGE_REVENUE_IDENTITIES)`,
      }
    }
    return coveredBy ? `active coverage: ${coveredBy}` : `${backups} Backups controls (${backupInfo})`
  })

  // Today owner brief
  await check(viewport.label, 'today-owner-brief', page, errors, async () => {
    await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(2200)
    const text = await page.locator('body').innerText()
    assert(/Who needs attention/.test(text), 'owner attention brief missing')
    assert(/need attention|on track/.test(text), 'attention summary missing')
    assert(/Needs action/.test(text), 'work queue missing')
    assert(/Add follow-up/.test(text), 'owner follow-up control missing')
    await shot(page, `${viewport.label}-today-owner-brief`)
    const summary = text.match(/(\d+ of \d+ need attention[^\n]*|\d+ on track[^\n]*)/)
    return summary ? summary[1] : 'brief rendered'
  })

  // Task progress
  await check(viewport.label, 'task-progress', page, errors, async () => {
    await page.goto(`${BASE}/tasks`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(2000)
    const text = await page.locator('body').innerText()
    assert(/Team work/.test(text), 'Team work header missing')
    for (const tab of ['Active', 'Overdue', 'Completed']) {
      assert(text.includes(tab), `task tab ${tab} missing`)
    }
    // The default view can be empty on a quiet day; "All" always carries the
    // progress table when the organisation has any task history.
    const allTab = page.locator('nav[aria-label="Task views"] a').filter({ hasText: /^All/ }).first()
    if (await allTab.count()) {
      await allTab.click()
      await sleep(1800)
    }
    const rows = await page.locator('tbody tr').count()
    assert(rows > 0, 'task table has no rows in the All view')
    await shot(page, `${viewport.label}-task-progress`)
    return `${rows} task rows`
  })

  // Manager follow-up control (open + close, never submit)
  await check(viewport.label, 'manager-follow-up', page, errors, async () => {
    // People → Follow-up opens the canonical assigned-task editor.
    await page.goto(`${BASE}/team?tab=people`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(1500)
    const button = page.getByRole('button', { name: 'Follow-up', exact: true }).first()
    await button.waitFor({ state: 'visible', timeout: 15000 })
    await button.click()
    await sleep(1400)
    let dialog = page.locator('[role="dialog"]').last()
    await dialog.waitFor({ state: 'visible', timeout: 15000 })
    let text = await dialog.innerText()
    assert(/assign task|task type/i.test(text), 'the People follow-up composer did not open')
    const cancel = dialog.getByRole('button', { name: /cancel|close/i }).last()
    if (await cancel.count()) await cancel.click().catch(() => {})
    await sleep(500)

    // Today → Add follow-up opens the owner follow-up composer.
    await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(1800)
    const ownerButton = page.getByRole('button', { name: /add follow-up/i }).first()
    await ownerButton.waitFor({ state: 'visible', timeout: 15000 })
    await ownerButton.click()
    await sleep(1400)
    dialog = page.locator('[role="dialog"]').last()
    await dialog.waitFor({ state: 'visible', timeout: 15000 })
    text = await dialog.innerText()
    assert(/add owner follow-up/i.test(text), 'the owner follow-up composer did not open')
    await shot(page, `${viewport.label}-manager-follow-up`)
    const cancel2 = dialog.getByRole('button', { name: /cancel|close/i }).last()
    if (await cancel2.count()) await cancel2.click().catch(() => {})
    await sleep(400)
    return 'both follow-up composers opened and closed'
  })

  await context.close()
}

// ── Rep Today (optional: needs a rep session) ───────────────────────────────

for (const viewport of VIEWPORTS) {
  if (!REP_EMAIL) {
    results.push({
      viewport: viewport.label,
      surface: 'rep-today',
      ok: false,
      ms: 0,
      detail: 'SKIP — no rep account authorized for this run (REP_EMAIL unset)',
      errors: [],
      overflow: null,
      skipped: true,
    })
    log(`SKIP ${viewport.label.padEnd(7)} rep-today — no rep account authorized`)
    continue
  }
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
  const page = await context.newPage()
  const errors = []
  attachErrorCapture(page, errors)
  await check(viewport.label, 'rep-today', page, errors, async () => {
    await login(page, REP_EMAIL, REP_PASSWORD)
    await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await sleep(2200)
    const text = await page.locator('body').innerText()
    assert(/my day/i.test(text), 'rep Today surface missing "My Day"')
    for (const label of ['Do this next', 'Manager-assigned work']) {
      assert(text.includes(label), `rep Today surface missing "${label}"`)
    }
    const progress = await page.locator('[role="progressbar"]').count()
    assert(progress > 0, 'rep Today target progress bar missing')
    await shot(page, `${viewport.label}-rep-today`)
    return 'rep Today rendered'
  })
  await context.close()
}

await browser.close()

// ── Report ──────────────────────────────────────────────────────────────────

const passed = results.filter((r) => r.ok && !r.gated && !r.skipped).length
const gated = results.filter((r) => r.gated && r.ok).length
const failed = results.filter((r) => !r.ok && !r.skipped).length
const skipped = results.filter((r) => r.skipped).length
const summary = {
  base: BASE,
  finishedAt: new Date().toISOString(),
  account: EMAIL,
  repAccount: REP_EMAIL || null,
  expectedSha: EXPECTED_SHA || null,
  viewports: VIEWPORTS.map((v) => v.label),
  surfaces: results,
  screenshots: shots,
  totals: { total: results.length, passed, gated, failed, skipped },
  safety: {
    writes: 0,
    externalMessagesSent: 0,
    realApplicationsSubmitted: 0,
    notes: [
      'Read-only: navigations and GET APIs only.',
      'The target and schedule editors are asserted to exist and be enabled; nothing is saved.',
      'The follow-up composer is opened and closed; nothing is submitted.',
    ],
  },
}

fs.writeFileSync(path.join(OUT, 'certification.json'), JSON.stringify(summary, null, 2))

const md = [
  `# V17 certification — ${BASE}`,
  '',
  `Account: ${EMAIL}${REP_EMAIL ? ` (manager) / ${REP_EMAIL} (rep)` : ''} · expected SHA: ${EXPECTED_SHA || 'not enforced'}`,
  '',
  '| Viewport | Surface | Status | Overflow | Elapsed | Detail |',
  '|---|---|---|---:|---:|---|',
  ...results.map(
    (r) => `| ${r.viewport} | ${r.surface} | ${r.skipped ? 'SKIP' : r.gated ? 'GATED' : r.ok ? 'PASS' : 'FAIL'} | ${r.overflow ?? '—'}px | ${(r.ms / 1000).toFixed(1)}s | ${r.detail.replace(/\|/g, '\\|')} |`,
  ),
  '',
  `Totals: ${passed} passed, ${gated} gated, ${failed} failed, ${skipped} skipped.`,
  '',
  'GATED = the surface renders, but the write control is not available to the authorized account',
  '(capability-gated); the read-only assertion still passes.',
  '',
  `Screenshots: ${shots.length} in ${OUT}/`,
  '',
  '## Safety',
  '',
  ...summary.safety.notes.map((note) => `- ${note}`),
].join('\n')
fs.writeFileSync(path.join(OUT, 'certification.md'), md)

log(`\n${passed} passed, ${gated} gated, ${failed} failed, ${skipped} skipped — ${path.relative(process.cwd(), OUT)}`)
process.exit(failed > 0 ? 1 : 0)
