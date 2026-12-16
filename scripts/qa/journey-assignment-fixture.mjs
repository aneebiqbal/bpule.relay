import { chromium } from 'playwright'
import fs from 'node:fs'

/**
 * Fixture-only acceptance journey (local dev database, never production):
 * owner assigns an email requirement to a rep, the rep records qualifying
 * work, and Team + Rep Today reconcile to the same figures.
 */
const BASE = process.env.BASE || 'http://localhost:3000'
const PASSWORD = process.env.PASSWORD || 'scout-dev-password'
const OUT = process.env.OUT || 'artifacts/journey-2026-12-17'
fs.mkdirSync(OUT, { recursive: true })

const ORG = '11111111-1111-1111-1111-111111111111'
const PROFILE_ID = process.env.PROFILE_ID || '22222222-0000-4000-8000-000000000002' // Muhammad Aneeb
const IDENTITY_ID = process.env.IDENTITY_ID || '22222222-0000-4000-8000-000000002103' // Aneeb · Email
const PRIMARY_REP = process.env.PRIMARY_REP || 'aaaaaaaa-0000-0000-0000-000000000001' // Aneeb
const REP_ID = process.env.REP_ID || 'aaaaaaaa-0000-0000-0000-000000000003' // Madiha
const TARGET = Number(process.env.TARGET || 30)
const DONE = Number(process.env.DONE || 12)

const browser = await chromium.launch({ ignoreHTTPSErrors: true })

async function login(email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true })
  const page = await context.newPage()
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 60000 })
  await page.waitForTimeout(900)
  const emailInput = page.locator('#login-email, input[type="email"]').first()
  await emailInput.waitFor({ state: 'visible', timeout: 30000 })
  const toggle = page.getByRole('button', { name: /use password/i })
  if (await toggle.count()) { await toggle.first().click(); await page.waitForTimeout(400) }
  await emailInput.fill(email)
  await page.locator('#login-password, input[type="password"]').first().fill(PASSWORD)
  await page.locator('button.auth-submit, button[type="submit"]').first().click()
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 }).catch(() => {})
  for (let i = 0; i < 30; i++) {
    const s = await page.request.get('/api/me/status', { failOnStatusCode: false }).catch(() => null)
    if (s && s.ok()) break
    await page.waitForTimeout(300)
  }
  return { context, page }
}

const admin = await login('hassan@scout.dev')
console.log('admin signed in ->', admin.page.url())

// 1. Owner sets the recurring email requirement through the canonical writer.
const setupRes = await admin.context.request.fetch(`${BASE}/api/admin/work-setup`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  data: {
    identityId: IDENTITY_ID,
    primaryRepId: PRIMARY_REP,
    operators: [{ repId: REP_ID, priority: 1 }],
    backups: [],
    targets: [{ activityType: 'email', targetCount: TARGET }],
    allocations: [{ activityType: 'email', repId: REP_ID, targetCount: TARGET }],
  },
})
const setupBody = await setupRes.json().catch(() => ({}))
console.log('work-setup status', setupRes.status(), JSON.stringify(setupBody).slice(0, 300))

// 2. Owner's Team shows the requirement immediately.
await admin.page.goto(`${BASE}/team?tab=people`, { waitUntil: 'domcontentloaded', timeout: 60000 })
await admin.page.waitForTimeout(3000)
await admin.page.screenshot({ path: `${OUT}/01-team-before.png` })

// 3. Rep records qualifying work through the canonical activity writer.
const rep = await login('madiha@scout.dev')
console.log('rep signed in ->', rep.page.url())
for (let i = 1; i <= DONE; i++) {
  const res = await rep.context.request.fetch(`${BASE}/api/accountability/event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: {
      revenueIdentityId: IDENTITY_ID,
      activityType: 'email',
      sourceEventId: `fixture-journey-2026-12-17-${i}`,
    },
  })
  if (!res.ok()) console.log('event', i, 'failed', res.status(), (await res.text()).slice(0, 160))
}
console.log('recorded', DONE, 'events')

// 4. Rep Today reflects the requirement and completion.
await rep.page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 })
await rep.page.waitForTimeout(3500)
await rep.page.screenshot({ path: `${OUT}/02-rep-today.png` })

// 5. Owner Team reflects the same completion, per channel.
await admin.page.goto(`${BASE}/team?tab=people`, { waitUntil: 'domcontentloaded', timeout: 60000 })
await admin.page.waitForTimeout(3000)
await admin.page.screenshot({ path: `${OUT}/03-team-after.png` })

const teamText = await admin.page.evaluate(() => document.body.innerText)
const repText = await rep.page.evaluate(() => document.body.innerText)
const checks = {
  teamShowsEmailSegment: /Email\s+12\/30/.test(teamText),
  teamShowsMadihaAggregate: /Madiha/.test(teamText),
  repSeesEmailRequirement: /Email/.test(repText),
  repSeesTarget: /30/.test(repText),
  consoleNotes: 'see artifacts',
}
console.log('CHECKS', JSON.stringify(checks, null, 1))

// 6. Drill into the email segment.
const segment = admin.page.locator('button[aria-label^="Email"]').first()
if (await segment.count()) {
  await segment.click()
  await admin.page.waitForTimeout(500)
  await admin.page.screenshot({ path: `${OUT}/04-team-email-drilldown.png` })
  console.log('drilldown shown:', await admin.page.evaluate(() => document.body.innerText.includes('Inspect this channel')))
}

await browser.close()
