import { chromium } from 'playwright'
import fs from 'node:fs'

/**
 * Production-build acceptance: hydration errors, light/dark, desktop/mobile.
 * Isolated cloned database. No production data, no external message.
 */
const BASE = process.env.BASE || 'http://127.0.0.1:3213'
const PASSWORD = process.env.PASSWORD || 'scout-dev-password'
const OUT = process.env.OUT || 'artifacts/workforce-cert'
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ ignoreHTTPSErrors: true })
const report = { errors: [], shots: [] }

async function login(email, viewport, dark) {
  const context = await browser.newContext({ viewport, ignoreHTTPSErrors: true })
  if (dark) {
    await context.addInitScript(() => {
      try { localStorage.setItem('relay-theme', 'dark') } catch {}
    })
  }
  const page = await context.newPage()
  const errors = []
  page.on('console', (msg) => {
    const text = msg.text()
    if (msg.type() === 'error' && /hydrat|didn't match|server error|Minified React error #418|#418/i.test(text)) {
      errors.push(text.slice(0, 200))
    }
  })
  page.on('pageerror', (err) => {
    if (/hydrat|#418/i.test(String(err))) errors.push(String(err).slice(0, 200))
  })
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 60000 })
  await page.locator('#login-email').fill(email)
  await page.locator('#login-password').fill(PASSWORD)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 }).catch(() => {})
  await page.waitForTimeout(1500)
  return { context, page, errors }
}

async function sweep(role, email, paths) {
  for (const [label, viewport, dark] of [['desktop-light', { width: 1440, height: 900 }, false], ['desktop-dark', { width: 1440, height: 900 }, true], ['mobile-light', { width: 390, height: 844 }, false]]) {
    const { context, page, errors } = await login(email, viewport, dark)
    for (const [name, path] of paths) {
      await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await page.waitForTimeout(3500)
      const shot = `${OUT}/${role}-${name}-${label}.png`
      await page.screenshot({ path: shot, fullPage: false })
      report.shots.push(shot)
    }
    report.errors.push({ role, label, errors })
    await context.close()
  }
}

await sweep('owner', 'hassan@scout.dev', [['dashboard', '/dashboard'], ['team', '/team?tab=people'], ['performance', '/performance']])
await sweep('rep', 'madiha@scout.dev', [['dashboard', '/dashboard'], ['team-rep', '/team'], ['performance', '/performance'], ['profiles', '/team/aaaaaaaa-0000-0000-0000-000000000003?tab=profiles']])

const hydration = report.errors.filter((row) => row.errors.length > 0)
console.log('SHOTS', report.shots.length)
console.log('HYDRATION_ERRORS', JSON.stringify(hydration, null, 1))
console.log('VERDICT', hydration.length === 0 ? 'PASS' : 'FAIL')
await browser.close()
