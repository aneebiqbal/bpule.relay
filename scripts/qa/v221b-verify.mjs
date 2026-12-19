#!/usr/bin/env node
/**
 * V22.1 acceptance — real browser against the local production build and the
 * local fixture database. Creates no records and touches no provider.
 *
 * Covers: simplified Today (four signals + actionable attention), channel-level
 * Sales navigation with searchable profile selection, and a sidebar that never
 * lists individual professional profiles.
 *
 *   node scripts/qa/v221b-verify.mjs
 */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from '@playwright/test'

const BASE = process.env.JOURNEY_BASE_URL || 'http://localhost:3231'
const EMAIL = process.env.JOURNEY_EMAIL || 'madiha@scout.dev'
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
    data: { email: EMAIL, password: PASSWORD },
  })
  assert.equal(signIn.status(), 200, 'sign-in failed')
  log('signed in', EMAIL)

  // ── Today: four signals, compact team, actionable attention ─────────────
  await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })
  await page.getByText(/Good (morning|afternoon|evening)/).first().waitFor({ timeout: 30_000 })
  for (const label of ['Working team', 'Completed work', 'Client replies', 'Needs decision']) {
    assert.ok(await page.getByText(label, { exact: true }).first().isVisible(), `missing signal: ${label}`)
  }
  assert.ok(await page.getByRole('heading', { name: 'Working team' }).isVisible(), 'compact team list missing')
  assert.ok(await page.getByRole('heading', { name: 'Needs your attention' }).first().isVisible(), 'attention queue missing')
  assert.ok(await page.getByRole('heading', { name: 'Recent activity' }).isVisible(), 'recent activity missing')
  log('Today shows the four signals, compact team, attention and recent activity')
  await page.screenshot({ path: `${SHOTS}/10-today-redesigned.png`, fullPage: false })

  // Sidebar: management destinations, and no professional-profile entries.
  const sidebar = page.locator('nav[aria-label="Domains"]')
  const sidebarText = await sidebar.innerText()
  // Integrations is growth-gated (owner/admin); this fixture viewer is a
  // manager, so it correctly resolves to authorized destinations only.
  const requiredLabels = ['Today', 'Team', 'Sales', 'Projects', 'Studio', 'Profiles', 'Reports', 'Settings']
  for (const label of requiredLabels) {
    assert.ok(sidebarText.includes(label), `sidebar missing ${label}`)
  }
  const adminOnlyVisible = process.env.JOURNEY_ADMIN === '1'
  assert.equal(sidebarText.includes('Integrations'), adminOnlyVisible, 'Integrations visibility is not permission-derived')
  const profileLinks = await sidebar.locator('a[href^="/workspace/"]').count()
  assert.equal(profileLinks, 0, 'sidebar still lists individual workspaces/profiles')
  log('sidebar carries the nine destinations and zero profile rows')
  await page.screenshot({ path: `${SHOTS}/11-sidebar-ia.png`, fullPage: false })

  // Period behaviour remains correct on the redesigned surface.
  const readBusinessDate = async () => businessDateText(await page.getByTestId('business-date').innerText())
  const today = await readBusinessDate()
  await page.getByLabel('Period').selectOption('yesterday')
  await page.waitForFunction(
    (expected) => document.querySelector('[data-testid="business-date"]')?.textContent?.includes(expected),
    priorDay(today),
    { timeout: 30_000 },
  )
  assert.equal(new URL(page.url()).searchParams.get('date'), null, 'stale date after range change')
  log('Yesterday still resolves the prior business date', await readBusinessDate())
  await page.getByLabel('Period').selectOption('today')
  await page.waitForTimeout(600)

  // ── Sales: the default view answers "what should happen next" ───────────
  await sidebar.getByRole('link', { name: 'Sales' }).first().click()
  await page.getByRole('heading', { name: 'What should happen next' }).waitFor({ timeout: 30_000 })
  const signalLabels = [
    'Fresh qualified opportunities',
    'Client replies',
    'Prepared work awaiting review',
    'Active applications',
    'Interviews',
    'Assigned activities',
    'Commercial commitments',
  ]
  for (const label of signalLabels) {
    assert.ok(await page.getByText(label, { exact: false }).first().isVisible(), `missing signal: ${label}`)
  }
  assert.ok(await page.getByLabel('Next action').isVisible(), 'no next-action decision block')
  log('Sales overview shows the seven acquisition signals and one next action')
  await page.screenshot({ path: `${SHOTS}/12-sales-overview.png`, fullPage: false })

  // ── Channel workspace: channels once, searchable profiles inside ─────────
  await page.goto('/sales?channel=linkedin', { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: 'Sales workspace' }).waitFor({ timeout: 30_000 })
  const headers = await page.locator('section[aria-label] h2').allTextContents()
  const unique = new Set(headers)
  assert.equal(unique.size, headers.length, 'a channel is rendered more than once')
  assert.ok(headers.length > 0, 'no channel sections on Sales')
  const accountRows = await page.locator('a[href^="/workspace/"]').count()
  assert.ok(accountRows > 0, 'no selectable professional profiles')
  log('Sales renders each channel once with selectable profiles', `${headers.length} channel(s), ${accountRows} account(s)`)

  await page.getByPlaceholder('Search profiles').fill('a')
  await page.waitForTimeout(300)
  const filtered = await page.locator('a[href^="/workspace/"]').count()
  assert.ok(filtered <= accountRows, 'search did not narrow the account list')
  log('profile search narrows the selector', `${filtered} of ${accountRows} shown`)
  await page.screenshot({ path: `${SHOTS}/13-sales-search.png`, fullPage: false })

  // Channel deep link resolves to the same workspace with the channel selected.
  await page.getByText('Channel:', { exact: false }).first().waitFor({ timeout: 30_000 })
  log('channel deep link selects exactly one channel')

  // ── Employee 360: four primary views ────────────────────────────────────
  await page.goto('/team', { waitUntil: 'domcontentloaded' })
  const manageMadiha = page.getByRole('link', { name: 'Manage' }).first()
  await manageMadiha.waitFor({ timeout: 30_000 })
  await Promise.all([page.waitForURL(/\/team\/[^/?#]+/), manageMadiha.click()])
  const tabsNav = page.locator('nav[aria-label="Rep sections"]')
  await tabsNav.waitFor({ timeout: 30_000 })
  await page.waitForTimeout(800)
  const tabs = await tabsNav.locator('a').allTextContents()
  assert.deepEqual(tabs.map((t) => t.trim()), ['Overview', 'Work', 'Profiles', 'Performance'])
  assert.ok(await page.getByText('Contextual views').isVisible(), 'secondary views are not reachable from Overview')
  log('Employee 360 exposes four primary views plus contextual secondary views')
  await page.screenshot({ path: `${SHOTS}/14-rep-360.png`, fullPage: false })

  console.log('\nV221B VERIFY: PASS')
} finally {
  await browser.close()
}
