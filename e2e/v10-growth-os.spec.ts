/**
 * V10 Autonomous Growth OS — authenticated acceptance journeys.
 *
 * Runs against the seeded local environment (Better Auth users in
 * relay_local_mac). No production writes, no external messaging. Real permitted
 * keyless sources are fetched server-side; everything else is deterministic.
 */
import { test, expect } from '@playwright/test'
import { loginAsAdmin, loginAsRep } from './helpers'

const MADIHA_REP_ID = 'aaaaaaaa-0000-0000-0000-000000000003'

test.describe('V10 admin growth OS', () => {
  test.setTimeout(300_000)
  test('discovery → dossier → research → curriculum → brief → assign → won → handoff → studio', async ({ page }) => {
    await loginAsAdmin(page)

    // 1. A real permitted keyless source run produces dossiers (live network).
    const discover = await page.request.post('/api/opportunities/discover', {
      data: { sources: ['remoteok'], maxSources: 1, timeoutMs: 15_000, force: true },
    })
    expect(discover.ok(), 'discovery run').toBeTruthy()
    const discovery = await discover.json() as { mode: string; summaries: unknown[] }
    expect(discovery.summaries.length).toBeGreaterThan(0)

    // 2. Those dossiers are real, inspectable records.
    const list = await (await page.request.get('/api/opportunities?limit=5')).json() as {
      dossiers: Array<{ id: string; status: string }>
    }
    expect(list.dossiers.length).toBeGreaterThan(0)
    const dossierId = list.dossiers[0].id

    // 3. Dossier → durable research with visible incremental progress.
    const research = await page.request.post('/api/research', {
      data: { subjectType: 'opportunity', subjectId: dossierId, query: 'checkout payments peak season' },
    })
    expect(research.ok(), 'research start').toBeTruthy()
    const started = await research.json() as { run: { runId: string } }
    expect(started.run.runId).toBeTruthy()
    const progress = await (await page.request.get(`/api/research?subjectType=opportunity&subjectId=${dossierId}`)).json() as {
      runs: unknown[]
    }
    expect(progress.runs.length).toBeGreaterThan(0)

    // 4. Curriculum edit → new published version, trainee progress preserved.
    const before = await (await page.request.get('/api/team/training/curriculum')).json() as {
      published: { id: string; version: number } | null
    }
    expect(before.published).toBeTruthy()
    const draft = await (await page.request.post('/api/team/training/curriculum', {
      data: { title: 'BD onboarding v2' },
    })).json() as { curriculum: { id: string; version: number; status: string } }
    expect(draft.curriculum.status).toBe('draft')
    const patched = await page.request.patch(`/api/team/training/curriculum/${draft.curriculum.id}`, {
      data: { action: 'exercise', exerciseId: 'd1-e1', patch: { prompt: 'Revised positioning prompt' } },
    })
    expect(patched.ok(), 'curriculum exercise edit').toBeTruthy()
    const published = await (await page.request.post(`/api/team/training/curriculum/${draft.curriculum.id}/publish`)).json() as {
      curriculum: { version: number; status: string }
    }
    expect(published.curriculum.status).toBe('published')
    const after = await (await page.request.get('/api/team/training/curriculum')).json() as {
      published: { version: number }
    }
    expect(after.published.version).toBeGreaterThan(before.published!.version)
    const team = await (await page.request.get('/api/team/training')).json() as {
      team: Array<{ repId: string; readiness: { passed: number } }>
    }
    // Preservation: existing passed work still counts under the new version.
    expect(team.team.find((row) => row.repId === MADIHA_REP_ID)?.readiness.passed).toBeGreaterThanOrEqual(1)

    // 5. Executive brief generated + persisted; actual revenue stays unknown.
    const gen = await page.request.post('/api/executive/brief/generate?days=30')
    expect(gen.ok(), 'brief generate').toBeTruthy()
    const brief = await (await page.request.get('/api/executive/brief?days=30')).json() as {
      revenue: { actualRevenue: string }
    }
    expect(brief.revenue.actualRevenue).toBe('NOT_TRACKED')
    const history = await (await page.request.get('/api/executive/brief/history?days=30')).json() as { briefs: unknown[] }
    expect(history.briefs.length).toBeGreaterThan(0)

    // 6. Unified tenant-scoped search exposes every primary record group.
    const search = await (await page.request.get('/api/search/ops?q=acme')).json() as {
      groups: Record<string, unknown[]>
    }
    for (const key of ['knowledge', 'opportunities', 'jobs', 'accounts', 'projects']) {
      expect(search.groups[key], `search group ${key}`).toBeDefined()
    }

    // 7. Dossier → assigned lead + open task (canonical lifecycle).
    const assign = await page.request.post('/api/execution/assign', {
      data: { dossierId, assigneeRepId: MADIHA_REP_ID },
    })
    expect(assign.ok(), 'assign dossier').toBeTruthy()
    const assigned = await assign.json() as { leadId: string; taskId: string }
    expect(assigned.leadId).toBeTruthy()

    // 8. Won outcome → bounded learning, then project handoff.
    const outcome = await page.request.post(`/api/leads/${assigned.leadId}/outcome`, {
      data: { outcome: 'won' },
      timeout: 30_000,
    })
    expect(outcome.ok(), 'won outcome').toBeTruthy()
    const handoff = await page.request.post('/api/execution/handoff', { data: { leadId: assigned.leadId } })
    expect(handoff.ok(), 'won handoff').toBeTruthy()

    // 9. Market signal → Studio content brief.
    const studio = await page.request.post('/api/execution/studio-brief', {
      data: { query: 'checkout' },
    })
    expect(studio.ok(), 'studio brief').toBeTruthy()
  })
})

test.describe('V10 rep boundaries', () => {
  test.setTimeout(180_000)
  test('assigned rep sees Today work and cannot reach manager research', async ({ page }) => {
    await loginAsRep(page)

    const tasks = await (await page.request.get('/api/tasks')).json() as { tasks: unknown[] }
    expect(tasks.tasks.length).toBeGreaterThan(0)

    const forbiddenResearch = await page.request.post('/api/research', {
      data: { subjectType: 'opportunity', subjectId: 'x', query: 'y' },
    })
    expect(forbiddenResearch.status()).toBe(403)
    const forbiddenQueue = await page.request.get('/api/team/training/review-queue')
    expect(forbiddenQueue.status()).toBe(403)

    await page.goto('/dashboard')
    await expect(page.getByText(/Today|Next action|priority/i).first()).toBeVisible({ timeout: 40_000 })
  })
})
