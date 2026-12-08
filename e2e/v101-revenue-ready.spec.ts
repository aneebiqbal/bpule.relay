/**
 * V10.1 Revenue-readiness — authenticated acceptance journeys.
 *
 * Populated local Postgres + seeded Better Auth users. Real permitted keyless
 * discovery; no production writes, no external messaging or applications.
 */
import { test, expect } from '@playwright/test'
import { loginAsAdmin, loginAsRep } from './helpers'

const ORG = '11111111-1111-1111-1111-111111111111'
const MADIHA_REP_ID = 'aaaaaaaa-0000-0000-0000-000000000003'

test.describe('V10.1 admin revenue readiness', () => {
  test.setTimeout(300_000)
  test('daily cycle → discovery → shortlist → assign → research → review/coaching → won/revenue → handoff → brief', async ({ page }) => {
    await loginAsAdmin(page)

    // 1. The scheduled operating cycle runs the eight steps automatically.
    const cycle = await page.request.post('/api/cron/operational-scheduler', {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET ?? ''}`, 'content-type': 'application/json' },
      data: { organizationId: ORG },
      timeout: 240_000,
    })
    expect(cycle.ok(), 'daily cycle').toBeTruthy()
    const cycleBody = await cycle.json() as { cycles?: Array<{ state: string; steps: number; complete: boolean }> }
    expect(cycleBody.cycles?.length, 'cycle result recorded').toBeGreaterThan(0)
    // Eight ordered steps ran; a budget-blocked step is checkpointed, not fatal.
    expect(cycleBody.cycles?.[0]).toMatchObject({ state: 'done', steps: 8 })

    // 2. Ranked shortlist of genuinely relevant opportunities.
    const shortlist = await (await page.request.get('/api/opportunities/shortlist?limit=5')).json() as {
      items: Array<{ dossier: { id: string } }>
      source_health: unknown[]
    }
    expect(shortlist.items).toBeDefined()
    expect(Array.isArray(shortlist.source_health)).toBe(true)

    // 3. Qualified opportunity → assigned lead (canonical lifecycle).
    const list = await (await page.request.get('/api/opportunities?limit=10')).json() as {
      dossiers: Array<{ id: string }>
    }
    expect(list.dossiers.length).toBeGreaterThan(0)
    const dossierId = list.dossiers[0].id
    const assign = await page.request.post('/api/execution/assign', {
      data: { dossierId, assigneeRepId: MADIHA_REP_ID },
    })
    expect(assign.ok(), 'assign dossier').toBeTruthy()
    const assigned = await assign.json() as { leadId: string }
    expect(assigned.leadId).toBeTruthy()

    // 4. Research produces a durable run with progress and a safe retry.
    const research = await page.request.post('/api/research', {
      data: { subjectType: 'opportunity', subjectId: dossierId, query: 'checkout payments peak season' },
    })
    expect(research.ok(), 'research start').toBeTruthy()
    const started = await research.json() as { run: { runId: string } }
    const progress = await (await page.request.get(`/api/research?subjectType=opportunity&subjectId=${dossierId}`)).json() as {
      runs: unknown[]
    }
    expect(progress.runs.length).toBeGreaterThan(0)
    const retry = await page.request.post(`/api/research/${started.run.runId}/retry`)
    expect(retry.ok(), 'research retry').toBeTruthy()

    // 5. Manager review → coaching appears for the trainee.
    const review = await page.request.post('/api/training/review', {
      data: { repId: MADIHA_REP_ID, exerciseId: 'd1-e1', status: 'needs_coaching', score: 40, feedback: 'Needs sharper evidence mapping.' },
    })
    expect(review.ok(), 'manager review').toBeTruthy()
    const repTasks = await (await page.request.get(`/api/tasks?assignee=${MADIHA_REP_ID}`)).json() as {
      tasks: Array<{ kind: string }>
    }
    expect(repTasks.tasks.length).toBeGreaterThan(0)

    // 6. Won opportunity records commercial value (contract ≠ collected) + handoff.
    const outcome = await page.request.post(`/api/leads/${assigned.leadId}/outcome`, {
      data: { outcome: 'won' },
      timeout: 30_000,
    })
    expect(outcome.ok(), 'won outcome').toBeTruthy()
    const recorded = await (await page.request.post('/api/revenue', {
      data: { leadId: assigned.leadId, contractValue: 5000, currency: 'USD', role: 'Delivery', source: 'linkedin' },
    })).json() as { outcome: { id: string } }
    expect(recorded.outcome.id).toBeTruthy()
    const summary = await (await page.request.get('/api/revenue?days=30')).json() as {
      summary: { contractValue: number; collectedValue: number }
    }
    expect(summary.summary.contractValue).toBeGreaterThanOrEqual(5000)
    expect(summary.summary.collectedValue).toBe(0)
    const collected = await page.request.patch(`/api/revenue/${recorded.outcome.id}`, {
      data: { action: 'collected', amount: 2000, currency: 'USD' },
    })
    expect(collected.ok(), 'record collected').toBeTruthy()
    const handoff = await page.request.post('/api/execution/handoff', { data: { leadId: assigned.leadId } })
    expect(handoff.ok(), 'won handoff').toBeTruthy()

    // 7. Executive intelligence reflects the recorded commercial outcome.
    const brief = await (await page.request.get('/api/executive/brief?days=30')).json() as {
      revenue: { actualRevenue: number | string }
      commercial: { contractValue: number; collectedValue: number; basis: string }
    }
    expect(brief.commercial.basis).toBe('RECORDED')
    expect(brief.commercial.contractValue).toBeGreaterThanOrEqual(5000)
    expect(brief.commercial.collectedValue).toBeGreaterThanOrEqual(2000)
    expect(typeof brief.revenue.actualRevenue === 'number' || brief.revenue.actualRevenue === 'NOT_TRACKED').toBe(true)

    // 8. Canonical accounts projection is populated and tenant-scoped.
    const accounts = await (await page.request.get('/api/accounts?limit=5')).json() as { accounts?: unknown[] }
    expect(accounts.accounts?.length ?? 0).toBeGreaterThan(0)
  })
})

test.describe('V10.1 rep boundaries', () => {
  test.setTimeout(180_000)
  test('rep sees Today work; manager/owner surfaces are rejected', async ({ page }) => {
    await loginAsRep(page)
    const tasks = await (await page.request.get('/api/tasks')).json() as { tasks: unknown[] }
    expect(tasks.tasks.length).toBeGreaterThan(0)
    for (const path of ['/api/revenue', '/api/opportunities/shortlist', '/api/team/training/workload', '/api/team/training/review-queue']) {
      const res = await page.request.get(path)
      expect(res.status(), path).toBe(403)
    }
    await page.goto('/dashboard')
    await expect(page.getByText(/Today|Next action|priority/i).first()).toBeVisible({ timeout: 40_000 })
  })
})
