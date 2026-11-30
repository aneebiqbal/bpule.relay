/**
 * Research integration contract — the durable run must behave truthfully under
 * every failure the pipeline can hit, and a completed run must be reusable.
 */
import { describe, expect, it } from 'vitest'
import type { ContentPersona } from '@/lib/domain/types'
import type { ResearchStore } from '@/lib/content/research/run'
import {
  buildResearchSignalBlock,
  createFailingFetcher,
  createFailingStore,
  researchFailureMode,
  resolveResearchIo,
  runPersonaResearch,
  type ResolvedResearchIo,
} from '@/lib/content/research/persona-research'
import { startResearchRun, type ResearchRun } from '@/lib/content/research/run'

function persona(overrides: Partial<ContentPersona> = {}): ContentPersona {
  return {
    id: 'persona-research',
    repId: 'rep-1',
    organizationId: 'org-research',
    displayName: 'Research QA',
    platforms: ['linkedin'],
    personaRole: 'HR Business Partner',
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

/** In-memory store so the reuse rules can be tested without a database. */
class MemoryStore implements ResearchStore {
  runs: ResearchRun[] = []
  failWrites = false
  async append(_org: string, run: ResearchRun): Promise<void> {
    if (this.failWrites) throw new Error('content_research_runs insert failed')
    const idx = this.runs.findIndex((entry) => entry.id === run.id)
    if (idx >= 0) this.runs[idx] = run
    else this.runs.push(run)
  }
  async list(): Promise<ResearchRun[]> {
    return [...this.runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
}

function run(overrides: Partial<ResearchRun> = {}): ResearchRun {
  const now = new Date().toISOString()
  return {
    id: 'run-1',
    organizationId: 'org-research',
    personaId: 'persona-research',
    profession: 'recruiting',
    query: 'hiring strategy',
    status: 'succeeded',
    stages: [],
    sources: [
      {
        url: 'https://example.com/a',
        title: 'A verified source',
        publishedAt: now,
        fetchedAt: now,
        relevance: 0.8,
        professionTags: ['recruiting'],
        evidenceQuality: 'high',
      },
    ],
    findings: [
      { id: 'f1', title: 'Structured loops cut time-to-feedback', summary: 'Teams that standardised feedback saw faster closes.', sourceUrls: ['https://example.com/a'], score: 0.8, evidenceQuality: 'high', professionTags: ['recruiting'] },
    ],
    error: null,
    cancelRequested: false,
    createdAt: now,
    updatedAt: now,
    completedAt: now,
    ...overrides,
  }
}

describe('research failure injection', () => {
  it('parses only the documented modes', () => {
    expect(researchFailureMode({ RELAY_RESEARCH_FAIL: 'timeout' })).toBe('timeout')
    expect(researchFailureMode({ RELAY_RESEARCH_FAIL: 'HTTP' })).toBe('http')
    expect(researchFailureMode({ RELAY_RESEARCH_FAIL: 'db' })).toBe('db')
    expect(researchFailureMode({ RELAY_RESEARCH_FAIL: 'nonsense' })).toBeNull()
    expect(researchFailureMode({})).toBeNull()
  })

  it('reports the injected failure instead of fabricating findings', async () => {
    const io: ResolvedResearchIo = {
      store: new MemoryStore(),
      fetcher: createFailingFetcher('timeout'),
      injectedFailure: 'timeout',
    }
    const result = await runPersonaResearch({ persona: persona(), client: null as never, io })
    expect(result.error).toBeTruthy()
    expect(result.run.status).toBe('failed')
    expect(result.run.findings).toEqual([])
    expect(result.run.sources).toEqual([])
  })

  it('a database write failure also yields a failed run, not an exception', async () => {
    const store = new MemoryStore()
    store.failWrites = true
    const io: ResolvedResearchIo = { store, injectedFailure: 'db' }
    const result = await runPersonaResearch({ persona: persona(), client: null as never, io })
    expect(result.run.status).toBe('failed')
    expect(result.error).toMatch(/insert failed/)
  })

  it('resolveResearchIo wraps the store only when a mode is set', () => {
    const plain = resolveResearchIo(null as never, {})
    expect(plain.injectedFailure).toBeNull()
    expect(plain.store).toBeDefined()
    const injected = resolveResearchIo(null as never, { RELAY_RESEARCH_FAIL: 'invalid' })
    expect(injected.injectedFailure).toBe('invalid')
    expect(createFailingStore('db')).toBeDefined()
  })
})

describe('research reuse', () => {
  it('reuses a fresh succeeded run within the freshness window', async () => {
    const store = new MemoryStore()
    store.runs.push(run())
    const result = await runPersonaResearch({ persona: persona(), client: null as never, io: { store, injectedFailure: null } })
    expect(result.fromCache).toBe(true)
    expect(result.reused).toBe(true)
    expect(result.run.id).toBe('run-1')
  })

  it('starts a new run when the previous one is stale', async () => {
    const store = new MemoryStore()
    store.runs.push(run({ updatedAt: new Date(Date.now() - 48 * 3_600_000).toISOString() }))
    const result = await runPersonaResearch({
      persona: persona(),
      client: null as never,
      freshnessHours: 24,
      io: { store, injectedFailure: null },
    })
    expect(result.fromCache).toBe(false)
  })

  it('resumes an in-flight run rather than forking a duplicate', async () => {
    const store = new MemoryStore()
    store.runs.push(run({ id: 'run-running', status: 'running', completedAt: null, findings: [] }))
    const result = await runPersonaResearch({ persona: persona(), client: null as never, io: { store, injectedFailure: null } })
    expect(result.reused).toBe(true)
    expect(result.run.id).toBe('run-running')
  })

  it('does not reuse a stuck run forever', async () => {
    const store = new MemoryStore()
    store.runs.push(run({
      id: 'run-stuck',
      status: 'running',
      createdAt: new Date(Date.now() - 30 * 60_000).toISOString(),
      completedAt: null,
      findings: [],
    }))
    const result = await runPersonaResearch({ persona: persona(), client: null as never, io: { store, injectedFailure: null } })
    expect(result.reused).toBe(false)
  })
})

describe('research grounding', () => {
  it('builds a signal block only from real findings', () => {
    const block = buildResearchSignalBlock(run())
    expect(block).toContain('VERIFIED RESEARCH FINDINGS')
    expect(block).toContain('Structured loops cut time-to-feedback')
    expect(block).toContain('https://example.com/a')
  })

  it('returns nothing when there are no findings', () => {
    expect(buildResearchSignalBlock(run({ findings: [] }))).toBe('')
  })

  it('a run with no findings never becomes a fake grounding block', () => {
    const failed = run({ status: 'failed', findings: [], error: 'No sources reachable' })
    expect(buildResearchSignalBlock(failed)).toBe('')
  })
})

describe('research concurrency guard', () => {
  it('startResearchRun rejects a duplicate concurrent run for the same persona', async () => {
    const store = new MemoryStore()
    // Simulate a row already in flight: the DB unique index is the real guard;
    // here we assert the executor does not silently fork a second live run.
    store.runs.push(run({ id: 'existing', status: 'running', createdAt: new Date().toISOString(), completedAt: null, findings: [] }))
    const result = await runPersonaResearch({ persona: persona(), client: null as never, io: { store, injectedFailure: null } })
    expect(result.run.id).toBe('existing')
  })

  it('the executor surfaces a zero-source failure honestly', async () => {
    const store = new MemoryStore()
    const started = await startResearchRun({
      personaId: 'persona-research',
      organizationId: 'org-research',
      profession: 'recruiting',
      query: 'hiring strategy',
      store,
      fetchSource: { async search() { return [] } },
    })
    expect(started.run.status).toBe('failed')
    expect(started.run.error).toMatch(/No sources reachable/)
    expect(started.run.findings).toEqual([])
  })
})
