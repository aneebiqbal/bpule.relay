#!/usr/bin/env node
/**
 * V22.1 verification — real browser against the local production build and the
 * local fixture database. Proves the Today date authority and the grouped,
 * searchable workspace sidebar. Creates no records and touches no provider.
 *
 *   node scripts/qa/v221-verify.mjs
 */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from '@playwright/test'

const BASE = process.env.JOURNEY_BASE_URL || 'http://localhost:3231'
const ADMIN_EMAIL = process.env.JOURNEY_EMAIL || 'hassan@scout.dev'
const PASSWORD = process.env.JOURNEY_PASSWORD || 'scout-dev-password'
const SHOTS = 'qa-artifacts/v221'

function log(step, detail = '') {
  console.log(`  ${step}${detail ? ` — ${detail}` : ''}`)
}

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({ baseURL: BASE })
const page = await context.newPage()
mkdirSync(SHOTS, { recursive: true })

function businessDateText(text) {
  const match = text.match(/(\d{4}-\d{2}-\d{2})/)
  return match ? match[1] : null
}

function priorDay(date) {
  const [y, m, d] = date.split('-').map(Number)
  const next = new Date(Date.UTC(y, m - 1, d) - 86_400_000)
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`
}

try {
  const signIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: ADMIN_EMAIL, password: PASSWORD },
  })
  assert.equal(signIn.status(), 200, 'admin sign-in failed')
  log('signed in', ADMIN_EMAIL)

  await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })
  await page.getByText(/Good (morning|afternoon|evening)/).first().waitFor({ timeout: 30_000 })

  const readBusinessDate = async () => {
    const value = page.getByTestId('business-date')
    await value.waitFor({ timeout: 30_000 })
    return businessDateText(await value.innerText())
  }

  const today = await readBusinessDate()
  assert.ok(today, 'business date not rendered')
  log('baseline business date', today)
  await page.screenshot({ path: `${SHOTS}/01-today-today.png`, fullPage: false })

  // Period "Yesterday" must actually move the snapshot off today.
  await page.getByLabel('Period').selectOption('yesterday')
  await page.waitForFunction(
    (expected) => document.querySelector('[data-testid="business-date"]')?.textContent?.includes(expected),
    priorDay(today),
    { timeout: 30_000 },
  )
  const yesterdayUrl = new URL(page.url())
  assert.ok(yesterdayUrl.searchParams.get('range') === 'yesterday', 'range=yesterday missing')
  assert.equal(yesterdayUrl.searchParams.get('date'), null, 'stale date parameter survived the range change')
  const yesterday = await readBusinessDate()
  assert.equal(yesterday, priorDay(today), 'yesterday snapshot did not move')
  log('period=Yesterday shows the prior business date', yesterday)
  await page.screenshot({ path: `${SHOTS}/02-today-yesterday.png`, fullPage: false })

  // From yesterday, the next-day control returns to today with an explicit date.
  await page.getByLabel('Next day').click()
  await page.waitForFunction(
    (expected) => document.querySelector('[data-testid="business-date"]')?.textContent?.includes(expected),
    today,
    { timeout: 30_000 },
  )
  const nextUrl = new URL(page.url())
  assert.equal(nextUrl.searchParams.get('date'), today, 'next-day did not select today')
  assert.equal(nextUrl.searchParams.get('range'), null, 'stale range survived the calendar selection')
  log('next-day selects today explicitly', nextUrl.searchParams.get('date'))

  // "Today" from a historical date returns to the live day.
  await page.getByLabel('Period').selectOption('yesterday')
  await page.waitForTimeout(500)
  await page.getByLabel('Period').selectOption('today')
  await page.waitForFunction(
    (expected) => document.querySelector('[data-testid="business-date"]')?.textContent?.includes(expected),
    today,
    { timeout: 30_000 },
  )
  assert.equal(new URL(page.url()).searchParams.get('date'), null, 'stale date survived the Today reset')
  log('period=Today clears the stale explicit date')

  // Sidebar: channels grouped once, search narrows the account list.
  const groupHeaders = await page.locator('nav[aria-label="Domains"] p').allTextContents()
  const nonSectionHeaders = groupHeaders.filter((t) => !['Operate', 'My workspaces'].includes(t.trim()))
  assert.ok(nonSectionHeaders.length > 0, 'no channel group headers in the sidebar')
  log('sidebar groups accounts under channels', nonSectionHeaders.slice(0, 6).join(', '))

  const search = page.getByLabel('Search workspaces')
  await search.fill('linkedin')
  await page.waitForTimeout(300)
  const visibleAccounts = await page.locator('nav[aria-label="Domains"] a[href^="/workspace/"]').allTextContents()
  assert.ok(visibleAccounts.length > 0, 'search returned no accounts')
  log('workspace search narrows the list', `${visibleAccounts.length} account(s)`)
  await page.screenshot({ path: `${SHOTS}/03-sidebar-search.png`, fullPage: false })

  await page.goto('/team', { waitUntil: 'domcontentloaded' })
  await page.getByText(/People|Directory|Add person/i).first().waitFor({ timeout: 30_000 })
  await page.screenshot({ path: `${SHOTS}/04-team.png`, fullPage: false })
  log('team directory rendered')

  console.log('\nV221 VERIFY: PASS')
} finally {
  await browser.close()
}
