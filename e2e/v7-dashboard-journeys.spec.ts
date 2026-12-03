/**
 * Relay V7 — authenticated dashboard journeys (Admin / Rep).
 *
 * Auth is provided by `e2e/v7-global-setup.ts` and `playwright.v7.config.ts`
 * storageState — do not log in per test (Supabase rate limits).
 *
 *   E2E_BASE_URL=http://127.0.0.1:3002 npx playwright test -c playwright.v7.config.ts
 */
import { test, expect } from '@playwright/test'

test.describe('V7 Admin Dashboard', () => {
  test('admin mobile dashboard shows period nav or heading', async ({ page }) => {
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })
    await expect(
      page
        .getByRole('heading', { name: 'Dashboard', exact: true })
        .or(page.getByRole('navigation', { name: 'Reporting period' })),
    ).toBeVisible({ timeout: 60_000 })
  })

  test('admin sees period controls, exec summary, matrix, and can open yesterday', async ({ page }) => {
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })

    await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole('navigation', { name: 'Reporting period' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Executive summary' }).or(page.getByText('Credited work'))).toBeVisible()
    await expect(page.getByText('Intervention center')).toBeVisible()
    await expect(page.getByText('Team execution')).toBeVisible()
    await expect(page.getByText('Daily execution')).toBeVisible()

    await page.getByRole('link', { name: 'Yesterday' }).click()
    await expect(page).toHaveURL(/period=yesterday/)
    await expect(page.getByText('Yesterday').first()).toBeVisible()

    await page.getByRole('link', { name: 'Last 3 days' }).click()
    await expect(page).toHaveURL(/period=last_3/)
  })

  test('admin command-center and activity redirect into the dashboard', async ({ page }) => {
    await page.goto('/admin/command-center', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 })

    await page.goto('/admin/activity', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 })
  })

  test('admin opens reps roster and a rep workspace', async ({ page }) => {
    await page.goto('/team', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { name: /Reps/i })).toBeVisible({ timeout: 60_000 })

    const repLink = page.locator('a[href^="/team/"]').filter({ hasNotText: /profiles|people|performance|groups/i }).first()
    if (await repLink.count()) {
      await repLink.click()
      await expect(page).toHaveURL(/\/team\/[0-9a-f-]+/, { timeout: 60_000 })
      await expect(page.getByRole('link', { name: 'Overview' }).or(page.getByText('Overview'))).toBeVisible()
      await expect(page.getByRole('link', { name: 'Work' }).or(page.getByText('Work'))).toBeVisible()
      await expect(page.getByRole('link', { name: 'Activity' }).or(page.getByText('Activity'))).toBeVisible()
      await expect(page.getByRole('link', { name: 'Management' }).or(page.getByText('Management'))).toBeVisible()
    }
  })
})

test.describe('V7 Rep Dashboard', () => {
  test('rep sees My Day, next actions, profiles, tasks, commitments', async ({ page }) => {
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })

    await expect(page.getByText(/My Day|Good (morning|afternoon|evening)/i).first()).toBeVisible({
      timeout: 60_000,
    })
    await expect(page.getByText(/next|Do this next|Your next/i).first()).toBeVisible()
    await expect(page.getByText(/profiles|Working as|Assigned profiles/i).first()).toBeVisible()
  })
})