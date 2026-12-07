/**
 * V9 intelligence core — authenticated acceptance journeys.
 *
 * Runs against the seeded local environment (Better Auth users in
 * relay_local_mac). No production writes, no external messaging.
 */
import { test, expect } from '@playwright/test'
import { loginAsAdmin, loginAsRep } from './helpers'

const DOSSIER_ID = '7a163f1c-bd79-44eb-955a-95176b83a4b7'
const MADIHA_REP_ID = 'aaaaaaaa-0000-0000-0000-000000000003'
const KNOWLEDGE_MARKER = 'Verified in V9 browser acceptance'

test.describe('V9 admin intelligence journeys', () => {
  test.setTimeout(240_000)
  test('knowledge → dossiers → brief → training → brain → conversion', async ({ page }) => {
    await loginAsAdmin(page)

    // 1. Admin edits and publishes approved company knowledge.
    await page.goto('/admin/knowledge')
    await expect(page.getByText(/Knowledge/).first()).toBeVisible({ timeout: 30_000 })
    const before = await (await page.request.get('/api/knowledge')).json() as {
      entries: Array<{ id: string; key: string; title: string; body: string; status: string }>
      revisions: unknown[]
    }
    const target = before.entries.find((entry) => entry.title.includes('Custom software'))
      ?? before.entries[0]
    expect(target, 'seeded knowledge entry').toBeTruthy()

    const revised = await page.request.patch(`/api/knowledge/${target.id}`, {
      data: { action: 'update', body: `${target.body} ${KNOWLEDGE_MARKER}` },
    })
    expect(revised.ok(), 'knowledge revise').toBeTruthy()
    const draft = (await revised.json()) as { entry: { id: string } }
    const published = await page.request.patch(`/api/knowledge/${draft.entry.id}`, {
      data: { action: 'publish' },
    })
    expect(published.ok(), 'knowledge publish').toBeTruthy()

    const after = await (await page.request.get('/api/knowledge')).json() as {
      entries: Array<{ id: string; body: string; status: string }>
      revisions: unknown[]
    }
    expect(after.entries.some((entry) => entry.status === 'published' && entry.body.includes(KNOWLEDGE_MARKER))).toBe(true)
    expect(after.revisions.length).toBeGreaterThan(before.revisions.length)

    // 2. Discovery dossier is inspectable with its evidence and workflows.
    await page.goto('/opportunities')
    await expect(page.getByText('Acme Checkout').first()).toBeVisible({ timeout: 20_000 })
    await page.goto(`/opportunities/${DOSSIER_ID}`)
    await expect(page.getByText('Rebuild checkout and payments').first()).toBeVisible()
    await expect(page.getByText('scaling checkout for peak season').first()).toBeVisible()
    await expect(page.getByText('Connected workflows').first()).toBeVisible()

    // 3. Executive brief separates revenue truth from pipeline estimate and
    //    drills into the open dossier.
    const brief = await (await page.request.get('/api/executive/brief?days=30')).json() as {
      revenue: { actualRevenue: string; pipelineBasis: string }
      qualifiedOpportunities: { count: number; top: Array<{ href: string; company: string }> }
      decisionsNeeded: Array<{ kind: string; href: string }>
    }
    expect(brief.revenue.actualRevenue).toBe('NOT_TRACKED')
    expect(['UNKNOWN', 'ESTIMATE']).toContain(brief.revenue.pipelineBasis)
    expect(brief.qualifiedOpportunities.count).toBeGreaterThanOrEqual(1)
    expect(brief.qualifiedOpportunities.top.some((row) => row.href === `/opportunities/${DOSSIER_ID}`)).toBe(true)
    expect(brief.decisionsNeeded.some((row) => row.href === `/opportunities/${DOSSIER_ID}`)).toBe(true)
    await page.goto('/admin/intelligence')
    await expect(page.getByText(/Executive|Brief/i).first()).toBeVisible({ timeout: 30_000 })

    // 4. Manager review queue sees submitted work; scoring persists.
    await page.goto('/team/training')
    await expect(page.getByText('Awaiting your score').first()).toBeVisible({ timeout: 30_000 })
    const queue = await (await page.request.get('/api/team/training/review-queue')).json() as {
      items: Array<{ repId: string; exerciseId: string }>
    }
    expect(queue.items.some((item) => item.repId === MADIHA_REP_ID && item.exerciseId === 'd1-e1')).toBe(true)
    const review = await page.request.post('/api/training/review', {
      data: { repId: MADIHA_REP_ID, exerciseId: 'd1-e1', status: 'passed', score: 92, feedback: 'Evidence mapping is specific.' },
    })
    expect(review.ok(), 'manager review').toBeTruthy()
    const team = await (await page.request.get('/api/team/training')).json() as {
      team: Array<{ repId: string; readiness: { passed: number } }>
    }
    expect(team.team.find((row) => row.repId === MADIHA_REP_ID)?.readiness.passed).toBeGreaterThanOrEqual(1)

    // 5. Recommendation feedback is recorded and counted in the digest.
    const feedback = await page.request.post('/api/brain/feedback', {
      data: {
        recommendationKey: `dossier:${DOSSIER_ID}`,
        subjectType: 'opportunity',
        subjectId: DOSSIER_ID,
        state: 'accepted',
        note: 'Accepted the recommended research step.',
      },
    })
    expect(feedback.ok(), 'brain feedback').toBeTruthy()
    const digest = await page.request.get('/api/brain/digest')
    expect(digest.ok(), 'brain digest').toBeTruthy()
    expect(JSON.stringify(await digest.json())).toMatch(/accepted/)

    // 6. Qualified opportunity converts once into an assigned lead.
    const conversion = await page.request.post(`/api/opportunities/${DOSSIER_ID}/convert`, {
      data: { assigneeRepId: MADIHA_REP_ID },
    })
    expect(conversion.ok(), 'dossier conversion').toBeTruthy()
    const converted = (await conversion.json()) as { lead: { id: string } | null; converted: boolean; alreadyConverted?: boolean }
    expect(converted.alreadyConverted || converted.converted).toBe(true)
    expect(converted.lead?.id).toBeTruthy()
    const dossierAfter = await (await page.request.get(`/api/opportunities/${DOSSIER_ID}`)).json() as {
      dossier: { status: string; converted_lead_id: string | null }
    }
    expect(dossierAfter.dossier.status).toBe('CONVERTED')
    expect(dossierAfter.dossier.converted_lead_id).toBe(converted.lead?.id)
  })
})

test.describe('V9 rep Today journey', () => {
  test.setTimeout(180_000)
  test('Today surfaces the next onboarding day and training remains accessible', async ({ page }) => {
    await loginAsRep(page)
    await page.goto('/dashboard')
    await expect(page.getByText('Start training day 2').first()).toBeVisible({ timeout: 40_000 })
    await page.goto('/training')
    await expect(page.getByText('BD onboarding').first()).toBeVisible({ timeout: 20_000 })

    // Tenant/role isolation: a rep cannot read the manager review queue.
    const forbidden = await page.request.get('/api/team/training/review-queue')
    expect(forbidden.status()).toBe(403)
  })
})
