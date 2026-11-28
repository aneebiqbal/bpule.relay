/**
 * Studio V3 — mobile acceptance (iPhone 14). Onboarding, writing and preview
 * must be usable and must not overflow horizontally.
 */
import { test, expect, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ARTIFACT = path.join(process.cwd(), 'qa-artifacts', 'studio-v3-mobile.json')
const EMAIL = 'hr.accept@example.com'
const PASSWORD = 'scout-dev-password'

function record(entry: Record<string, unknown>) {
  mkdirSync(path.dirname(ARTIFACT), { recursive: true })
  writeFileSync(ARTIFACT, JSON.stringify({ at: new Date().toISOString(), ...entry }))
}

async function signIn(page: Page) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => undefined)
  const emailInput = page.locator('#login-email, input[type="email"]').first()
  const passInput = page.locator('#login-password, input[type="password"]').first()
  await emailInput.click()
  await emailInput.pressSequentially(EMAIL, { delay: 5 })
  await passInput.click()
  await passInput.pressSequentially(PASSWORD, { delay: 5 })
  await page.locator('button[type="submit"], button:has-text("Sign in")').first().click()
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60_000 })
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(1)
}

test('J9 mobile onboarding renders and writing autosaves', async ({ page }) => {
  test.setTimeout(300_000)
  await signIn(page)

  await page.goto('/content/new', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: 'HR / People', exact: true })).toBeVisible({ timeout: 60_000 })
  await expectNoHorizontalOverflow(page)

  await page.goto('/content', { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => undefined)
  await expectNoHorizontalOverflow(page)

  // Open a draft and write; autosave must work at mobile width too.
  const res = await page.request.get('/api/content/personas')
  const personas = ((await res.json()) as { personas?: Array<{ id: string }> }).personas ?? []
  const personaId = personas[0]?.id
  expect(personaId).toBeTruthy()

  await page.goto(`/studio/drafts/new?personaId=${personaId}`, { waitUntil: 'domcontentloaded' })
  await page.waitForURL(/\/studio\/drafts\/[0-9a-f-]{36}$/, { timeout: 60_000 })
  const editor = page.locator('textarea').first()
  await editor.fill('Mobile writing check.')
  await expect(page.getByText(/^Saved/)).toBeVisible({ timeout: 30_000 })
  await expectNoHorizontalOverflow(page)

  record({ journey: 'J9', result: 'PASS', personaId })
})
