/**
 * V15 production smoke — read-only, authenticated, desktop + mobile.
 *
 *   BASE_URL=https://relay.bpulse.dev SMOKE_EMAIL=... SMOKE_PASSWORD=... \
 *     node scripts/qa/v15-production-smoke.mjs
 *
 * No writes: only GET navigations and read APIs. Confirms the deployed build
 * serves the unified Team workspace and the V15 navigation on both viewports.
 */
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL || 'https://relay.bpulse.dev'
const EMAIL = process.env.SMOKE_EMAIL || 'hassan@scout.dev'
const PASSWORD = process.env.SMOKE_PASSWORD || 'scout-dev-password'

async function login(page) {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#login-email', { timeout: 60000 })
  await page.waitForTimeout(800)
  await page.locator('#login-email').fill(EMAIL)
  await page.locator('#login-password').fill(PASSWORD)
  await page.waitForFunction(() => !document.querySelector('button.auth-submit')?.hasAttribute('disabled'), null, { timeout: 30000 })
  await Promise.all([
    page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 }),
    page.locator('button.auth-submit').click(),
  ])
}

const results = []
const errors = []

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const browser = await chromium.launch({ headless: true })

for (const viewport of [{ width: 1440, height: 1000, label: 'desktop' }, { width: 375, height: 844, label: 'mobile' }]) {
  const page = await browser.newPage({ viewport })
  page.on('pageerror', (e) => errors.push(`${viewport.label}: ${e.message.slice(0, 120)}`))
  try {
    await login(page)
    check(`${viewport.label}: login lands on the app`, !page.url().includes('/login'), page.url())

    for (const path of ['/dashboard', '/team', '/api/admin/health', '/api/tasks', '/api/knowledge', '/api/eval/communication', '/api/opportunities/recovery']) {
      const res = await page.request.get(`${BASE}${path}`)
      check(`${viewport.label}: ${path}`, res.status() < 500, `HTTP ${res.status()}`)
    }

    await page.goto(`${BASE}/team`, { waitUntil: 'networkidle' })
    const teamText = await page.locator('body').innerText()
    const tabs = ['People', 'Profiles', 'Work'].filter((t) => teamText.includes(t))
    check(`${viewport.label}: Team workspace tabs`, tabs.length === 3, tabs.join(', '))

    const nav = await page.locator('body').innerText()
    const domains = ['Today', 'Team', 'Sales', 'Projects', 'Studio'].filter((t) => nav.includes(t))
    const required = viewport.label === 'mobile' ? ['Today', 'Team', 'Sales'] : ['Today', 'Team', 'Sales', 'Projects', 'Studio']
    const missing = required.filter((t) => !domains.includes(t))
    check(`${viewport.label}: V15 navigation`, missing.length === 0, domains.join(', '))

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    check(`${viewport.label}: no horizontal overflow on /team`, overflow <= 2, `${overflow}px`)
    await page.screenshot({ path: `qa-artifacts/v15/production-${viewport.label}-team.png`, fullPage: true })
  } catch (error) {
    check(`${viewport.label}: smoke`, false, error instanceof Error ? error.message : String(error))
  } finally {
    await page.close()
  }
}

await browser.close()
const failed = results.filter((r) => !r.ok)
console.log(`\nproduction smoke: ${results.length - failed.length}/${results.length} passed; page errors: ${errors.length}`)
if (errors.length) console.log(errors.slice(0, 5).join('\n'))
process.exit(failed.length > 0 ? 1 : 0)
