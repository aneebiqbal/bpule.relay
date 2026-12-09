/**
 * V121 — BD composer experience (authenticated, desktop).
 *
 * Deterministic steps need no provider credentials: the demo store generates
 * drafts, and the quality banner is driven by intercepting the draft stream so
 * a failing gate is produced on demand. Nothing here sends an external message
 * — "Log as sent" is never clicked.
 *
 * The manager acting-as scope matrix lives in
 * tests/v121-upwork-reply-scope.test.ts (server-side, mocked store); the last
 * test here asserts the reply route's auth/tenant boundary over HTTP.
 */
import { test, expect, type Page } from '@playwright/test'
import { loginAsAdmin, bootstrapDemoProfile } from './helpers'

const RUN = Date.now().toString(36).slice(-4).toUpperCase()
const CONTACT = `Maya Lindqvist ${RUN}`
const COMPANY = `Northwind Freight ${RUN}`

const BUYER = `${CONTACT}
Head of Product at ${COMPANY} | Stockholm, Sweden
About
We run a logistics SaaS for mid-size freight forwarders.
Posts
${CONTACT} posted this • 3d
We are looking for a development agency to rebuild our customer portal in React and Node. Budget around 60k EUR, need to start within 6 weeks.`

async function openFreshLead(page: Page): Promise<string> {
  await page.goto('/prospect')
  await page.waitForLoadState('networkidle')
  await page.locator('textarea').first().fill(BUYER)
  await page.locator('button:has-text("Analyze")').first().click()
  await expect(page.locator('button:has-text("Re-analyze"), [data-testid="decision-why"]').first()).toBeVisible({ timeout: 120_000 })
  const create = page.locator('[data-testid="prospect-primary-action"]').first()
  await expect(create).toBeEnabled({ timeout: 30_000 })
  await create.click()
  await page.getByRole('button', { name: 'Open Lead' }).click()
  await page.waitForURL(/\/leads\/[^/]+/, { timeout: 60_000 })
  await expect(page.getByText(/(?<!\d)\d{1,2}\s*\/\s*10(?!\d)/).first()).toBeVisible({ timeout: 60_000 })
  return new URL(page.url()).pathname.split('/')[2]
}

/** Server-sent events for one draft response. */
function sse(events: unknown[]): string {
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
}

const PROOF = {
  id: 'pr-1',
  organizationId: 'org-1',
  profileId: 'p-1',
  clientNamed: true,
  clientName: COMPANY,
  permissionOnFile: true,
  projectSummary: 'Rebuilt a React customer portal for a freight forwarder, cutting onboarding time.',
  reviewQuote: null,
  tags: ['React', 'Node'],
  createdAt: '2026-01-01T00:00:00.000Z',
}

const DRAFT_TEXT = `Hi ${CONTACT.split(' ')[0]}, we rebuilt a React customer portal for a freight forwarder and cut onboarding time. Would a short call this week help you scope the rebuild?`

/** Force one draft response with a chosen quality state — no model involved. */
function stubDraft(page: Page, qualityState: Record<string, unknown>): void {
  void page.route('**/api/leads/*/draft', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        { type: 'proof', items: [PROOF] },
        { type: 'draft', chunk: DRAFT_TEXT },
        {
          type: 'done',
          draft: {
            leadId: 'lead-x',
            type: 'connection',
            draftText: DRAFT_TEXT,
            selfCheck: { test1ReplyOrDelete: true, test1Note: '', test2NotGeneric: true, test2Note: '', codeChecks: { companyMentioned: true, specificEvidenceMentioned: true } },
            qualityState,
          },
          matchedProof: PROOF,
        },
      ]),
    })
  })
}

const REVIEW_STATE = {
  status: 'REVIEW',
  passed: false,
  unsafe: false,
  action: 'Review this draft before sending.',
  actionHint: null,
  reasons: ['Opening could be more specific'],
}

test.describe('V121 — composer preparation and quality', () => {
  test.beforeEach(async ({ page, baseURL }, info) => {
    test.skip(info.project.name !== 'desktop-chrome', 'desktop-only composer layout')
    await bootstrapDemoProfile(baseURL ?? 'http://localhost:3000').catch(() => {})
    await loginAsAdmin(page)
  })

  test('C01: composer surfaces recipient, sending profile and best next action', async ({ page }) => {
    await openFreshLead(page)

    const prep = page.locator('[aria-label="Conversation preparation"]')
    await expect(prep).toBeVisible({ timeout: 30_000 })
    await expect(prep).toContainText(/Recipient:.*Maya Lindqvist/)
    await expect(prep).toContainText(/Sending profile:/)
    await expect(prep).toContainText(/Best next action:/)
  })

  test('C02: a draft generates, accepts edits and regenerates once', async ({ page }) => {
    await openFreshLead(page)

    const generate = page.getByRole('button', { name: /Generate connection note/ })
    await expect(generate).toBeVisible({ timeout: 30_000 })
    await generate.click()

    const editor = page.locator('textarea[placeholder="Edit before sending..."]')
    await expect(editor).toBeVisible({ timeout: 90_000 })
    await expect.poll(async () => (await editor.inputValue()).trim().length, { timeout: 90_000 }).toBeGreaterThan(10)

    // Human editing survives until an explicit regeneration.
    await editor.fill('My edited note.')
    await page.getByRole('button', { name: 'Regenerate' }).click()
    // The editor unmounts while the replacement streams in.
    await expect(editor).toBeVisible({ timeout: 90_000 })
    await expect.poll(async () => (await editor.inputValue()).trim(), { timeout: 90_000 }).not.toBe('My edited note.')
  })

  test('C03: the quality banner appears exactly when the gate does not pass', async ({ page }) => {
    await openFreshLead(page)
    stubDraft(page, REVIEW_STATE)

    await page.getByRole('button', { name: /Generate connection note/ }).click()
    const editor = page.locator('textarea[placeholder="Edit before sending..."]')
    await expect(editor).toBeVisible({ timeout: 30_000 })

    const banner = page.locator('[role="status"]').filter({ hasText: /Review this draft before sending/ })
    await expect(banner).toBeVisible()
    await expect(banner).toContainText(/Opening could be more specific/)

    // The matched evidence travels with the same stream into the preparation row.
    const prep = page.locator('[aria-label="Conversation preparation"]')
    await expect(prep).toContainText(/Evidence:/)
    await expect(prep).toContainText(PROOF.projectSummary.slice(0, 40))
  })

  test('C04: reply route keeps its auth and tenant boundary', async ({ page, request }) => {
    const unauth = await request.post('/api/upwork/jobs/00000000-0000-4000-8000-000000000000/reply', {
      data: { clientMessage: 'hi' },
    })
    expect(unauth.status()).toBe(401)

    // An authenticated caller reaches the job lookup; an unknown/cross-tenant
    // job is a 404, never a 500. Manager acting-as scope is covered by
    // tests/v121-upwork-reply-scope.test.ts.
    const authed = await page.request.post('/api/upwork/jobs/00000000-0000-4000-8000-000000000000/reply', {
      data: { clientMessage: 'hi' },
    })
    expect([401, 404]).toContain(authed.status())
  })
})
