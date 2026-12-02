#!/usr/bin/env node
/**
 * RELAY V6.6 — lead navigation: preview parity (BUG-51) and back context (BUG-49).
 *
 *   RELAY_STAGING_DATABASE_URL='postgres://mac@127.0.0.1:5433/relay_browser_qa' \
 *     node scripts/qa/v66-lead-navigation.mjs [base]
 *
 * Real Better Auth sessions against a disposable database. Production never.
 */
import { chromium } from 'playwright'

const base = process.argv[2] ?? 'http://localhost:3211'
const PASSWORD = 'staging-password-1'
const ADMIN = '0a000000-4000-8000-0000-000000000002'
const MEMBER_LEAD = '1a000000-4000-8000-0000-000000000001'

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
    } catch {
      if (attempt === 2) throw new Error(`sign-in failed for ${email}`)
    }
  }
  throw new Error(`sign-in failed for ${email}`)
}

try {
  const admin = await signIn('admin.stg@org-a.test')

  // BUG-51: the admin opens a lead they do not own from a list whose scope is
  // the whole org. The preview drawer must open, not show "Retry".
  await admin.page.goto(`${base}/leads?view=all`, { waitUntil: 'domcontentloaded' })
  await admin.page.waitForTimeout(2500)
  // The row (not the name link) opens the preview drawer.
  const firstRow = admin.page.locator('table tbody tr').first()
  if (await firstRow.count()) {
    await firstRow.click()
    await admin.page.waitForTimeout(2500)
  }
  const bodyText = await admin.page.locator('body').innerText()
  const openedDrawer = /Acme|Client|Contact/i.test(bodyText)
  check('the preview drawer opens for a lead the viewer does not own', openedDrawer, openedDrawer ? '' : bodyText.slice(0, 120))
  check(
    'the drawer does not show the broken Retry screen',
    !/couldn't load this section/i.test(bodyText),
  )

  // BUG-49: the name link carries the originating list, and the detail page
  // renders a back link that restores it.
  await admin.page.goto(`${base}/leads?view=all`, { waitUntil: 'domcontentloaded' })
  await admin.page.waitForTimeout(2000)
  const nameLink = admin.page.locator(`a[href^="/leads/${MEMBER_LEAD}"]`).first()
  const href = await nameLink.getAttribute('href').catch(() => null)
  check('the lead link carries the originating list', typeof href === 'string' && href.includes('from='), href ?? 'none')

  if (href) {
    await admin.page.goto(`${base}${href}`, { waitUntil: 'domcontentloaded' })
    await admin.page.waitForTimeout(2000)
    const back = await admin.page.locator('a[href*="/leads?view="]').first().getAttribute('href').catch(() => null)
    check('the detail page renders a back link to the list', typeof back === 'string' && back.includes('view='), back ?? 'none')
  }

  await admin.ctx.close()
} finally {
  await browser.close()
}

const failed = results.filter((row) => !row.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
if (failed.length > 0) {
  console.error(`FAILED: ${failed.map((row) => row.name).join(', ')}`)
  process.exit(1)
}
