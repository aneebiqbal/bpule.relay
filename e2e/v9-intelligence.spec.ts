/**
 * V9 intelligence core — authenticated acceptance journeys.
 *
 * Runs against the seeded local environment (Better Auth users in
 * relay_local_mac). No production writes, no external messaging. Order matters:
 * the rep journey submits onboarding work that the manager journey then reviews.
 */
import { test, expect } from '@playwright/test'
import { loginAsAdmin, loginAsRep } from './helpers'

const MADIHA_REP_ID = 'aaaaaaaa-0000-0000-0000-000000000003'
const AHMAD_REP_ID = 'aaaaaaaa-0000-0000-0000-000000000004'
const KNOWLEDGE_MARKER = 'Verified in V9 browser acceptance'

test.describe('V9 rep Today journey', () => {
  test.setTimeout(180_000)
  test('rep submits onboarding work and Today surfaces the next untouched day', async ({ page }) => {
    await loginAsRep(page)

    // Day 2 exercise submitted by the trainee (a manager still has to score it).
    const submit = await page.request.post('/api/training/progress', {
      data: { exerciseId: 'd2-e1', status: 'submitted', answer: 'Explicit buyer states a need; hiring signal is separate.' },
    })
    expect(submit.ok(), 'trainee submission').toBeTruthy()

    await page.goto('/dashboard')
    await expect(page.getByText('Start training day 3').first()).toBeVisible({ timeout: 40_000 })
    await page.goto('/training')
    await expect(page.getByText('BD onboarding').first()).toBeVisible({ timeout: 20_000 })

    // Tenant/role isolation: a rep cannot read the manager review queue.
    const forbidden = await page.request.get('/api/team/training/review-queue')
    expect(forbidden.status()).toBe(403)
  })
})

test.describe('V9 admin intelligence journeys', () => {
  test.setTimeout(240_000)
  test('knowledge → dossiers → brief → training review → brain → conversion', async ({ page }) => {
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
    const exportRes = await page.request.get('/api/knowledge?format=export')
    expect(exportRes.ok(), 'knowledge export').toBeTruthy()
    const snapshot = await exportRes.json() as { entries: unknown[]; revisions: unknown[] }
    expect(snapshot.entries.length).toBeGreaterThan(0)
    expect(snapshot.revisions.length).toBe(after.revisions.length)

    // A fresh dossier keeps this journey repeatable: conversion mutates state,
    // so the test never depends on a previously seeded row.
    const suffix = Date.now().toString(36)
    const created = await (await page.request.post('/api/opportunities', {
      data: {
        company: `Acme Checkout ${suffix}`,
        title: 'Rebuild checkout and payments',
        signalKey: `acme-checkout-${suffix}`,
        urgency: 'CURRENT',
        evidence: [{ text: 'scaling checkout for peak season', source: 'company-blog', polarity: 'positive', topic: 'checkout' }],
        serviceFit: { level: 'STRONG', score: 82 },
        value: { basis: 'ESTIMATE', amount: 45000 },
      },
    })).json() as { dossier: { id: string } }
    const dossierId = created.dossier.id

    // 2. Discovery dossier is inspectable with its evidence and workflows.
    await page.goto('/opportunities')
    await expect(page.getByText('Acme Checkout').first()).toBeVisible({ timeout: 20_000 })
    await page.goto(`/opportunities/${dossierId}`)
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
    expect(brief.qualifiedOpportunities.top.some((row) => row.href === `/opportunities/${dossierId}`)).toBe(true)
    expect(brief.decisionsNeeded.some((row) => row.href === `/opportunities/${dossierId}`)).toBe(true)
    await page.goto('/admin/intelligence')
    await expect(page.getByText(/Executive|Brief/i).first()).toBeVisible({ timeout: 30_000 })

    // 4. Manager review queue sees the rep's submitted work; scoring persists.
    await page.goto('/team/training')
    await expect(page.getByText('Awaiting your score').first()).toBeVisible({ timeout: 30_000 })
    const queue = await (await page.request.get('/api/team/training/review-queue')).json() as {
      items: Array<{ repId: string; exerciseId: string }>
    }
    expect(queue.items.some((item) => item.repId === MADIHA_REP_ID && item.exerciseId === 'd2-e1')).toBe(true)
    const review = await page.request.post('/api/training/review', {
      data: { repId: MADIHA_REP_ID, exerciseId: 'd2-e1', status: 'passed', score: 92, feedback: 'Evidence mapping is specific.' },
    })
    expect(review.ok(), 'manager review').toBeTruthy()
    const team = await (await page.request.get('/api/team/training')).json() as {
      team: Array<{ repId: string; readiness: { passed: number } }>
    }
    expect(team.team.find((row) => row.repId === MADIHA_REP_ID)?.readiness.passed).toBeGreaterThanOrEqual(1)

    // 5. Recommendation feedback is recorded and counted in the digest.
    const feedback = await page.request.post('/api/brain/feedback', {
      data: {
        recommendationKey: `dossier:${dossierId}`,
        subjectType: 'opportunity',
        subjectId: dossierId,
        state: 'accepted',
        note: 'Accepted the recommended research step.',
      },
    })
    expect(feedback.ok(), 'brain feedback').toBeTruthy()
    const digest = await page.request.get('/api/brain/digest')
    expect(digest.ok(), 'brain digest').toBeTruthy()
    expect(JSON.stringify(await digest.json())).toMatch(/accepted/)

    // 6. Qualified opportunity converts once into an assigned lead.
    const conversion = await page.request.post(`/api/opportunities/${dossierId}/convert`, {
      data: { assigneeRepId: AHMAD_REP_ID },
    })
    expect(conversion.ok(), 'dossier conversion').toBeTruthy()
    const converted = (await conversion.json()) as { lead: { id: string } | null; converted: boolean; alreadyConverted?: boolean }
    expect(converted.alreadyConverted || converted.converted).toBe(true)
    expect(converted.lead?.id).toBeTruthy()
    const dossierAfter = await (await page.request.get(`/api/opportunities/${dossierId}`)).json() as {
      dossier: { status: string; converted_lead_id: string | null }
    }
    expect(dossierAfter.dossier.status).toBe('CONVERTED')
    expect(dossierAfter.dossier.converted_lead_id).toBe(converted.lead?.id)
  })
})
