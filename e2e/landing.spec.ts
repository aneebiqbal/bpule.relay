import { test, expect } from '@playwright/test'

/**
 * Landing page smoke tests — "from chaos to clarity".
 *
 * Verifies the page renders its eight sections, the hero sequence resolves
 * into the Today workspace, every CTA points at a real route, the two
 * interactive pieces work, nothing overflows horizontally and reduced motion
 * shows the finished state.
 */

const SECTIONS = ['hero', 'chaos', 'intelligence', 'workspaces', 'teams', 'execution', 'growth', 'start', 'faq', 'close']

test.describe('Landing — renders', () => {
  for (const vp of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    test(`hero resolves at ${vp.name}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } })
      const page = await context.newPage()
      await page.goto('/', { waitUntil: 'domcontentloaded' })

      // The headline is server-rendered and never waits on the animation.
      await expect(page.getByRole('heading', { level: 1, name: 'Growth has too many moving parts.' })).toBeVisible()

      // After the sequence the next move is docked in the workspace.
      const panel = page.locator('.rx-stage__panel')
      await expect(panel).toHaveCSS('opacity', '1', { timeout: 8000 })
      await expect(panel).toContainText('Reply to Sarah Chen')
      await expect(page.locator('.rx-sig')).toHaveCount(7)

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow).toBeLessThanOrEqual(0)

      await context.close()
    })
  }

  test('all sections present, one h1', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    for (const id of SECTIONS) {
      await expect(page.locator(`[data-section="${id}"]`)).toBeAttached()
    }
    await expect(page.locator('h1')).toHaveCount(1)
  })
})

test.describe('Landing — CTAs and links', () => {
  test('every primary CTA links to signup', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    for (const id of ['nav', 'hero-primary', 'plan-primary', 'close-primary', 'dock']) {
      await expect(page.locator(`[data-landing-cta="${id}"]`)).toHaveAttribute('href', '/signup')
    }
  })

  test('workspace index links resolve', async ({ page, request }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    const hrefs = await page.locator('.rx a[href^="/"]').evaluateAll((links) =>
      Array.from(new Set(links.map((a) => a.getAttribute('href') as string))),
    )
    expect(hrefs.length).toBeGreaterThan(8)
    for (const href of hrefs) {
      const response = await request.get(href)
      expect(response.status(), href).toBe(200)
    }
  })
})

test.describe('Landing — interaction', () => {
  test('choosing a signal shows its reading', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' })
    const tab = page.getByRole('tab', { name: /No reply in five days/ })
    await tab.scrollIntoViewIfNeeded()
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tabpanel', { name: /No reply in five days/ })).toContainText('Send the follow-up')
  })

  test('a person approves the draft, and can replay', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' })
    const demo = page.locator('.rx-exec')
    await demo.scrollIntoViewIfNeeded()

    await demo.getByRole('button', { name: 'Shorter' }).click()
    await expect(demo.locator('.rx-exec__draft')).toContainText('We own a defined outcome')

    await demo.getByRole('button', { name: 'Approve this draft' }).click()
    await expect(demo.getByRole('status')).toContainText('Approved by you')
    const replay = demo.getByRole('button', { name: 'Replay' })
    await expect(replay).toBeFocused()

    await replay.click()
    await expect(demo.getByRole('button', { name: 'Approve this draft' })).toBeFocused()
  })
})

test.describe('Landing — reduced motion', () => {
  test('shows the finished state immediately', async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce' })
    const page = await context.newPage()
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('.rx-stage__panel')).toHaveCSS('opacity', '1')
    await expect(page.locator('[data-rx="armed"]')).toHaveCount(0)
    await context.close()
  })
})
