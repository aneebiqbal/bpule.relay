import os from 'node:os'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { EvidenceQuality } from '@/lib/domain/types'
import { canonicalizeUrl } from '@/lib/trends/fingerprint'
import { getSourceAdapters } from '@/lib/trends/engine'
import type { TrendStore } from '@/lib/trends/types'
import type { SourceRecord } from './provenance'
import { getProfession, listProfessions, type ProfessionSource } from './professions'

export type ResearchStage = 'PLAN' | 'SEARCH' | 'RETRIEVE' | 'VERIFY' | 'CLUSTER' | 'RANK'
export const RESEARCH_STAGES: ResearchStage[] = ['PLAN', 'SEARCH', 'RETRIEVE', 'VERIFY', 'CLUSTER', 'RANK']
export type StageStatus = 'pending' | 'running' | 'done' | 'failed'
export type RunStatus = 'running' | 'succeeded' | 'failed' | 'cancelled'
export interface StageProgress { stage: ResearchStage; status: StageStatus; progress: number }
export interface ResearchFinding { id: string; title: string; summary: string; sourceUrls: string[]; score: number; evidenceQuality: EvidenceQuality; professionTags: string[] }
export interface ResearchRun {
  id: string; organizationId: string; personaId: string; profession: string; query: string
  status: RunStatus; stages: StageProgress[]; sources: SourceRecord[]; findings: ResearchFinding[]
  error: string | null; cancelRequested: boolean
  createdAt: string; updatedAt: string; completedAt: string | null
}
export interface RawResearchItem { url?: string; title: string; excerpt?: string; publishedAt?: string; tags?: string[]; evidenceQuality?: EvidenceQuality }
/** The only I/O boundary of a run; tests inject a fake, production uses the HTTP fetcher. */
export interface ResearchFetcher { search(plan: ProfessionSource, query: string): Promise<RawResearchItem[]> }
export interface RetryPolicy { attempts: number; baseDelayMs: number }
export const DEFAULT_RETRY_POLICY: RetryPolicy = { attempts: 3, baseDelayMs: 200 }
export const DEFAULT_FRESHNESS_HOURS = 24
export const DEFAULT_TIMEOUT_MS = 8000

/**
 * Append-only per-organization run log. Every state change appends one JSON
 * record (newline-delimited) and `list` folds the log down to the newest record
 * per run. The default writes `os.tmpdir()/relay-research/<org>.json`; a DB
 * adapter implements the same two methods without touching the executor.
 */
export interface ResearchStore {
  append(organizationId: string, run: ResearchRun): Promise<void>
  list(organizationId: string): Promise<ResearchRun[]>
}

export class JsonFileResearchStore implements ResearchStore {
  constructor(private dir: string = path.join(os.tmpdir(), 'relay-research')) {}

  private fileFor(org: string): string {
    return path.join(this.dir, `${org.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`)
  }

  async append(org: string, run: ResearchRun): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true })
    await fs.appendFile(this.fileFor(org), `${JSON.stringify(run)}\n`, 'utf8')
  }

  async list(org: string): Promise<ResearchRun[]> {
    let lines: string[]
    try {
      lines = (await fs.readFile(this.fileFor(org), 'utf8')).split('\n').filter(Boolean)
    } catch {
      return []
    }
    const byId = new Map<string, ResearchRun>()
    for (const line of lines) {
      try {
        const run = JSON.parse(line) as ResearchRun
        byId.set(run.id, run)
      } catch {
        // A torn final line from a killed process is skipped, not fatal.
      }
    }
    return [...byId.values()]
  }
}

export class ResearchCancelledError extends Error {
  constructor() { super('Research run cancelled'); this.name = 'ResearchCancelledError' }
}

const cancelledRuns = new Set<string>()
/** Request cancellation of a running research run; stages check this flag. */
export function cancelResearchRun(runId: string): void { cancelledRuns.add(runId) }
export function isResearchRunCancelled(runId: string): boolean { return cancelledRuns.has(runId) }

export async function withRetry<T>(
  fn: () => Promise<T>,
  policy: RetryPolicy,
  isCancelled: () => boolean,
  sleep: (ms: number) => Promise<void>,
): Promise<T> {
  let lastError: unknown = new Error('no attempt made')
  for (let attempt = 1; attempt <= policy.attempts; attempt++) {
    if (isCancelled()) throw new ResearchCancelledError()
    try {
      return await fn()
    } catch (error) {
      lastError = error
      if (attempt >= policy.attempts || isCancelled()) break
      await sleep(policy.baseDelayMs * 2 ** (attempt - 1))
    }
  }
  if (isCancelled()) throw new ResearchCancelledError()
  throw lastError
}

export async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      fetchImpl(url, { signal: controller.signal }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error(`Fetch timed out after ${timeoutMs}ms`))
        }, timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

const stripHtml = (value: string): string => value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function tag(block: string, name: string): string | null {
  const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'))
  return match ? decodeEntities(match[1].trim()) : null
}

/** Parse RSS `<item>` and Atom `<entry>` blocks without an XML dependency. */
export function parseFeed(xml: string): RawResearchItem[] {
  const blocks = xml.match(/<(?:item|entry)\b[\s\S]*?<\/(?:item|entry)>/gi) ?? []
  const items: RawResearchItem[] = []
  for (const block of blocks) {
    const title = stripHtml(tag(block, 'title') ?? '')
    const linkTag = block.match(/<link\b[^>]*>/i)?.[0] ?? ''
    const url = linkTag.match(/href=["']([^"']+)["']/i)?.[1] ?? (tag(block, 'link') ?? '').trim()
    const publishedRaw = tag(block, 'pubDate') ?? tag(block, 'published') ?? tag(block, 'updated')
    const publishedMs = publishedRaw ? Date.parse(publishedRaw) : Number.NaN
    const excerpt = stripHtml(tag(block, 'description') ?? tag(block, 'summary') ?? tag(block, 'content') ?? '')
    if (!title || !url) continue
    items.push({
      url,
      title,
      excerpt: excerpt || undefined,
      publishedAt: Number.isNaN(publishedMs) ? undefined : new Date(publishedMs).toISOString(),
    })
  }
  return items
}

const NOOP_TREND_STORE: TrendStore = {
  getSource: async () => null,
  itemExists: async () => false,
  saveItem: async () => undefined,
  updateHealth: async () => undefined,
}

async function searchTrendSource(sourceKey: string): Promise<RawResearchItem[]> {
  const adapter = getSourceAdapters([sourceKey])[0]
  if (!adapter) return []
  const signals = await adapter.fetch(NOOP_TREND_STORE)
  return signals.map(signal => ({
    url: signal.url,
    title: signal.title,
    excerpt: signal.excerpt,
    publishedAt: signal.publishedAt,
  }))
}

/** Default fetcher: RSS/Atom feeds plus the existing trends adapters for engineering sources. */
export function createHttpResearchFetcher(timeoutMs: number = DEFAULT_TIMEOUT_MS): ResearchFetcher {
  return {
    async search(plan, query) {
      let items: RawResearchItem[]
      if (plan.trendSourceKey) {
        items = await searchTrendSource(plan.trendSourceKey)
      } else if (plan.feedUrl) {
        const response = await fetchWithTimeout(plan.feedUrl, timeoutMs)
        if (!response.ok) throw new Error(`Feed ${plan.feedUrl} failed: ${response.status}`)
        items = parseFeed(await response.text())
      } else {
        items = []
      }
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
      if (terms.length === 0) return items
      return items.filter(item => {
        const text = `${item.title} ${item.excerpt ?? ''}`.toLowerCase()
        return terms.some(term => text.includes(term))
      })
    },
  }
}

export interface StartResearchRunInput {
  personaId: string
  organizationId: string
  profession: string
  query: string
  /** Pre-assigned run id (the operational job's run id), so clients can poll it. */
  runId?: string
  freshnessWindowHours?: number
  fetchSource?: ResearchFetcher
  store?: ResearchStore
  signal?: AbortSignal
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}
export interface StartResearchRunResult { runId: string; run: ResearchRun; fromCache: boolean }

interface PipelineContext {
  store: ResearchStore
  fetcher: ResearchFetcher
  sleep: (ms: number) => Promise<void>
  now: () => number
  signal?: AbortSignal
  plans: Array<ProfessionSource & { tags: string[] }>
  raw: RawResearchItem[]
}

function newRun(input: StartResearchRunInput, profession: string, query: string, now: number): ResearchRun {
  const iso = new Date(now).toISOString()
  return {
    id: input.runId ?? randomUUID(), organizationId: input.organizationId, personaId: input.personaId,
    profession, query, status: 'running', createdAt: iso, updatedAt: iso, completedAt: null,
    stages: RESEARCH_STAGES.map(stage => ({ stage, status: 'pending' as StageStatus, progress: 0 })),
    sources: [], findings: [], error: null, cancelRequested: false,
  }
}

function isCancelled(run: ResearchRun, ctx: PipelineContext): boolean {
  return run.cancelRequested || isResearchRunCancelled(run.id) || ctx.signal?.aborted === true
}

async function persist(ctx: PipelineContext, run: ResearchRun): Promise<void> {
  run.updatedAt = new Date(ctx.now()).toISOString()
  await ctx.store.append(run.organizationId, run)
}

async function runStage(
  run: ResearchRun,
  ctx: PipelineContext,
  stage: ResearchStage,
  work: (set: (progress: number) => void) => Promise<void>,
): Promise<void> {
  const current = run.stages.find(entry => entry.stage === stage)!
  current.status = 'running'
  current.progress = 0
  await persist(ctx, run)
  try {
    await work(progress => { current.progress = Math.max(0, Math.min(1, progress)) })
    if (isCancelled(run, ctx)) throw new ResearchCancelledError()
    current.status = 'done'
    current.progress = 1
  } catch (error) {
    current.status = 'failed'
    await persist(ctx, run)
    throw error
  }
  await persist(ctx, run)
}

const normalizeQuery = (query: string): string => query.toLowerCase().replace(/\s+/g, ' ').trim()

async function findCachedRun(
  store: ResearchStore,
  organizationId: string,
  personaId: string,
  profession: string,
  query: string,
  freshnessWindowHours: number,
  now: number,
): Promise<ResearchRun | null> {
  const cutoff = now - freshnessWindowHours * 3_600_000
  const key = normalizeQuery(query)
  const matches = (await store.list(organizationId)).filter(run =>
    run.personaId === personaId
    && run.profession === profession
    && normalizeQuery(run.query) === key
    && run.status === 'succeeded'
    && Date.parse(run.createdAt) >= cutoff,
  )
  return matches.length > 0 ? matches[matches.length - 1] : null
}

function validIso(value: string | undefined): string | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

function relevanceOf(item: RawResearchItem, query: string, quality: EvidenceQuality): number {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  const text = `${item.title} ${item.excerpt ?? ''}`.toLowerCase()
  const hits = terms.filter(term => text.includes(term)).length
  const overlap = terms.length > 0 ? hits / terms.length : 0
  const base = quality === 'high' ? 0.7 : quality === 'medium' ? 0.55 : 0.4
  return Math.round(Math.max(0, Math.min(1, base * 0.6 + overlap * 0.4)) * 1000) / 1000
}

function titleSimilarity(a: string, b: string): number {
  const aWords = new Set(a.toLowerCase().split(/\s+/).filter(word => word.length > 3))
  const bWords = new Set(b.toLowerCase().split(/\s+/).filter(word => word.length > 3))
  if (aWords.size === 0 || bWords.size === 0) return 0
  let overlap = 0
  for (const word of aWords) if (bWords.has(word)) overlap++
  return overlap / Math.min(aWords.size, bWords.size)
}

function clusterSources(sources: SourceRecord[]): SourceRecord[][] {
  const clusters: SourceRecord[][] = []
  for (const source of sources) {
    const match = clusters.find(cluster =>
      cluster.some(other => titleSimilarity(other.title, source.title) >= 0.5),
    )
    if (match) match.push(source)
    else clusters.push([source])
  }
  return clusters
}

function findingFromCluster(sources: SourceRecord[], index: number): ResearchFinding {
  const relevance = sources.reduce((sum, source) => sum + source.relevance, 0) / sources.length
  const evidenceQuality: EvidenceQuality = sources.some(source => source.evidenceQuality === 'high')
    ? 'high'
    : sources.every(source => source.evidenceQuality === 'low') ? 'low' : 'medium'
  const weight = evidenceQuality === 'high' ? 1 : evidenceQuality === 'medium' ? 0.7 : 0.4
  return {
    id: `finding-${index + 1}`,
    title: sources[0].title,
    summary: sources.map(source => source.title).slice(0, 3).join(' | '),
    sourceUrls: sources.map(source => source.url),
    score: Math.round(relevance * weight * (1 + Math.min(0.2, 0.05 * (sources.length - 1))) * 100) / 100,
    evidenceQuality,
    professionTags: [...new Set(sources.flatMap(source => source.professionTags))].slice(0, 5),
  }
}

async function executePipeline(run: ResearchRun, ctx: PipelineContext): Promise<void> {
  await runStage(run, ctx, 'PLAN', async set => {
    const profile = getProfession(run.profession)
    if (!profile) throw new Error(`Unknown profession "${run.profession}"`)
    ctx.plans = profile.sources.map(source => ({ ...source, tags: [profile.profession] }))
    if (ctx.plans.length === 0) throw new Error(`No sources configured for profession "${run.profession}"`)
    set(1)
  })

  await runStage(run, ctx, 'SEARCH', async set => {
    for (let index = 0; index < ctx.plans.length; index++) {
      if (isCancelled(run, ctx)) throw new ResearchCancelledError()
      const plan = ctx.plans[index]
      try {
        const items = await withRetry(
          () => ctx.fetcher.search(plan, run.query),
          DEFAULT_RETRY_POLICY,
          () => isCancelled(run, ctx),
          ctx.sleep,
        )
        for (const item of items) {
          ctx.raw.push({ ...item, tags: plan.tags, evidenceQuality: plan.evidenceQuality })
        }
      } catch (error) {
        // One unreachable source must not kill the run. Only a total blackout
        // (zero items from every source) fails, and it fails without results.
        if (error instanceof ResearchCancelledError) throw error
      }
      set((index + 1) / ctx.plans.length)
      await persist(ctx, run)
    }
    if (ctx.raw.length === 0) {
      throw new Error(
        `No sources reachable for profession "${run.profession}" (query: "${run.query}"). No results were fabricated.`,
      )
    }
  })

  await runStage(run, ctx, 'RETRIEVE', async set => {
    // Normalize what SEARCH fetched: drop untitled items, parse dates, clamp text.
    const retrieved = ctx.raw.filter(item => item.title.trim())
    ctx.raw = retrieved.map((item, index) => {
      set((index + 1) / retrieved.length)
      return {
        ...item,
        title: item.title.trim().slice(0, 200),
        excerpt: item.excerpt?.slice(0, 400),
        publishedAt: validIso(item.publishedAt) ?? undefined,
      }
    })
    if (ctx.raw.length === 0) throw new Error('No retrievable source content; no results were fabricated.')
  })

  await runStage(run, ctx, 'VERIFY', async set => {
    const seen = new Set<string>()
    const verified: SourceRecord[] = []
    for (let index = 0; index < ctx.raw.length; index++) {
      const item = ctx.raw[index]
      const url = canonicalizeUrl(item.url)
      if (url && /^https?:\/\//i.test(url) && !seen.has(url)) {
        seen.add(url)
        verified.push({
          url,
          title: item.title,
          publishedAt: item.publishedAt ?? null,
          fetchedAt: new Date(ctx.now()).toISOString(),
          relevance: relevanceOf(item, run.query, item.evidenceQuality ?? 'medium'),
          professionTags: item.tags ?? [],
          evidenceQuality: item.evidenceQuality ?? 'medium',
          excerpt: item.excerpt,
        })
      }
      set((index + 1) / ctx.raw.length)
    }
    run.sources = verified
    if (verified.length === 0) {
      throw new Error('Every retrieved result was invalid or duplicate; no verifiable sources remain.')
    }
  })

  await runStage(run, ctx, 'CLUSTER', async set => {
    run.findings = clusterSources(run.sources).map((cluster, index) => findingFromCluster(cluster, index))
    set(1)
  })

  await runStage(run, ctx, 'RANK', async set => {
    run.findings = [...run.findings].sort((a, b) => b.score - a.score).slice(0, 5)
    run.status = 'succeeded'
    run.completedAt = new Date(ctx.now()).toISOString()
    set(1)
  })
}

/**
 * Start (or reuse) a durable research run. Progress is appended to the store as
 * stages advance. An identical persona/query inside the freshness window
 * returns the cached run with `fromCache: true`.
 */
export async function startResearchRun(input: StartResearchRunInput): Promise<StartResearchRunResult> {
  const query = input.query.trim()
  const profession = input.profession.trim().toLowerCase()
  const freshnessWindowHours = input.freshnessWindowHours ?? DEFAULT_FRESHNESS_HOURS
  const now = input.now ?? Date.now
  const store = input.store ?? new JsonFileResearchStore()
  const fetcher = input.fetchSource ?? createHttpResearchFetcher()
  const sleep = input.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))

  const fail = async (error: string): Promise<StartResearchRunResult> => {
    const run = newRun(input, profession, query, now())
    run.status = 'failed'
    run.error = error
    run.completedAt = new Date(now()).toISOString()
    await persist({ store, fetcher, sleep, now, signal: input.signal, plans: [], raw: [] }, run)
    return { runId: run.id, run, fromCache: false }
  }

  if (!query) return fail('query is required')
  if (!getProfession(profession)) {
    return fail(`Unknown profession "${profession}". Supported: ${listProfessions().join(', ')}`)
  }

  const cached = await findCachedRun(
    store, input.organizationId, input.personaId, profession, query, freshnessWindowHours, now(),
  )
  if (cached) {
    // A job carries its own run id so the client can poll it. On a cache hit,
    // materialize the cached result under that id; otherwise the job's run row
    // would not exist and the client would poll a 404 forever.
    if (input.runId && cached.id !== input.runId) {
      const run: ResearchRun = {
        ...cached,
        id: input.runId,
        cancelRequested: false,
        createdAt: new Date(now()).toISOString(),
        updatedAt: new Date(now()).toISOString(),
        completedAt: cached.completedAt ?? new Date(now()).toISOString(),
      }
      await persist({ store, fetcher, sleep, now, signal: input.signal, plans: [], raw: [] }, run)
      return { runId: run.id, run, fromCache: true }
    }
    return { runId: cached.id, run: cached, fromCache: true }
  }

  const run = newRun(input, profession, query, now())
  const ctx: PipelineContext = { store, fetcher, sleep, now, signal: input.signal, plans: [], raw: [] }
  await persist(ctx, run)

  try {
    await executePipeline(run, ctx)
  } catch (error) {
    if (error instanceof ResearchCancelledError || isCancelled(run, ctx)) {
      run.status = 'cancelled'
      run.error = 'Cancelled by user'
    } else {
      run.status = 'failed'
      run.error = error instanceof Error ? error.message : String(error)
    }
    run.completedAt = new Date(now()).toISOString()
    await persist(ctx, run)
  }

  return { runId: run.id, run, fromCache: false }
}
