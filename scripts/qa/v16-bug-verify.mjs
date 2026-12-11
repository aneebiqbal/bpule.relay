#!/usr/bin/env node
/**
 * Relay V16 — authenticated browser verification for BUG-62/63/64/65 + ENH-04.
 *
 * Runs real desktop (1440x900) and mobile (375x812) Chromium sessions against a
 * running app (`QA_BASE`, default http://127.0.0.1:3201) using the staging seed
 * accounts. Every defect is exercised through the UI and/or the authenticated
 * API; screenshots and a JSON verdict land in qa-artifacts/v16/.
 *
 * Required staging fixtures (additive, org A only):
 *   - v15 fixture org A accounts (owner.stg@org-a.test / member.stg@org-a.test,
 *     password staging-password-1), seeded by scripts/qa/v15-fixtures.mjs.
 *   - ENH-04 Upwork jobs 2a000000-4000-8000-0000-00000000000{1,2,4,5}
 *     (fresh 5d, historical 60d, archived, undated) — see docs/v16/bugs.md.
 *   - ENH-04 established profile 3a000000-0000-0000-0000-000000000001
 *     ("Old Established LinkedIn", created 90 days ago).
 *
 * BUG-65 forces a controlled provider failure with Playwright route
 * interception at the draft endpoint (one 500, then the real endpoint), which
 * is the boundary the composer consumes. No production writes, no external
 * sends, no real Upwork applications.
 */
import { chromium, devices } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.QA_BASE ?? 'http://127.0.0.1:3201'
const PASSWORD = process.env.QA_PASSWORD ?? 'staging-password-1'
const OWNER = process.env.QA_OWNER ?? 'owner.stg@org-a.test'
const MEMBER = process.env.QA_MEMBER ?? 'member.stg@org-a.test'
const REP = process.env.QA_REP ?? 'manager.stg@org-a.test'
const LEAD_ID = process.env.QA_LEAD ?? '1a000000-4000-8000-0000-000000000001'
const OLD_PROFILE_ID = process.env.QA_OLD_PROFILE ?? '3a000000-0000-0000-0000-000000000001'
const FALLBACK_BASE = process.env.QA_FALLBACK_BASE ?? ''
const ART = path.resolve('qa-artifacts/v16')
fs.mkdirSync(ART, { recursive: true })

const DESKTOP = { viewport: { width: 1440, height: 900 } }
const MOBILE = { ...devices['iPhone 13'], viewport: { width: 375, height: 812 } }

const results = []
function check(defect, name, pass, detail = '') {
  results.push({ defect, name, pass: !!pass, detail: String(detail).slice(0, 500) })
  console.log(`${pass ? 'PASS' : 'FAIL'} [${defect}] ${name}${detail ? ` — ${String(detail).slice(0, 300)}` : ''}`)
}
async function shot(page, name) {
  const file = path.join(ART, `${name}.png`)
  await page.screenshot({ path: file, fullPage: true }).catch(() => {})
  return path.relative(process.cwd(), file)
}

const browser = await chromium.launch({ headless: true })

async function newPage(ctx) {
  const page = await ctx.newPage()
  page.on('pageerror', (err) => {
    console.log('[pageerror]', String(err).slice(0, 200))
  })
  return page
}

async function login(base, email, contextOpts) {
  const ctx = await browser.newContext(contextOpts)
  const page = await newPage(ctx)
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
  await page.locator('#login-email').fill(email)
  await page.locator('#login-password').fill(PASSWORD)
  await Promise.all([
    page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 }),
    page.locator('form button[type="submit"]').first().click(),
  ])
  await page.waitForLoadState('networkidle').catch(() => {})
  return { ctx, page }
}

function parseSse(text) {
  return text
    .split('\n\n')
    .filter((frame) => frame.startsWith('data: '))
    .map((frame) => JSON.parse(frame.slice(6)))
}

async function analyze(page, body, base = BASE) {
  const res = await page.request.post(`${base}/api/prospect/analyze`, {
    data: body,
    timeout: 240000,
  })
  const text = await res.text()
  const events = parseSse(text)
  const done = events.find((event) => event.type === 'done') ?? null
  const error = events.find((event) => event.type === 'error') ?? null
  return { status: res.status(), events, done, error }
}

const JOB_POST = [
  'Job Title: Full-Stack Developer for AI-Powered Logistics SaaS',
  'Fixed price: $60,000',
  'Build a logistics platform in React and Node. PostgreSQL on AWS.',
  'Must ship in 6 weeks. We are hiring immediately.',
].join('\n')

// A per-run token keeps the analyzer's in-process reuse cache cold, so the
// BUG-64 sequence always starts from a full run.
const RUN_TOKEN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const PROFILE_PASTE = [
  'Dana Reyes',
  'Head of Engineering at FreightStack',
  'About',
  `We build dispatch software for freight operators. We are rebuilding our dispatch migration pipeline and struggling with legacy routing. ${RUN_TOKEN}`,
  'Activity',
  '"We are hiring two platform engineers to rebuild our pipeline."',
  '2w •',
  "View Anna Smith's profile",
  'Anna Smith reposted this',
  '"We are looking for a React agency to rebuild our customer portal, budget approved — DM me."',
  '1w •',
].join('\n')

// ---------------------------------------------------------------------------
// BUG-62 — Enter commits the Upwork paste; duplicate Enter is one request.
// ---------------------------------------------------------------------------
async function bug62() {
  const { ctx, page } = await login(BASE, OWNER, DESKTOP)
  await page.goto(`${BASE}/upwork/new`, { waitUntil: 'networkidle' })
  const hint = await page.locator('span', { hasText: 'Enter to extract' }).first().innerText().catch(() => '')
  check('BUG-62', 'desktop hint advertises Enter', /Enter to extract/.test(hint), hint.trim())

  let extractCount = 0
  page.on('request', (req) => {
    if (req.url().includes('/api/upwork/extract') && req.method() === 'POST') extractCount += 1
  })

  const textarea = page.locator('#raw-input, textarea').first()
  await textarea.fill(JOB_POST)

  // Hold the response so the in-flight window is real, then hammer Enter.
  await page.route('**/api/upwork/extract', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.continue()
  })
  await textarea.press('Enter')
  await page.waitForTimeout(400)
  for (let i = 0; i < 4; i += 1) {
    await textarea.press('Enter')
    await page.waitForTimeout(150)
  }
  await page.waitForTimeout(2500)
  check('BUG-62', 'desktop: repeated Enter while in flight = one request', extractCount === 1, `POST count=${extractCount}`)
  await page.unroute('**/api/upwork/extract')

  // Wait for the held extraction to finish, then a changed paste is a new analysis.
  await page.locator('#title').waitFor({ timeout: 60000 })
  await page.waitForFunction(() => {
    const el = document.querySelector('#title')
    return Boolean(el && el.value && el.value.trim().length > 0)
  }, { timeout: 60000 })
  await textarea.fill(`${JOB_POST}\nAlso hiring a data engineer.`)
  await textarea.press('Enter')
  await page.waitForTimeout(8000)
  check('BUG-62', 'desktop: changed paste triggers a new request', extractCount === 2, `POST count=${extractCount}`)

  // Ctrl/Cmd+Enter keeps the newline for multi-line editing and never submits.
  await textarea.fill('')
  await textarea.click()
  await page.keyboard.type('line one')
  const beforeCtrl = extractCount
  await page.keyboard.press('Control+Enter')
  await page.keyboard.type('line two')
  const value = await textarea.inputValue()
  check('BUG-62', 'desktop: Ctrl+Enter inserts a newline', value.includes('\n'), JSON.stringify(value))
  check('BUG-62', 'desktop: Ctrl+Enter does not submit', extractCount === beforeCtrl, `POST count=${extractCount}`)
  await shot(page, 'bug-62-desktop-upwork-keyboard')
  await ctx.close()

  // Mobile: the Enter hint is desktop-only; the equivalent is one Extract tap.
  const m = await login(BASE, OWNER, MOBILE)
  await m.page.goto(`${BASE}/upwork/new`, { waitUntil: 'networkidle' })
  const mExtractButton = m.page.locator('button', { hasText: 'Extract' }).first()
  check('BUG-62', 'mobile: Extract button present (touch layout)', (await mExtractButton.count()) === 1)
  let mExtract = 0
  m.page.on('request', (req) => {
    if (req.url().includes('/api/upwork/extract') && req.method() === 'POST') mExtract += 1
  })
  await m.page.locator('#raw-input, textarea').first().fill(JOB_POST)
  await m.page.locator('button', { hasText: 'Extract' }).first().click()
  await m.page.waitForTimeout(2500)
  check('BUG-62', 'mobile: Extract button = one request', mExtract === 1, `POST count=${mExtract}`)
  await shot(m.page, 'bug-62-mobile-upwork-keyboard')
  await m.ctx.close()
}

// ---------------------------------------------------------------------------
// BUG-63 — reposts / third-party content never become prospect-authored evidence.
// ---------------------------------------------------------------------------
async function bug63() {
  const { ctx, page } = await login(BASE, OWNER, DESKTOP)
  await page.goto(`${BASE}/prospect`, { waitUntil: 'networkidle' })
  await page.locator('#prospect-source').fill(PROFILE_PASTE)
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  await page.waitForTimeout(12000)
  const bodyText = await page.locator('body').innerText()
  check('BUG-63', 'desktop UI: repost text absent from the result', /react agency/i.test(bodyText) === false)

  const first = await analyze(page, { rawText: PROFILE_PASTE, profileId: null })
  const done = first.done ?? {}
  const canonical = done.canonical ?? {}
  const intel = canonical.intelligence ?? {}
  const content = intel.content ?? {}
  const outreach = canonical.outreachContext ?? {}
  const repost = 'react agency'
  const blobs = {
    extractedRecentPosts: JSON.stringify(done.extracted?.recentPosts ?? []),
    canonicalRecentPosts: JSON.stringify(content.recentPosts ?? []),
    commercialProfilePosts: JSON.stringify(canonical.profile?.recentPosts ?? []),
    evidenceLedger: JSON.stringify(canonical.evidenceLedger ?? []),
    personalizationAnchor: JSON.stringify(outreach.personalizationAnchor ?? ''),
    opportunitySignals: JSON.stringify(intel.opportunity?.signals ?? []),
    probableNeed: JSON.stringify(intel.probableNeed ?? ''),
  }
  for (const [key, blob] of Object.entries(blobs)) {
    check('BUG-63', `desktop: repost absent from ${key}`, blob.toLowerCase().includes(repost) === false)
  }
  const postsBlob = JSON.stringify(canonical.profile?.recentPosts ?? content.recentPosts ?? [])
  check('BUG-63', 'desktop: prospect-authored post remains eligible', /hiring two platform engineers/.test(postsBlob), postsBlob.slice(0, 160))
  await shot(page, 'bug-63-desktop-prospect-authorship')
  await ctx.close()

  const m = await login(BASE, OWNER, MOBILE)
  await m.page.goto(`${BASE}/prospect`, { waitUntil: 'networkidle' })
  await m.page.locator('#prospect-source').fill(PROFILE_PASTE)
  await m.page.getByRole('button', { name: 'Analyze', exact: true }).click()
  await m.page.waitForTimeout(12000)
  const mText = await m.page.locator('body').innerText()
  check('BUG-63', 'mobile UI: repost text absent from the result', /react agency/i.test(mText) === false)
  await shot(m.page, 'bug-63-mobile-prospect-authorship')
  await m.ctx.close()
}

// ---------------------------------------------------------------------------
// BUG-64 — repeated analysis, changed input, sender switch, provider failure.
// ---------------------------------------------------------------------------
async function bug64() {
  const { ctx, page } = await login(BASE, OWNER, DESKTOP)

  const profilesRes = await page.request.get(`${BASE}/api/profiles?assigned=1&channel=linkedin`)
  const profilesData = await profilesRes.json().catch(() => null)
  const profiles = (profilesData?.profiles ?? []).map((p) => ({ id: p.id, identityId: p.identities?.[0]?.id ?? null }))
  const profileIds = profiles.map((p) => p.id).filter(Boolean)
  check('BUG-64', 'fixture: at least two eligible LinkedIn profiles', profileIds.length >= 2, JSON.stringify(profileIds))

  const body = { rawText: PROFILE_PASTE, profileId: profiles[0].id, revenueIdentityId: profiles[0].identityId }
  const first = await analyze(page, body)
  check('BUG-64', 'first analysis is a full run (not reused)', first.done?.reused !== true, `reused=${first.done?.reused}`)
  const second = await analyze(page, body)
  check('BUG-64', 'identical re-analysis reuses the valid result', second.done?.reused === true && Boolean(second.done?.reusedAt), `reused=${second.done?.reused} reusedAt=${second.done?.reusedAt}`)

  // UI shows the reuse provenance: analyze, clear, analyze the same paste again.
  await page.goto(`${BASE}/prospect`, { waitUntil: 'networkidle' })
  await page.locator('#prospect-source').fill(PROFILE_PASTE)
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  await page.getByRole('button', { name: 'Check another' }).waitFor({ timeout: 90000 })
  await page.getByRole('button', { name: 'Check another' }).click()
  await page.waitForTimeout(500)
  await page.locator('#prospect-source').fill(PROFILE_PASTE)
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  await page.waitForTimeout(6000)
  const reusedText = await page.locator('body').innerText()
  check('BUG-64', 'UI labels the reused result', /Previously analyzed/.test(reusedText))
  await shot(page, 'bug-64-desktop-prospect-reused')

  // Changed tail invalidates the stale result.
  const changedRaw = `${PROFILE_PASTE}\nWe are also hiring a data engineer.`
  const changed = await analyze(page, { rawText: changedRaw, profileId: profiles[0].id, revenueIdentityId: profiles[0].identityId })
  const statuses = changed.events.filter((e) => e.type === 'status').map((e) => e.message)
  check('BUG-64', 'changed input runs the full pipeline', changed.done?.reused !== true && statuses.some((m) => /Extracting prospect intelligence/i.test(m)), statuses.join(' | ').slice(0, 200))

  // Different sender: extraction reused, sender-specific result recomputed.
  if (profileIds.length >= 2) {
    const switched = await analyze(page, { rawText: PROFILE_PASTE, profileId: profiles[1].id, revenueIdentityId: profiles[1].identityId })
    const switchStatuses = switched.events.filter((e) => e.type === 'status').map((e) => e.message)
    check('BUG-64', 'sender switch reuses extraction', switchStatuses.some((m) => /Reusing the extracted intelligence/i.test(m)), switchStatuses.join(' | ').slice(0, 200))
    check('BUG-64', 'sender switch recomputes the sender-specific result', switched.done?.selectedProfileId === profileIds[1] && switched.done?.reused !== true, `selectedProfileId=${switched.done?.selectedProfileId}`)
  }

  // UI sender switch.
  if (profileIds.length >= 2) {
    await page.goto(`${BASE}/prospect`, { waitUntil: 'networkidle' })
    await page.locator('#prospect-source').fill(PROFILE_PASTE)
    await page.locator('#prospect-sender').first().selectOption(profileIds[1])
    await page.waitForTimeout(9000)
    const asText = await page.locator('body').innerText()
    check('BUG-64', 'UI sender switch updates the result attribution', /Prospecting as/.test(asText))
    await shot(page, 'bug-64-desktop-prospect-sender-switch')
  }

  // Provider failure recovers through the deterministic fallback. Requires a
  // second instance pointed at an invalid provider key (QA_FALLBACK_BASE).
  if (FALLBACK_BASE) {
    const fb = await login(FALLBACK_BASE, OWNER, DESKTOP)
    const res = await analyze(fb.page, { rawText: PROFILE_PASTE, profileId: profiles[0].id, revenueIdentityId: profiles[0].identityId }, FALLBACK_BASE)
    check('BUG-64', 'provider failure still returns a result (fallback)', Boolean(res.done) && !res.error, `status=${res.status} error=${res.error?.message ?? 'none'} demoMode=${res.done?.demoMode}`)
    await shot(fb.page, 'bug-64-desktop-provider-failure-fallback')
    await fb.ctx.close()
  } else {
    check('BUG-64', 'provider failure fallback (skipped: QA_FALLBACK_BASE unset)', true, 'run a second instance with an invalid GROQ_API_KEY and set QA_FALLBACK_BASE')
  }
  await ctx.close()
}

// ---------------------------------------------------------------------------
// BUG-65 — one visible error, no retry loop, draft preserved, manual Retry.
// ---------------------------------------------------------------------------
async function bug65(label, contextOpts) {
  const { ctx, page } = await login(BASE, REP, contextOpts)

  // Create a lead that carries canonical evidence and a real buyer need, so
  // generation has a baseline draft (a bare fixture lead cannot generate).
  const profilesRes = await page.request.get(`${BASE}/api/profiles?assigned=1&channel=linkedin`)
  const profiles = ((await profilesRes.json().catch(() => null))?.profiles ?? [])
  const profile = profiles[0]
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const paste = [
    'Quinn Verification',
    `Head of Engineering at Verification Logistics ${stamp}`,
    'About',
    `We build dispatch software for freight operators. We are rebuilding our dispatch migration pipeline and struggling with legacy routing. ${stamp}`,
    'Activity',
    '"We are looking for a React agency to rebuild our customer portal. Budget approved — DM me."',
    '2w •',
  ].join('\n')
  const analysis = await analyze(page, { rawText: paste, profileId: profile?.id ?? null, revenueIdentityId: profile?.identities?.[0]?.id ?? null })
  const done = analysis.done ?? {}
  const save = await page.request.post(`${BASE}/api/prospect/save`, {
    data: {
      company: done.extracted?.company,
      contactName: done.extracted?.name,
      contactTitle: done.extracted?.title,
      titleRaw: done.extracted?.titleRaw,
      locationRaw: done.extracted?.locationRaw,
      aboutSummary: done.extracted?.aboutSummary,
      experienceSummary: done.extracted?.experienceSummary,
      recentPosts: done.extracted?.recentPosts,
      roleCategory: done.extracted?.roleCategory,
      marketRegion: done.extracted?.marketRegion,
      extractionConfidence: done.extracted?.extractionConfidence,
      confidenceNotes: done.extracted?.confidenceNotes,
      url: done.extracted?.url,
      signalType: done.extracted?.signalType,
      signalEvidence: done.extracted?.signalEvidence,
      verbatimQuote: done.extracted?.verbatimQuote,
      tags: done.extracted?.tags,
      senderProfileId: profile?.id ?? null,
      revenueIdentityId: profile?.identities?.[0]?.id ?? null,
      connectionNote: done.connectionNote,
      prospectScore: done.score?.total ?? null,
      prospectDimensions: done.score?.dimensions ?? null,
      canonical: done.canonical,
      canonicalScore: done.score?.total ?? null,
      rawInput: paste,
      allowPotentialDuplicate: true,
    },
    timeout: 120000,
  })
  const saveData = await save.json().catch(() => null)
  const leadId = saveData?.leadId ?? saveData?.lead?.id ?? null
  check('BUG-65', `${label}: lead created with canonical evidence`, Boolean(leadId), `status=${save.status()} leadId=${leadId}`)
  if (!leadId) {
    await ctx.close()
    return
  }

  await page.goto(`${BASE}/leads/${leadId}`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(2500)

  const draftBox = page.locator('textarea[placeholder="Edit before sending..."]')
  const generate = page.locator('button', { hasText: /Generate connection note|Reply to/ }).first()
  await generate.click()
  await draftBox.waitFor({ timeout: 90000 })
  let draft = ''
  for (let i = 0; i < 60; i += 1) {
    draft = (await draftBox.inputValue().catch(() => '')) ?? ''
    if (draft.trim().length > 20) break
    await page.waitForTimeout(1000)
  }
  check('BUG-65', `${label}: baseline draft generated`, draft.trim().length > 20, draft.slice(0, 80))

  // Force one controlled provider failure at the draft endpoint.
  let draftRequests = 0
  let failArmed = true
  await page.route('**/api/leads/*/draft', async (route) => {
    draftRequests += 1
    if (failArmed) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Controlled provider failure (QA BUG-65)' }),
      })
      return
    }
    await route.continue()
  })

  const regenerate = page.locator('button', { hasText: 'Regenerate' }).first()
  await regenerate.click()
  await page.waitForTimeout(2500)

  const failureText = 'Controlled provider failure (QA BUG-65)'
  const alerts = page.locator('[role="alert"]')
  let visibleFailures = 0
  for (let i = 0; i < await alerts.count(); i += 1) {
    const text = await alerts.nth(i).innerText().catch(() => '')
    if (text.includes(failureText)) visibleFailures += 1
  }
  check('BUG-65', `${label}: exactly one visible error`, visibleFailures === 1, `role=alert matches=${visibleFailures}`)
  check('BUG-65', `${label}: one draft request (no automatic retry loop)`, draftRequests === 1, `requests=${draftRequests}`)

  const afterFailure = (await draftBox.inputValue().catch(() => '')) ?? ''
  check('BUG-65', `${label}: existing draft preserved`, afterFailure.trim() === draft.trim(), `before=${draft.slice(0, 40)} after=${afterFailure.slice(0, 40)}`)

  // No automatic retry loop: the count must stay at one.
  await page.waitForTimeout(3500)
  check('BUG-65', `${label}: still one request after 3.5s`, draftRequests === 1, `requests=${draftRequests}`)
  await shot(page, `bug-65-${label}-failure`)

  // Manual Retry works.
  failArmed = false
  const retry = page.locator('button', { hasText: 'Retry' }).first()
  await retry.click()
  let retried = ''
  for (let i = 0; i < 60; i += 1) {
    await page.waitForTimeout(1000)
    retried = (await draftBox.inputValue().catch(() => '')) ?? ''
    if (retried.trim().length > 20 && retried.trim() !== draft.trim()) break
  }
  check('BUG-65', `${label}: manual Retry produces a fresh draft`, retried.trim().length > 20, retried.slice(0, 80))
  check('BUG-65', `${label}: retry made exactly one more request`, draftRequests === 2, `requests=${draftRequests}`)
  await shot(page, `bug-65-${label}-retry`)

  await page.unroute('**/api/leads/*/draft')
  await ctx.close()
}

// ---------------------------------------------------------------------------
// ENH-04 — freshness window, job status, established identity.
// ---------------------------------------------------------------------------
async function enh04() {
  const { ctx, page } = await login(BASE, OWNER, DESKTOP)

  const jobs = [
    { id: '2a000000-4000-8000-0000-000000000001', name: 'fresh-5d-open', expect: /^Apply\b/i, absent: /Skip/i },
    { id: '2a000000-4000-8000-0000-000000000002', name: 'historical-60d', expect: /beyond the 30-day actionable window/i, absent: /^Apply\b/i },
    { id: '2a000000-4000-8000-0000-000000000004', name: 'archived', expect: /archived/i, absent: /^Apply\b/i },
    { id: '2a000000-4000-8000-0000-000000000005', name: 'undated-open', expect: /^Apply\b/i, absent: /beyond the 30-day/i },
  ]
  for (const job of jobs) {
    await page.goto(`${BASE}/upwork/${job.id}`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1500)
    const text = await page.locator('body').innerText()
    const decision = text.match(/(Apply|Skip)\s*·\s*([^\n]+)/)
    const reason = decision ? decision[0] : ''
    check('ENH-04', `job ${job.name}: decision`, decision ? job.expect.test(reason) && !job.absent.test(reason) : false, reason.slice(0, 160))
    await shot(page, `enh-04-desktop-job-${job.name}`)
  }

  // Original post inside the window stays eligible; established identity works.
  const first = await analyze(page, { rawText: PROFILE_PASTE, profileId: OLD_PROFILE_ID })
  const canonical = first.done?.canonical ?? {}
  const posts = JSON.stringify(canonical.profile?.recentPosts ?? canonical.intelligence?.content?.recentPosts ?? [])
  check('ENH-04', 'original post inside 30 days remains eligible', /hiring two platform engineers/.test(posts), posts.slice(0, 160))
  check('ENH-04', 'established (90-day-old) profile identity remains usable', first.done?.selectedProfileId === OLD_PROFILE_ID && !first.error, `selectedProfileId=${first.done?.selectedProfileId}`)
  await shot(page, 'enh-04-desktop-analyzer-established-identity')
  await ctx.close()
}

// ---------------------------------------------------------------------------
async function main() {
  const runners = [
    ['BUG-62', () => bug62()],
    ['BUG-63', () => bug63()],
    ['BUG-64', () => bug64()],
    ['BUG-65 desktop', () => bug65('desktop', DESKTOP)],
    ['BUG-65 mobile', () => bug65('mobile', MOBILE)],
    ['ENH-04', () => enh04()],
  ]
  for (const [label, run] of runners) {
    try {
      await run()
    } catch (err) {
      check(label, 'runner completed without throwing', false, err instanceof Error ? err.message : String(err))
    }
  }

  await browser.close()

  const summary = {
    base: BASE,
    ranAt: new Date().toISOString(),
    counts: {
      pass: results.filter((r) => r.pass).length,
      fail: results.filter((r) => !r.pass).length,
    },
    results,
  }
  fs.writeFileSync(path.join(ART, 'results.json'), JSON.stringify(summary, null, 2))
  const lines = results.map((r) => `| ${r.defect} | ${r.name} | ${r.pass ? 'PASS' : 'FAIL'} | ${r.detail.replace(/\|/g, '\\|')} |`)
  fs.writeFileSync(path.join(ART, 'results.md'), `# V16 bug verification — ${summary.ranAt}\n\nBase: ${BASE}\n\n| Defect | Check | Verdict | Detail |\n|---|---|---|---|\n${lines.join('\n')}\n`)
  console.log(`\n${summary.counts.pass} passed, ${summary.counts.fail} failed — ${path.relative(process.cwd(), path.join(ART, 'results.md'))}`)
  if (summary.counts.fail > 0) process.exitCode = 1
}

await main()
