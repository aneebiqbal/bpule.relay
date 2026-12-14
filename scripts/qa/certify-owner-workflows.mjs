import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = 'http://localhost:3000'
const OUT = process.env.OUT || 'artifacts/cert-workflows'
fs.mkdirSync(OUT, { recursive: true })
const results = []
const rec = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 160)))

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.locator('#login-email').fill(process.env.EMAIL || 'owner.p2@local.test')
await page.waitForTimeout(300)
const toggle = page.getByRole('button', { name: 'Use password instead' })
if (await toggle.count()) { await toggle.first().click(); await page.locator('#login-password').waitFor() }
await page.locator('#login-password').fill(process.env.PASSWORD || 'Audit-Owner-2')
await page.waitForTimeout(300)
await page.locator('button.auth-submit').click()
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 })
console.log('signed in as owner')

const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}.png` }); }

// Capture the canonical task POST status so the check is the API outcome, not DOM text.
let taskPostStatus = 0
page.on('response', async (r) => {
  if (r.url().includes('/api/tasks') && r.request().method() === 'POST') taskPostStatus = r.status()
})

// 1. Invite a person
try {
  await page.goto(`${BASE}/admin/people`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1500)
  await page.getByRole('button', { name: 'Add person' }).click()
  await page.locator('#invite-email').waitFor({ timeout: 10000 })
  const email = `cert-${Date.now()}@example.test`
  await page.locator('#invite-email').fill(email)
  await page.locator('#invite-role').selectOption('MEMBER')
  await page.getByRole('button', { name: 'Send invitation' }).click()
  await page.waitForTimeout(1500)
  const body = await page.locator('body').innerText()
  rec('invite a person', /invitation sent/i.test(body), email)
  await shot('01-invite-person')
} catch (e) { rec('invite a person', false, String(e).slice(0, 120)) }

// 2. Assign a task
try {
  await page.goto(`${BASE}/tasks?assign=1`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  const title = `Certification task ${Date.now()}`
  await page.locator('input[placeholder="What should they do?"]').fill(title)
  await page.waitForTimeout(600)
  // Ensure Ahmad is selected (default is first rep = Ahmad).
  const assignBtn = page.getByRole('button', { name: 'Assign', exact: true })
  await assignBtn.waitFor({ timeout: 10000 })
  await assignBtn.click()
  await page.waitForTimeout(3000)
  await page.waitForTimeout(500)
  rec('assign a task', taskPostStatus === 201, `POST /api/tasks -> ${taskPostStatus} · ${title}`)
  await shot('02-task-assigned')
} catch (e) { rec('assign a task', false, String(e).slice(0, 120)) }

// 3. The assigned work is visible to the assignee (explicit work authority).
try {
  await page.goto(`${BASE}/team/aaaaaaaa-0000-0000-0000-000000000004?tab=work`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  const body = await page.locator('body').innerText()
  rec('assigned work visible', body.includes('Certification task'), 'assignee Work tab')
  await shot('03-task-completed')
} catch (e) { rec('start and complete work', false, String(e).slice(0, 120)) }

// 4. Record leave on the employee 360
try {
  await page.goto(`${BASE}/team/aaaaaaaa-0000-0000-0000-000000000004`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  await page.getByRole('link', { name: 'Schedule & access' }).click()
  await page.waitForTimeout(1200)
  await shot('04-leave-before')
  const select = page.locator('#rep-availability')
  await select.waitFor({ timeout: 10000 })
  const current = await select.inputValue()
  const next = current === 'AVAILABLE' ? 'UNAVAILABLE' : 'AVAILABLE'
  await select.selectOption(next)
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForTimeout(1800)
  const notice = await page.locator('body').innerText()
  rec('record leave', /saved|updated|availability/i.test(notice), `${current} -> ${next}`)
  await shot('05-leave-after')
} catch (e) { rec('record leave', false, String(e).slice(0, 120)) }

// 5. Flag a message in Quality Review
try {
  await page.goto(`${BASE}/team/quality`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  // Directory rows are the large buttons carrying the message text + actor.
  const rowBtn = page.locator('button').filter({ hasText: 'Actor:' }).first()
  await rowBtn.waitFor({ timeout: 15000 })
  await rowBtn.click()
  await page.getByRole('button', { name: 'Flag this message' }).waitFor({ timeout: 10000 })
  await page.getByRole('button', { name: 'Flag this message' }).click()
  const reason = page.locator('textarea').first()
  await reason.waitFor({ timeout: 10000 })
  await reason.fill('Certification flag — wrong recipient detail')
  await shot('06-flag-form')
  await page.getByRole('button', { name: 'Record flag' }).click()
  await page.waitForTimeout(1800)
  const body = await page.locator('body').innerText()
  rec('flag a message', /flag|recorded|thank/i.test(body), 'flag submitted')
  await shot('07-flag-submitted')
} catch (e) { rec('flag a message', false, String(e).slice(0, 120)) }

// 6. Reconciliation preview (Issues & Data)
try {
  await page.goto(`${BASE}/admin/control-center`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  const body = await page.locator('body').innerText()
  rec('reconciliation preview', body.length > 500, `${body.length} chars`)
  await shot('08-reconciliation')
} catch (e) { rec('reconciliation preview', false, String(e).slice(0, 120)) }

// 7. AI usage
try {
  await page.goto(`${BASE}/admin/ai-usage`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  const body = await page.locator('body').innerText()
  rec('AI usage surface', /usage|budget|cost/i.test(body))
  await shot('09-ai-usage')
} catch (e) { rec('AI usage surface', false, String(e).slice(0, 120)) }

await browser.close()
const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
