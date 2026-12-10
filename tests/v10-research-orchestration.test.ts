/**
 * V10-F dossier research orchestration.
 *
 * Pure state machine over a fake store: dedupe, deterministic extraction,
 * budget gating, idempotent retry and progress projection. No AI, no live DB.
 */
import { describe, expect, it, vi } from 'vitest'
import { RESEARCH_STAGES } from '@/lib/content/research/run'
import {
  type OrchestratorRun,
  cancelDossierResearch,
  getResearchProgress,
  projectResearchProgress,
  retryResearchRun,
  startDossierResearch,
  type DossierResearchContext,
  type DossierResearchStore,
} from '@/lib/research/orchestrator'
import { aiBudgetCaps, aiBudgetExceeded, researchCallCents } from '@/lib/ai/research-budget'
import { researchQueryHash } from '@/lib/brain/service'

const ORG = 'org-v10f'

const ACTOR = { orgId: ORG, repId: 'rep-1', isManager: true }

const DOSSIER: DossierResearchContext = {
  id: 'dossier-1',
  companyName: 'Acme',
  domain: 'acme.com',
  evidence: [
    { text: 'Acme announced a pipeline modernization program.', source: 'https://acme.com/news/pipeline' },
    { text: 'Acme is hiring platform engineers for data infrastructure.', source: 'https://acme.com/careers' },
  ],
}

function succeededRun(query: string, overrides: Partial<OrchestratorRun> = {}): OrchestratorRun {
  const iso = new Date().toISOString()
  return {
    id: 'run-cached',
    organizationId: ORG,
    personaId: null,
    profession: 'dossier-research',
    query,
    status: 'succeeded',
    stages: RESEARCH_STAGES.map((stage) => ({ stage, status: 'done', progress: 1 })),
    sources: [],
    findings: [{ id: 'finding-1', title: 'Cached finding', summary: 'From the earlier run.', sourceUrls: ['https://acme.com/news/pipeline'], score: 0.8, evidenceQuality: 'medium', professionTags: [] }],
    error: null,
    cancelRequested: false,
    createdAt: iso,
    updatedAt: iso,
    completedAt: iso,
    subjectType: 'opportunity',
    subjectId: DOSSIER.id,
    budgetCents: null,
    aiCalls: 0,
    ...overrides,
  }
}

interface FakeStoreOptions {
  cached?: OrchestratorRun | null
  reservation?: { ok: boolean; reason?: string }
}

function createStore(initial: OrchestratorRun[] = [], options: FakeStoreOptions = {}) {
  const runs = [...initial]
  const appended: OrchestratorRun[] = []
  const reserved: number[] = []
  const store: DossierResearchStore = {
    append: async (_organizationId, run) => {
      appended.push(run)
      const index = runs.findIndex((entry) => entry.id === run.id)
      if (index >= 0) runs[index] = run
      else runs.unshift(run)
    },
    list: async () => [...runs],
    listBySubject: async (_organizationId, subjectType, subjectId) =>
      runs.filter((run) => run.subjectType === subjectType && run.subjectId === subjectId),
    get: async (_organizationId, runId) => runs.find((run) => run.id === runId) ?? null,
    findCached: async () => options.cached ?? null,
    reserveAiBudget: async (_organizationId, cents) => {
      reserved.push(cents)
      return options.reservation ?? { ok: true, calls: 1, cents }
    },
    releaseAiBudget: async () => ({ ok: true }),
  }
  return { store, runs, appended, reserved }
}

describe('startDossierResearch', () => {
  it('dedupes an identical recent query: returns the cached run and never calls a model', async () => {
    const query = '  Acme   pipeline modernization '
    const cached = succeededRun(query.trim())
    const { store, runs, appended } = createStore([cached], { cached })
    const infer = vi.fn(async () => 'should not run')

    const result = await startDossierResearch(store, ACTOR, {
      dossierId: DOSSIER.id,
      query,
      dossier: DOSSIER,
      infer,
    })

    expect(result.fromCache).toBe(true)
    expect(result.run.id).toBe(cached.id)
    expect(infer).not.toHaveBeenCalled()
    expect(runs).toHaveLength(1)
    expect(appended).toHaveLength(0)
  })

  it('does not reuse an identical run that fell outside the freshness window', async () => {
    const stale = succeededRun('Acme pipeline modernization', {
      createdAt: new Date(Date.now() - 48 * 3_600_000).toISOString(),
    })
    const { store, runs } = createStore([stale], { cached: stale })
    const infer = vi.fn(async () => 'brief')

    const result = await startDossierResearch(store, ACTOR, {
      dossierId: DOSSIER.id,
      query: 'acme pipeline modernization',
      dossier: DOSSIER,
      infer,
    })

    expect(result.fromCache).toBe(false)
    expect(result.run.id).not.toBe(stale.id)
    expect(runs).toHaveLength(2)
  })

  it('extracts deterministically first, then makes exactly one budgeted model call', async () => {
    const { store, runs, reserved } = createStore()
    const seenFindings: number[] = []
    const infer = vi.fn(async ({ findings }: { findings: unknown[] }) => {
      seenFindings.push(findings.length)
      return 'Acme is investing in pipeline infrastructure.'
    })

    const result = await startDossierResearch(store, ACTOR, {
      dossierId: DOSSIER.id,
      query: 'Acme pipeline modernization',
      dossier: DOSSIER,
      infer,
    })

    expect(result.fromCache).toBe(false)
    expect(result.run.status).toBe('succeeded')
    expect(result.run.sources).toHaveLength(2)
    expect(result.run.findings.length).toBeGreaterThanOrEqual(3)
    expect(result.run.aiCalls).toBe(1)
    expect(reserved).toEqual([researchCallCents()])
    expect(infer).toHaveBeenCalledTimes(1)
    // The model never runs before deterministic findings exist.
    expect(seenFindings[0]).toBeGreaterThan(0)
    expect(result.run.findings[0].summary).toContain('pipeline infrastructure')
    expect(runs).toHaveLength(1)
  })

  it('blocks the model call and fails honestly when the budget is exhausted', async () => {
    const { store, runs } = createStore([], {
      reservation: { ok: false, reason: 'daily cost cap exceeded' },
    })
    const infer = vi.fn(async () => 'must not run')

    const result = await startDossierResearch(store, ACTOR, {
      dossierId: DOSSIER.id,
      query: 'Acme pipeline modernization',
      dossier: DOSSIER,
      infer,
    })

    expect(result.run.status).toBe('failed')
    expect(result.run.error).toContain('daily cost cap exceeded')
    expect(result.run.aiCalls).toBe(0)
    expect(infer).not.toHaveBeenCalled()
    // Extraction is durable even though synthesis was refused.
    expect(result.run.sources).toHaveLength(2)
    expect(runs).toHaveLength(1)
  })

  it('fails without fabricating sources when the dossier has no verifiable public evidence', async () => {
    const { store } = createStore()
    const infer = vi.fn(async () => 'must not run')

    const result = await startDossierResearch(store, ACTOR, {
      dossierId: 'dossier-2',
      query: 'Unknown company',
      dossier: { id: 'dossier-2', companyName: 'Unknown', evidence: [{ text: 'Private note', source: 'manual' }] },
      infer,
    })

    expect(result.run.status).toBe('failed')
    expect(result.run.error).toContain('No verifiable public sources')
    expect(infer).not.toHaveBeenCalled()
  })
})

describe('retryResearchRun', () => {
  it('retries only from a failed/cancelled run, reuses the id, and is idempotent', async () => {
    const failed = succeededRun('Acme pipeline modernization', {
      id: 'run-failed',
      status: 'failed',
      error: 'provider exploded',
      completedAt: new Date().toISOString(),
      stages: RESEARCH_STAGES.map((stage) => ({ stage, status: 'failed', progress: 0 })),
      findings: [],
      sources: [],
      aiCalls: 0,
    })
    const { store, runs } = createStore([failed])
    const infer = vi.fn(async () => 'brief')

    const first = await retryResearchRun(store, ACTOR, failed.id, { dossier: DOSSIER, infer })
    expect(first.retried).toBe(true)
    expect(first.run.id).toBe(failed.id)
    expect(first.run.status).toBe('succeeded')
    expect(runs).toHaveLength(1)

    const second = await retryResearchRun(store, ACTOR, failed.id, { dossier: DOSSIER, infer })
    expect(second.retried).toBe(false)
    expect(second.run.id).toBe(failed.id)
    expect(infer).toHaveBeenCalledTimes(1)
    expect(runs).toHaveLength(1)
  })

  it('leaves a running or succeeded run untouched', async () => {
    const running = succeededRun('Acme pipeline modernization', { id: 'run-running', status: 'running', completedAt: null })
    const { store } = createStore([running])

    const result = await retryResearchRun(store, ACTOR, running.id, { dossier: DOSSIER })
    expect(result.retried).toBe(false)
    expect(result.run.status).toBe('running')
  })
})

describe('progress projection', () => {
  it('exposes stages, findings and overall progress for a subject', async () => {
    const { store } = createStore()
    const started = await startDossierResearch(store, ACTOR, {
      dossierId: DOSSIER.id,
      query: 'Acme pipeline modernization',
      dossier: DOSSIER,
      infer: async () => 'brief',
    })
    expect(started.run.status).toBe('succeeded')

    const payload = await getResearchProgress(store, ACTOR, {
      subjectType: 'opportunity',
      subjectId: DOSSIER.id,
    })

    expect(payload.runs).toHaveLength(1)
    expect(payload.progress?.runId).toBe(started.run.id)
    expect(payload.progress?.status).toBe('succeeded')
    expect(payload.progress?.stages.map((stage) => stage.stage)).toEqual(RESEARCH_STAGES)
    expect(payload.progress?.stages.every((stage) => stage.status === 'done')).toBe(true)
    expect(payload.progress?.findings.length).toBeGreaterThan(0)
    expect(payload.progress?.overallProgress).toBe(1)
    expect(payload.progress?.query).toBe('Acme pipeline modernization')
  })

  it('reports a partial run while work is still in flight', () => {
    const run = succeededRun('query', {
      status: 'running',
      completedAt: null,
      stages: [
        { stage: 'PLAN', status: 'done', progress: 1 },
        { stage: 'SEARCH', status: 'running', progress: 0.4 },
        ...RESEARCH_STAGES.slice(2).map((stage) => ({ stage, status: 'pending', progress: 0 })),
      ],
    })
    const projected = projectResearchProgress(run)
    expect(projected.overallProgress).toBeCloseTo(1.4 / 6)
    expect(projected.stages[1].status).toBe('running')
  })
})

describe('cancel + retry recovery', () => {
  it('marks cancellation durably without rewriting a terminal run', async () => {
    const failed = succeededRun('query', { id: 'run-cancel', status: 'failed', completedAt: new Date().toISOString() })
    const { store } = createStore([failed])

    const cancelled = await cancelDossierResearch(store, ACTOR, failed.id)
    expect(cancelled.cancelRequested).toBe(true)
    expect(cancelled.status).toBe('failed')
  })
})

describe('AI budget guard', () => {
  it('derives conservative env-overridable caps', () => {
    const defaults = aiBudgetCaps({})
    expect(defaults.dailyCalls).toBeGreaterThan(0)
    expect(defaults.monthlyCalls).toBeGreaterThan(defaults.dailyCalls)
    expect(defaults.dailyCents).toBeGreaterThan(0)
    expect(aiBudgetCaps({ RELAY_AI_DAILY_CALLS: '3', RELAY_RESEARCH_CALL_CENTS: '9' }).dailyCalls).toBe(3)
    expect(researchCallCents({ RELAY_RESEARCH_CALL_CENTS: '9' })).toBe(9)
  })

  it('blocks at or above the cap instead of silently exceeding it', () => {
    const caps = { dailyCalls: 25, dailyCents: 250 }
    expect(aiBudgetExceeded({ calls: 24, cents: 0 }, caps).exceeded).toBe(false)
    expect(aiBudgetExceeded({ calls: 25, cents: 0 }, caps)).toEqual({ exceeded: true, reason: 'daily call cap exceeded' })
    expect(aiBudgetExceeded({ calls: 1, cents: 250 }, caps)).toEqual({ exceeded: true, reason: 'daily cost cap exceeded' })
  })
})

describe('cache identity', () => {
  it('normalizes case and whitespace so an identical query cannot fork a second run', () => {
    expect(researchQueryHash('  Acme   Pipeline ')).toBe(researchQueryHash('acme pipeline'))
  })
})
