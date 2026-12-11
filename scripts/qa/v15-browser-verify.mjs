import { chromium } from 'playwright'

const BASE = 'http://localhost:3000'
const EMAIL = 'hassan@scout.dev'
const PASSWORD = 'scout-dev-password'

function log(...args) { console.log('[verify]', ...args) }

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({ ignoreHTTPSErrors: true })
const page = await context.newPage()

async function login() {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  if (!page.url().includes('/login')) {
    log('already signed in:', page.url())
    return
  }
  await page.waitForSelector('#login-email', { timeout: 60000 })
  await page.locator('#login-email').fill(EMAIL)
  await page.locator('#login-password').fill(PASSWORD)
  await page.waitForTimeout(800)
  await Promise.all([
    page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 60000 }),
    page.locator('form button[type="submit"]').click(),
  ])
  await page.waitForLoadState('networkidle').catch(() => undefined)
  log('signed in:', page.url())
}

await login()

// ---- BUG-62: Enter commits the paste; repeated Enter is one request ----
await page.goto(`${BASE}/upwork/new`, { waitUntil: 'networkidle' })
const hint = await page.locator('span', { hasText: /Enter to extract/ }).first().innerText().catch(() => '')
log('BUG-62 hint:', JSON.stringify(hint))

let extractRequests = 0
page.on('request', (req) => {
  if (req.url().includes('/api/upwork/extract') && req.method() === 'POST') extractRequests += 1
})

const jobPost = [
  'Job Title: Full-Stack Developer for AI-Powered Logistics SaaS',
  'Fixed price: $60,000',
  'Build a logistics platform in React and Node. PostgreSQL on AWS.',
  'Must ship in 6 weeks. We are hiring immediately.',
].join('\n')

const textarea = page.locator('#raw-input, textarea').first()
await textarea.click()
await textarea.fill(jobPost)
await page.keyboard.press('Enter')
await page.waitForTimeout(1200)
const afterFirst = extractRequests
log('BUG-62 requests after first Enter:', afterFirst)

// Repeated Enters while processing must not create duplicate requests.
for (let i = 0; i < 4; i++) {
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
}
await page.waitForTimeout(1500)
log('BUG-62 requests after repeated Enter:', extractRequests)

// Ctrl/Cmd+Enter keeps a newline (multiline editing preserved).
await textarea.click()
await page.keyboard.type('line one')
await page.keyboard.press('Control+Enter')
await page.keyboard.type('line two')
const value = await textarea.inputValue()
log('BUG-62 Ctrl+Enter inserted newline (expect true):', value.includes('\n'), JSON.stringify(value.slice(-20)))
await page.screenshot({ path: 'qa-artifacts/v15/bug-62-upwork-keyboard.png', fullPage: true })

// ---- BUG-64 / BUG-63: analyzer cache + authorship, via the authenticated API ----
const profilePaste = [
  'Dana Reyes',
  'Head of Engineering at FreightStack',
  'About',
  'We build dispatch software for freight operators. We are rebuilding our dispatch migration pipeline and struggling with legacy routing.',
  'Activity',
  'We are hiring two platform engineers to rebuild our pipeline.',
  '2w •',
  `View Anna Smith's profile`,
  'Anna Smith reposted this',
  'We are looking for a React agency to rebuild our customer portal, budget approved — DM me.',
  '1w •',
].join('\n')

async function analyze(body) {
  const res = await page.request.post(`${BASE}/api/prospect/analyze`, {
    data: { rawText: profilePaste, profileId: body.profileId ?? null, ...body.extra },
    timeout: 120000,
  })
  const text = await res.text()
  const events = text.split('\n\n').filter((f) => f.startsWith('data: ')).map((f) => JSON.parse(f.slice(6)))
  const done = events.find((e) => e.type === 'done')
  return { status: res.status(), events, done }
}

const first = await analyze({ profileId: null })
log('BUG-64 first status:', first.status, 'reused:', first.done?.reused)
const second = await analyze({ profileId: null })
log('BUG-64 second status:', second.status, 'reused:', second.done?.reused, 'reusedAt:', second.done?.reusedAt)

// Modified tail must invalidate the stale result.
const modified = await page.request.post(`${BASE}/api/prospect/analyze`, {
  data: { rawText: `${profilePaste}\nWe are also hiring a data engineer.`, profileId: null },
  timeout: 120000,
})
const modifiedText = await modified.text()
const modifiedEvents = modifiedText.split('\n\n').filter((f) => f.startsWith('data: ')).map((f) => JSON.parse(f.slice(6)))
const modifiedDone = modifiedEvents.find((e) => e.type === 'done')
log('BUG-64 modified-tail statuses:', JSON.stringify(modifiedEvents.filter((e) => e.type === 'status').map((e) => e.message)))
log('BUG-64 modified-tail reused (expect undefined/false):', modifiedDone?.reused, 'reusedAt:', modifiedDone?.reusedAt)

// BUG-63: the repost text must not appear as the prospect's own evidence.
const canonical = first.done?.canonical ?? {}
const intel = canonical.intelligence ?? {}
const content = intel.content ?? {}
const outreach = canonical.outreachContext ?? {}
const repost = 'react agency'
const evidenceBlobs = {
  extractedRecentPosts: JSON.stringify(first.done?.extracted?.recentPosts ?? []),
  canonicalRecentPosts: JSON.stringify(content.recentPosts ?? []),
  personalizationAnchor: JSON.stringify(outreach.personalizationAnchor ?? ''),
  opportunitySignals: JSON.stringify(intel.opportunity?.signals ?? []),
  probableNeed: JSON.stringify(intel.probableNeed ?? ''),
}
for (const [key, blob] of Object.entries(evidenceBlobs)) {
  log(`BUG-63 ${key} contains repost text (expect false):`, blob.toLowerCase().includes(repost))
}
log('BUG-63 canonical recentPosts:', JSON.stringify(content.recentPosts ?? []).slice(0, 300))

// BUG-64: changing the selected profile recomputes the sender-specific result
// while reusing the extraction (no second full analysis).
const profilesRes = await page.request.get(`${BASE}/api/profiles?assigned=1&channel=linkedin`)
const profilesData = await profilesRes.json().catch(() => null)
const profileIds = (profilesData?.profiles ?? []).map((p) => p.id).filter(Boolean)
log('BUG-64 eligible linkedin profiles:', JSON.stringify(profileIds.slice(0, 5)))
if (profileIds.length >= 2) {
  const t0 = Date.now()
  const profileRun = await analyze({ profileId: profileIds[1] })
  const elapsed = Date.now() - t0
  log('BUG-64 profile-change status:', profileRun.status, 'reused:', profileRun.done?.reused, 'ms:', elapsed)
  log('BUG-64 profile-change selectedProfileId:', profileRun.done?.selectedProfileId)
} else {
  log('BUG-64 profile-change: fewer than two eligible profiles available')
}

// Capture the authenticated analyzer surface for the report.
await page.goto(`${BASE}/prospect`, { waitUntil: 'networkidle' }).catch(() => undefined)
await page.screenshot({ path: 'qa-artifacts/v15/bug-64-prospect-analyzer.png', fullPage: true }).catch(() => undefined)

await browser.close()
log('DONE')
