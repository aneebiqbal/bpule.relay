/**
 * V10.2 production-regression certification.
 *
 * Reproduces the owner's reported conditions in the seeded local env:
 * lead 10000000-…aa ("Meltzer Co") has no canonical score and one inbound
 * message with no verified sender. No production access, no external messaging.
 */
import { test, expect } from '@playwright/test'
import { loginAsRep, loginAsAdmin } from './helpers'

const LEAD = '10000000-0000-0000-0000-0000000000aa'
const OPTOUT_LEAD = '10000000-0000-0000-0000-0000000000bb'
const MSG = '4e2cd5bf-5d65-4121-8e94-386e67e8d233'
const CROSS_ORG_LEAD = 'e2a6f256-d6a2-4df8-9c5c-d616de13e856'

test.describe('V10.2 reported-lead reproduction (rep)', () => {
  // The journey mutates the fixture (confirm + rescore); run it once.
  test.describe.configure({ retries: 0 })
  test.setTimeout(240_000)
  test('stale score, unverified sender, rescore, confirm, reply, opt-out, permissions', async ({ page }) => {
    await loginAsRep(page)

    // 1 + 3. The lead opens; the warning is visible; the unverified message is
    // individually identifiable through the sender API.
    await page.goto(`/leads/${LEAD}`)
    await expect(page.getByText('Thread identity not verified')).toBeVisible({ timeout: 40_000 })
    await expect(page.getByText(/no verified sender/i).first()).toBeVisible()
    const review = await (await page.request.get(`/api/leads/${LEAD}/sender`)).json() as {
      messages: Array<{ id: string; provenance: { verification: string } }>
    }
    expect(review.messages.filter((m) => m.provenance.verification === 'UNVERIFIED')).toHaveLength(1)

    // 4. Review sender opens a functional interface (deep link, not ?tab=sender).
    await page.goto(`/leads/${LEAD}?senderReview=1`)
    await expect(page.getByText('Review sender identity').first()).toBeVisible({ timeout: 20_000 })

    // 2. Rescore is actionable (completes or returns an actionable failure).
    const rescore = await page.request.post(`/api/leads/${LEAD}/refresh-intelligence`, {
      headers: { 'x-force-refresh': 'true' },
    })
    const rescoreBody = await rescore.json() as { refreshed: boolean; reason?: string; actionable?: boolean }
    // Completes, or fails with a named next action — never a dead end.
    expect(rescore.ok() || rescoreBody.actionable === true, 'rescore actionable').toBe(true)
    expect(rescoreBody).toHaveProperty('refreshed')

    // 5 + 6. Manual confirmation persists and is audited.
    const confirm = await page.request.post(`/api/leads/${LEAD}/sender/confirm`, {
      data: { messageId: MSG, note: 'Known prospect from the conference.' },
    })
    expect(confirm.ok(), 'manual confirmation').toBeTruthy()
    const after = await (await page.request.get(`/api/leads/${LEAD}/sender`)).json() as {
      messages: Array<{ id: string; provenance: { verification: string } }>
      confirmations: unknown[]
    }
    expect(after.messages.find((m) => m.id === MSG)?.provenance.verification).toBe('VERIFIED')
    expect(after.confirmations.length).toBeGreaterThan(0)

    // 7. Reply preparation works from the now-trusted context.
    const draft = await page.request.post(`/api/leads/${LEAD}/draft`, {
      data: { type: 'reply', replyToMessageId: MSG },
      timeout: 60_000,
    })
    expect(draft.ok(), 'reply draft').toBeTruthy()
    const draftBody = await draft.text()
    expect(draftBody).toMatch(/done|generation_|draft/)

    // 8. An explicit opt-out stays blocked.
    const optout = await page.request.post(`/api/leads/${OPTOUT_LEAD}/draft`, {
      data: { type: 'reply', replyToMessageId: 'a0e7f8ad-5fe1-4eab-81f3-0a422070e732' },
      timeout: 60_000,
    })
    const optoutBody = await optout.text()
    expect(optoutBody, 'opt-out blocked').toMatch(/blocked|opted out|not be contacted|stop|generation_block/i)

    // 9. Rep cannot reach admin/owner surfaces.
    expect((await page.request.get('/api/admin/contracts')).status()).toBe(403)
    expect((await page.request.get('/api/revenue')).status()).toBe(403)
  })
})

test.describe('V10.2 manager/admin permissions', () => {
  test.setTimeout(180_000)
  test('admin can review an in-org lead; cross-org access is 404', async ({ page }) => {
    await loginAsAdmin(page)
    const ok = await page.request.get(`/api/leads/${LEAD}/sender`)
    expect(ok.ok(), 'admin in-org review').toBeTruthy()
    const cross = await page.request.get(`/api/leads/${CROSS_ORG_LEAD}/sender`)
    expect(cross.status(), 'cross-org is invisible').toBe(404)
  })
})
