import { describe, it, expect } from 'vitest'
import {
  RESEARCH_STAGES,
  cancelResearchRun,
  fetchWithTimeout,
  isResearchRunCancelled,
  parseFeed,
  startResearchRun,
  withRetry,
  type RawResearchItem,
  type ResearchFetcher,
  type ResearchRun,
  type ResearchStore,
} from '@/lib/content/research/run'

class MemoryStore implements ResearchStore {
  runs: ResearchRun[] = []
  async append(_org: string, run: ResearchRun): Promise<void> {
    this.runs.push(JSON.parse(JSON.stringify(run)) as ResearchRun)
  }
  async list(_org: string): Promise<ResearchRun[]> {
    const byId = new Map<string, ResearchRun>()
    for (const run of this.runs) byId.set(run.id, run)
    return [...byId.values()]
  }
}

const base = { personaId: 'persona-1', organizationId: 'org-1', profession: 'software-engineer', query: 'postgres' }
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const fetcher = (items: RawResearchItem[]): ResearchFetcher & { calls: number } => ({
  calls: 0,
  async search() { this.calls++; return items },
})

describe('research run pipeline', () => {
  it('progresses through every stage and succeeds', async () => {
    const store = new MemoryStore()
    const result = await startResearchRun({
      ...base,
      store,
      fetchSource: fetcher([
        { url: 'https://a.com/x', title: 'Postgres scaling', excerpt: 'postgres at scale' },
        { url: 'https://b.com/y', title: 'Why postgres wins', excerpt: 'postgres' },
      ]),
      now: () => 1_000_000,
    })
    expect(result.run.status).toBe('succeeded')
    expect(result.run.stages.map(stage => stage.stage)).toEqual(RESEARCH_STAGES)
    for (const stage of result.run.stages) {
      expect(stage.status, stage.stage).toBe('done')
      expect(stage.progress, stage.stage).toBe(1)
    }
    expect(result.run.sources).toHaveLength(2)
    expect(result.run.findings.length).toBeGreaterThan(0)
    expect(store.runs.length).toBeGreaterThan(1)
  })

  it('retries with bounded backoff and times out a hung fetch', async () => {
    let attempts = 0
    const started = Date.now()
    await expect(
      withRetry(async () => {
        attempts++
        if (attempts < 3) throw new Error('down')
        return 'ok'
      }, { attempts: 3, baseDelayMs: 20 }, () => false, sleep),
    ).resolves.toBe('ok')
    expect(attempts).toBe(3)
    expect(Date.now() - started).toBeGreaterThanOrEqual(60)

    let failedAttempts = 0
    await expect(
      withRetry(async () => { failedAttempts++; throw new Error('down') }, { attempts: 2, baseDelayMs: 1 }, () => false, sleep),
    ).rejects.toThrow('down')
    expect(failedAttempts).toBe(2)
    await expect(fetchWithTimeout('https://example.com', 25, () => new Promise<Response>(() => {}))).rejects.toThrow()
  })

  it('stops at the cancel flag without fabricating results', async () => {
    const controller = new AbortController()
    const result = await startResearchRun({
      ...base,
      store: new MemoryStore(),
      fetchSource: { async search() { controller.abort(); return [] } },
      signal: controller.signal,
      now: () => 1_000_000,
    })
    expect(result.run.status).toBe('cancelled')
    expect(result.run.sources).toEqual([])
    expect(result.run.findings).toEqual([])

    cancelResearchRun('run-to-cancel')
    expect(isResearchRunCancelled('run-to-cancel')).toBe(true)
    expect(isResearchRunCancelled('run-not-cancelled')).toBe(false)
  })

  it('dedupes by normalized URL', async () => {
    const result = await startResearchRun({
      ...base,
      store: new MemoryStore(),
      fetchSource: fetcher([
        { url: 'https://a.com/x?utm_source=feed', title: 'One' },
        { url: 'https://a.com/x', title: 'Duplicate' },
        { url: 'https://a.com/y#fragment', title: 'Two' },
      ]),
      now: () => 1_000_000,
    })
    expect(result.run.sources.map(source => source.url)).toEqual(['https://a.com/x', 'https://a.com/y'])
  })

  it('returns a cached run inside the freshness window and misses outside it', async () => {
    const store = new MemoryStore()
    const source = fetcher([{ url: 'https://a.com/x', title: 'Postgres' }])
    const first = await startResearchRun({ ...base, store, fetchSource: source, now: () => 1_000_000 })
    const cached = await startResearchRun({
      ...base, store, fetchSource: source, now: () => 1_000_000 + 3_600_000, freshnessWindowHours: 24,
    })
    expect(cached.fromCache).toBe(true)
    expect(cached.runId).toBe(first.runId)
    expect(source.calls).toBe(6)

    const stale = await startResearchRun({
      ...base, store, fetchSource: source, now: () => 1_000_000 + 40 * 3_600_000, freshnessWindowHours: 24,
    })
    expect(stale.fromCache).toBe(false)
    expect(source.calls).toBe(12)
  })

  it('fails honestly with zero sources or an unknown profession', async () => {
    const empty = await startResearchRun({ ...base, store: new MemoryStore(), fetchSource: fetcher([]), now: () => 1_000_000 })
    expect(empty.run.status).toBe('failed')
    expect(empty.run.error).toMatch(/No sources reachable/)
    expect(empty.run.sources).toEqual([])
    expect(empty.run.findings).toEqual([])
    expect(empty.run.stages.find(stage => stage.stage === 'SEARCH')?.status).toBe('failed')

    const unknown = await startResearchRun({
      ...base, profession: 'astronaut', store: new MemoryStore(),
      fetchSource: fetcher([{ url: 'https://a.com/x', title: 'Postgres' }]), now: () => 1_000_000,
    })
    expect(unknown.run.status).toBe('failed')
    expect(unknown.run.error).toMatch(/Unknown profession/)
  })

  it('parses RSS and Atom items', () => {
    const items = parseFeed(
      '<rss><channel><item><title>A</title><link>https://a.com/a</link>'
      + '<pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate><description>Hello</description>'
      + '</item></channel></rss>'
      + '<feed><entry><title>B</title><link href="https://a.com/b"/>'
      + '<published>2024-02-01T00:00:00Z</published></entry></feed>',
    )
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ title: 'A', url: 'https://a.com/a' })
    expect(items[1]).toMatchObject({ title: 'B', url: 'https://a.com/b' })
  })
})
