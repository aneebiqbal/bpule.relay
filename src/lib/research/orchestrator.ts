/**
 * Dossier research orchestration — durable, deduped, budget-bounded.
 *
 * Subject-scoped runs live in the same `content_research_runs` table as persona
 * research; `subject_type`/`subject_id` say what the run is about and
 * `persona_id` is NULL. The pipeline is deterministic first: dossier evidence
 * becomes sources and findings without a model. An optional synthesis call is
 * made only after extraction succeeds and only after an atomic budget
 * reservation, so a capped organization never gets an untracked model call.
 */
import { randomUUID } from 'node:crypto'
import type { DbClient } from '@/lib/db/types'
import { findResearchCache, researchQueryHash } from '@/lib/brain/service'
import { canonicalizeUrl } from '@/lib/trends/fingerprint'
import {
  RESEARCH_STAGES,
  ResearchCancelledError,
  cancelResearchRun,
  clusterSources,
  findingFromCluster,
  isResearchRunCancelled,
  relevanceOf,
  validIso,
  type RawResearchItem,
  type ResearchFinding,
  type ResearchRun,
  type StageStatus,
} from '@/lib/content/research/run'
import { errorMessage } from '@/lib/content/research/errors'
import type { SourceRecord } from '@/lib/content/research/provenance'
import {
  releaseRelayAiBudget,
  reserveRelayAiBudget,
  researchCallCents,
  type AiReservation,
} from '@/lib/ai/research-budget'

export const RESEARCH_SUBJECT_TYPES = ['opportunity', 'dossier'] as const
export type ResearchSubjectType = (typeof RESEARCH_SUBJECT_TYPES)[number]

export interface DossierResearchActor {
  orgId: string
  repId?: string | null
  isOwner?: boolean
  isAdmin?: boolean
  isManager?: boolean
  /** Durable budget ledger client; cron passes its service client. */
  budgetClient?: import('@/lib/db/types').DbClient | null
}

/** Manager/admin/owner gate shared by every write route. */
export function canManageResearch(actor: DossierResearchActor): boolean {
  return Boolean(actor.isOwner || actor.isAdmin || actor.isManager)
}

export interface DossierResearchEvidence {
  text: string
  source: string
  observedAt?: string
  topic?: string
  polarity?: string
}

export interface DossierResearchSignal {
  topic: string
  strength?: string
  evidence?: string
}

/** Read-only projection of an opportunity dossier; the orchestrator imports nothing from opportunities. */
export interface DossierResearchContext {
  id: string
  companyName?: string | null
  domain?: string | null
  title?: string | null
  context?: Record<string, unknown>
  evidence?: DossierResearchEvidence[]
  signals?: DossierResearchSignal[]
}

/** A persona-shaped run row that also carries subject scope and AI accounting. */
export interface OrchestratorRun extends ResearchRun {
  subjectType: string | null
  subjectId: string | null
  budgetCents: number | null
  aiCalls: number
}

/** The store seam tests fake; production is `createDossierResearchStore`. */
export interface DossierResearchStore {
  append(organizationId: string, run: OrchestratorRun): Promise<void>
  list(organizationId: string): Promise<OrchestratorRun[]>
  listBySubject(organizationId: string, subjectType: string, subjectId: string): Promise<OrchestratorRun[]>
  get(organizationId: string, runId: string): Promise<OrchestratorRun | null>
  /** Newest succeeded run whose normalized query hash matches, or null. */
  findCached(organizationId: string, queryHash: string): Promise<OrchestratorRun | null>
  reserveAiBudget(organizationId: string, cents: number): Promise<AiReservation>
  /** Return a reservation when the model call never happened. */
  releaseAiBudget(organizationId: string, cents: number): Promise<AiReservation>
}

export type DossierInfer = (input: { query: string; findings: ResearchFinding[] }) => Promise<string>

export interface StartDossierResearchInput {
  dossierId: string
  subjectType?: ResearchSubjectType
  query: string
  dossier?: DossierResearchContext | null
  profession?: string
  /** Planned model spend ceiling for this run, in cents. Defaults to one call. */
  budgetCents?: number | null
  freshnessHours?: number
  infer?: DossierInfer | null
  signal?: AbortSignal
  now?: () => number
}

export interface StartDossierResearchResult {
  run: OrchestratorRun
  fromCache: boolean
}

export interface ResearchProgress {
  runId: string
  status: ResearchRun['status']
  query: string
  subjectType: string | null
  subjectId: string | null
  stages: ResearchRun['stages']
  sources: SourceRecord[]
  findings: ResearchFinding[]
  error: string | null
  cancelRequested: boolean
  aiCalls: number
  budgetCents: number | null
  overallProgress: number
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

const DEFAULT_FRESHNESS_HOURS = 24

function toHttpUrl(value: string): string | null {
  const trimmed = value.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return null
}

function firstSentence(text: string): string {
  const sentence = text.split(/(?<=[.!?])\s+/)[0] ?? text
  return sentence.trim().slice(0, 160) || text.trim().slice(0, 160)
}

function newRun(
  actor: DossierResearchActor,
  input: StartDossierResearchInput,
  profession: string,
  query: string,
  now: number,
): OrchestratorRun {
  const subjectType = input.subjectType ?? 'opportunity'
  const iso = new Date(now).toISOString()
  return {
    id: randomUUID(),
    organizationId: actor.orgId,
    personaId: null,
    profession,
    query,
    status: 'running',
    stages: RESEARCH_STAGES.map((stage) => ({ stage, status: 'pending' as StageStatus, progress: 0 })),
    sources: [],
    findings: [],
    error: null,
    cancelRequested: false,
    createdAt: iso,
    updatedAt: iso,
    completedAt: null,
    subjectType,
    subjectId: input.dossierId,
    budgetCents: input.budgetCents ?? researchCallCents(),
    aiCalls: 0,
  }
}

interface PipelineContext {
  store: DossierResearchStore
  query: string
  dossier: DossierResearchContext | null
  infer: DossierInfer | null
  signal?: AbortSignal
  now: () => number
}

function isCancelled(run: OrchestratorRun, ctx: PipelineContext): boolean {
  return run.cancelRequested || isResearchRunCancelled(run.id) || ctx.signal?.aborted === true
}

async function persist(ctx: PipelineContext, run: OrchestratorRun): Promise<void> {
  run.updatedAt = new Date(ctx.now()).toISOString()
  await ctx.store.append(run.organizationId, run)
}

async function runStage(
  run: OrchestratorRun,
  ctx: PipelineContext,
  stage: OrchestratorRun['stages'][number]['stage'],
  work: (set: (progress: number) => void) => Promise<void>,
): Promise<void> {
  const current = run.stages.find((entry) => entry.stage === stage)!
  current.status = 'running'
  current.progress = 0
  await persist(ctx, run)
  try {
    await work((progress) => {
      current.progress = Math.max(0, Math.min(1, progress))
    })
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

/** Deterministic extraction: dossier evidence -> verified sources -> clustered findings. */
async function executePipeline(run: OrchestratorRun, ctx: PipelineContext): Promise<void> {
  await runStage(run, ctx, 'PLAN', async (set) => {
    if (!ctx.dossier) throw new Error('Dossier context is required for subject research')
    set(1)
  })
  // PLAN guarantees the context; the cast keeps the extraction stages readable.
  const dossier = ctx.dossier

  const raw: RawResearchItem[] = []
  await runStage(run, ctx, 'SEARCH', async (set) => {
    const evidence = dossier?.evidence ?? []
    const fallbackBase = dossier?.domain?.trim() ? `https://${dossier.domain.trim()}` : null
    for (let index = 0; index < evidence.length; index++) {
      if (isCancelled(run, ctx)) throw new ResearchCancelledError()
      const item = evidence[index]
      const text = item.text.trim()
      if (!text) continue
      const url = toHttpUrl(item.source) ?? fallbackBase
      if (!url) continue
      raw.push({
        url,
        title: firstSentence(text),
        excerpt: text.slice(0, 400),
        publishedAt: validIso(item.observedAt) ?? undefined,
      })
      set((index + 1) / evidence.length)
      await persist(ctx, run)
    }
    if (raw.length === 0) {
      throw new Error(`No verifiable public sources on dossier "${dossier?.companyName ?? dossier?.id ?? run.subjectId}". No results were fabricated.`)
    }
  })

  await runStage(run, ctx, 'RETRIEVE', async (set) => {
    const usable = raw.filter((item) => item.title.trim())
    for (let index = 0; index < usable.length; index++) {
      set((index + 1) / usable.length)
      const item = usable[index]
      item.title = item.title.trim().slice(0, 200)
      item.excerpt = item.excerpt?.slice(0, 400)
      item.publishedAt = validIso(item.publishedAt) ?? undefined
    }
    raw.length = 0
    raw.push(...usable)
  })

  await runStage(run, ctx, 'VERIFY', async (set) => {
    const seen = new Set<string>()
    const verified: SourceRecord[] = []
    for (let index = 0; index < raw.length; index++) {
      const item = raw[index]
      const url = canonicalizeUrl(item.url)
      if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue
      seen.add(url)
      verified.push({
        url,
        title: item.title,
        publishedAt: item.publishedAt ?? null,
        fetchedAt: new Date(ctx.now()).toISOString(),
        relevance: relevanceOf(item, ctx.query, 'medium'),
        professionTags: [run.profession],
        evidenceQuality: 'medium',
        excerpt: item.excerpt,
      })
      set((index + 1) / raw.length)
    }
    run.sources = verified
    if (verified.length === 0) {
      throw new Error('Every retrieved result was invalid or duplicate; no verifiable sources remain.')
    }
  })

  await runStage(run, ctx, 'CLUSTER', async (set) => {
    run.findings = clusterSources(run.sources).map((cluster, index) => findingFromCluster(cluster, index))
    set(1)
  })

  await runStage(run, ctx, 'RANK', async (set) => {
    run.findings = [...run.findings].sort((a, b) => b.score - a.score).slice(0, 5)
    // The only model boundary. Budget is reserved atomically immediately before
    // the call; a refusal fails the run rather than skipping synthesis silently.
    if (ctx.infer) {
      const reservation = await ctx.store.reserveAiBudget(run.organizationId, researchCallCents())
      if (!reservation.ok) {
        throw new Error(reservation.reason ?? 'AI budget exceeded')
      }
      let summary: string
      try {
        summary = (await ctx.infer({ query: ctx.query, findings: run.findings })).trim()
      } catch (error) {
        // The model call never happened, so the atomic reservation must come
        // back or the ledger permanently over-counts the failed attempt.
        await ctx.store.releaseAiBudget(run.organizationId, researchCallCents())
        throw error
      }
      run.aiCalls += 1
      if (summary) {
        run.findings.unshift({
          id: 'synthesis-1',
          title: `Research brief: ${ctx.query}`,
          summary: summary.slice(0, 600),
          sourceUrls: run.sources.slice(0, 3).map((source) => source.url),
          score: 1,
          evidenceQuality: 'medium',
          professionTags: [],
        })
      }
    }
    run.status = 'succeeded'
    run.completedAt = new Date(ctx.now()).toISOString()
    set(1)
  })
}

async function runPipeline(
  store: DossierResearchStore,
  run: OrchestratorRun,
  ctx: Omit<PipelineContext, 'store'>,
): Promise<OrchestratorRun> {
  const full: PipelineContext = { store, ...ctx }
  await store.append(run.organizationId, run)
  try {
    await executePipeline(run, full)
  } catch (error) {
    if (error instanceof ResearchCancelledError || isCancelled(run, full)) {
      run.status = 'cancelled'
      run.error = 'Cancelled by user'
    } else {
      run.status = 'failed'
      run.error = errorMessage(error)
    }
    run.completedAt = new Date(full.now()).toISOString()
    await store.append(run.organizationId, run)
  }
  return run
}

/**
 * Start (or reuse) durable research for one dossier/opportunity. An identical
 * query inside the freshness window returns the cached run without touching a
 * model; otherwise deterministic extraction runs first and the optional model
 * synthesis is budget-gated.
 */
export async function startDossierResearch(
  store: DossierResearchStore,
  actor: DossierResearchActor,
  input: StartDossierResearchInput,
): Promise<StartDossierResearchResult> {
  const query = input.query.trim()
  if (!query) throw new Error('query is required')
  if (!input.dossierId.trim()) throw new Error('dossierId is required')

  const now = input.now ?? Date.now
  const freshnessMs = (input.freshnessHours ?? DEFAULT_FRESHNESS_HOURS) * 3_600_000
  const cached = await store.findCached(actor.orgId, researchQueryHash(query))
  if (cached && Date.parse(cached.createdAt) >= now() - freshnessMs) {
    return { run: cached, fromCache: true }
  }

  const run = newRun(actor, input, input.profession?.trim() || 'dossier-research', query, now())
  const executed = await runPipeline(store, run, {
    query,
    dossier: input.dossier ?? null,
    infer: input.infer ?? null,
    signal: input.signal,
    now,
  })
  return { run: executed, fromCache: false }
}

/** Request cancellation. The durable flag reaches a run executing elsewhere. */
export async function cancelDossierResearch(
  store: DossierResearchStore,
  actor: DossierResearchActor,
  runId: string,
): Promise<OrchestratorRun> {
  const run = await store.get(actor.orgId, runId)
  if (!run) throw new Error('Research run not found')
  run.cancelRequested = true
  cancelResearchRun(run.id)
  await store.append(run.organizationId, run)
  return run
}

export interface RetryResearchResult {
  run: OrchestratorRun
  retried: boolean
}

/**
 * Idempotent retry. Only a failed/cancelled run is eligible; a running or
 * already-succeeded run is returned untouched. The same run id is reset, so a
 * client polling it keeps its place and concurrent retries are no-ops.
 */
export async function retryResearchRun(
  store: DossierResearchStore,
  actor: DossierResearchActor,
  runId: string,
  options: {
    dossier?: DossierResearchContext | null
    infer?: DossierInfer | null
    signal?: AbortSignal
    now?: () => number
  } = {},
): Promise<RetryResearchResult> {
  const existing = await store.get(actor.orgId, runId)
  if (!existing) throw new Error('Research run not found')
  if (existing.status === 'running' || existing.status === 'succeeded') {
    return { run: existing, retried: false }
  }
  if (existing.status !== 'failed' && existing.status !== 'cancelled') {
    return { run: existing, retried: false }
  }

  const now = options.now ?? Date.now
  const reset: OrchestratorRun = {
    ...existing,
    status: 'running',
    stages: RESEARCH_STAGES.map((stage) => ({ stage, status: 'pending' as StageStatus, progress: 0 })),
    sources: [],
    findings: [],
    error: null,
    cancelRequested: false,
    completedAt: null,
    aiCalls: 0,
    updatedAt: new Date(now()).toISOString(),
  }
  const executed = await runPipeline(store, reset, {
    query: existing.query,
    dossier: options.dossier ?? null,
    infer: options.infer ?? null,
    signal: options.signal,
    now,
  })
  return { run: executed, retried: true }
}

/** Project one run for the UI/API: stages, findings, status and overall progress. */
export function projectResearchProgress(run: OrchestratorRun): ResearchProgress {
  const total = run.stages.length || 1
  const overall = Math.round((run.stages.reduce((sum, stage) => sum + stage.progress, 0) / total) * 100) / 100
  return {
    runId: run.id,
    status: run.status,
    query: run.query,
    subjectType: run.subjectType,
    subjectId: run.subjectId,
    stages: run.stages,
    sources: run.sources,
    findings: run.findings,
    error: run.error,
    cancelRequested: run.cancelRequested,
    aiCalls: run.aiCalls,
    budgetCents: run.budgetCents,
    overallProgress: run.status === 'succeeded' ? 1 : overall,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    completedAt: run.completedAt,
  }
}

export interface ResearchProgressResponse {
  subjectType: string
  subjectId: string
  runs: ResearchProgress[]
  progress: ResearchProgress | null
}

export interface ResearchEvidenceItem {
  title: string
  summary: string
  sourceUrl: string | null
  score: number
  /** Null when the finding carries no publication date — unknown, never stale. */
  ageDays: number | null
}

/**
 * Project a run's findings into writer-ready evidence. Pure: the writer gets
 * verified research findings for the current objective without re-running (or
 * re-analyzing) the research pipeline.
 */
export function findingsToEvidence(run: OrchestratorRun): ResearchEvidenceItem[] {
  return run.findings.map((finding) => ({
    title: finding.title,
    summary: finding.summary,
    sourceUrl: finding.sourceUrls[0] ?? null,
    score: finding.score,
    ageDays: null,
  }))
}

/** All runs for a subject plus the newest run's progress. */
export async function getResearchProgress(
  store: DossierResearchStore,
  actor: DossierResearchActor,
  filter: { subjectType: string; subjectId: string },
): Promise<ResearchProgressResponse> {
  const runs = await store.listBySubject(actor.orgId, filter.subjectType, filter.subjectId)
  return {
    subjectType: filter.subjectType,
    subjectId: filter.subjectId,
    runs: runs.map(projectResearchProgress),
    progress: runs[0] ? projectResearchProgress(runs[0]) : null,
  }
}

/**
 * Production synthesis call. Lazy-imported so deterministic runs and tests never
 * load provider configuration. Budget is already reserved before this runs.
 */
export function createRuntimeInfer(actor: DossierResearchActor): DossierInfer {
  return async ({ query, findings }) => {
    const { generate } = await import('@/lib/ai/runtime')
    const brief = findings
      .slice(0, 5)
      .map((finding) => `- ${finding.title}: ${finding.summary}`)
      .join('\n')
    const result = await generate<{ summary?: string }>({
      task: 'BACKGROUND_INTELLIGENCE',
      system: 'You are a research analyst. Summarize only what the verified findings support; never invent facts or sources.',
      user: `Research query: ${query}\n\nVerified findings:\n${brief}\n\nWrite a concise research brief (max 180 words) with the opportunity-relevant implications.`,
      organizationId: actor.orgId,
      repId: actor.repId ?? undefined,
      budgetClient: actor.budgetClient ?? null,
      callSite: 'dossier-research:synthesis',
      feature: 'dossier_research',
    })
    return typeof result.data?.summary === 'string' ? result.data.summary : ''
  }
}

// ── Production store ─────────────────────────────────────────────────────────

interface ResearchRunRow {
  id: string
  organization_id: string
  persona_id: string | null
  profession: string
  query: string
  status: OrchestratorRun['status']
  stages: OrchestratorRun['stages']
  sources: OrchestratorRun['sources']
  findings: OrchestratorRun['findings']
  error: string | null
  cancel_requested: boolean
  created_at: string
  updated_at: string
  completed_at: string | null
  subject_type?: string | null
  subject_id?: string | null
  budget_cents?: number | null
  ai_calls?: number | null
}

function rowToRun(row: ResearchRunRow): OrchestratorRun {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    personaId: row.persona_id ? String(row.persona_id) : null,
    profession: String(row.profession),
    query: String(row.query),
    status: row.status,
    stages: row.stages ?? [],
    sources: row.sources ?? [],
    findings: row.findings ?? [],
    error: row.error ?? null,
    cancelRequested: Boolean(row.cancel_requested),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
    subjectType: row.subject_type ?? null,
    subjectId: row.subject_id ?? null,
    budgetCents: typeof row.budget_cents === 'number' ? row.budget_cents : null,
    aiCalls: Number(row.ai_calls ?? 0),
  }
}

/** `DossierResearchStore` over `content_research_runs`; the worker/service role is the writer. */
export function createDossierResearchStore(client: DbClient): DossierResearchStore {
  async function append(organizationId: string, run: OrchestratorRun): Promise<void> {
    const { data: current } = await client
      .from('content_research_runs')
      .select('cancel_requested')
      .eq('id', run.id)
      .maybeSingle()
    if (current?.cancel_requested) run.cancelRequested = true

    const { error } = await client
      .from('content_research_runs')
      .upsert(
        {
          id: run.id,
          organization_id: organizationId,
          persona_id: run.personaId,
          profession: run.profession,
          query: run.query,
          status: run.status,
          stages: run.stages,
          sources: run.sources,
          findings: run.findings,
          error: run.error,
          cancel_requested: run.cancelRequested,
          subject_type: run.subjectType,
          subject_id: run.subjectId,
          budget_cents: run.budgetCents,
          ai_calls: run.aiCalls,
          updated_at: new Date().toISOString(),
          completed_at: run.completedAt,
        },
        { onConflict: 'id' },
      )
    if (error) throw new Error(error.message)
  }

  async function list(organizationId: string): Promise<OrchestratorRun[]> {
    const { data, error } = await client
      .from('content_research_runs')
      .select('*')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) throw new Error(error.message)
    return ((data ?? []) as ResearchRunRow[]).map(rowToRun)
  }

  async function listBySubject(
    organizationId: string,
    subjectType: string,
    subjectId: string,
  ): Promise<OrchestratorRun[]> {
    const { data, error } = await client
      .from('content_research_runs')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('subject_type', subjectType)
      .eq('subject_id', subjectId)
      .order('created_at', { ascending: false })
      .limit(50)
    if (error) throw new Error(error.message)
    return ((data ?? []) as ResearchRunRow[]).map(rowToRun)
  }

  async function get(organizationId: string, runId: string): Promise<OrchestratorRun | null> {
    const { data, error } = await client
      .from('content_research_runs')
      .select('*')
      .eq('id', runId)
      .eq('organization_id', organizationId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    return data ? rowToRun(data as ResearchRunRow) : null
  }

  async function findCached(organizationId: string, queryHash: string): Promise<OrchestratorRun | null> {
    // Reuse the canonical cache lookup (newest succeeded row per query hash).
    const hit = await findResearchCache(client, organizationId, queryHash)
    return hit ? get(organizationId, hit.id) : null
  }

  return {
    append,
    list,
    listBySubject,
    get,
    findCached,
    reserveAiBudget: (organizationId, cents) => reserveRelayAiBudget(client, organizationId, cents),
    releaseAiBudget: (organizationId, cents) => releaseRelayAiBudget(client, organizationId, cents),
  }
}
