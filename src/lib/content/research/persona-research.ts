import { randomUUID } from 'node:crypto'
import type { DbClient } from '@/lib/db/types'
import type { ContentPersona } from '@/lib/domain/types'
import {
  createHttpResearchFetcher,
  startResearchRun,
  type ResearchFetcher,
  type ResearchRun,
  type ResearchStore,
} from './run'
import { createDbResearchStore } from './db-store'
import { getProfession } from './professions'
import { claimWork, researchWorkLimit, resolveWorkLimits } from '@/lib/content/work-limits'

export type ResearchFailureMode = 'timeout' | 'http' | 'invalid' | 'db'

/** Deterministic failure injection for acceptance and error-path tests. */
export function researchFailureMode(env: NodeJS.ProcessEnv = process.env): ResearchFailureMode | null {
  const raw = (env.RELAY_RESEARCH_FAIL ?? '').trim().toLowerCase()
  return raw === 'timeout' || raw === 'http' || raw === 'invalid' || raw === 'db' ? raw : null
}

/** A fetcher that fails the way the injected mode describes. */
export function createFailingFetcher(mode: Exclude<ResearchFailureMode, 'db'>): ResearchFetcher {
  return {
    async search() {
      if (mode === 'timeout') throw new Error('research source timed out')
      if (mode === 'http') throw new Error('research source returned HTTP 503')
      throw new Error('research source returned malformed payloads')
    },
  }
}

/**
 * Store wrapper whose first write fails — stands in for a database insert
 * error without needing a real fault.
 */
export function createFailingStore(mode: ResearchFailureMode, inner?: ResearchStore): ResearchStore {
  const delegate = inner ?? createDbResearchStore(null as unknown as DbClient)
  let failed = false
  return {
    async append(org, run) {
      if (mode === 'db' && !failed) {
        failed = true
        throw new Error('content_research_runs insert failed')
      }
      return delegate.append(org, run)
    },
    list: (org) => delegate.list(org),
  }
}

export interface ResolvedResearchIo {
  store: ResearchStore
  fetcher?: ResearchFetcher
  injectedFailure: ResearchFailureMode | null
}

/** Production I/O for a research run, with optional deterministic failure injection. */
export function resolveResearchIo(client: DbClient, env: NodeJS.ProcessEnv = process.env): ResolvedResearchIo {
  const mode = researchFailureMode(env)
  const base = createDbResearchStore(client)
  return {
    store: mode ? createFailingStore(mode, base) : base,
    fetcher: mode && mode !== 'db' ? createFailingFetcher(mode) : createHttpResearchFetcher(),
    injectedFailure: mode,
  }
}

export interface PersonaResearchInput {
  persona: ContentPersona
  client: DbClient
  profession?: string
  query?: string
  freshnessHours?: number
  io?: ResolvedResearchIo
  signal?: AbortSignal
}

export interface PersonaResearchResult {
  run: ResearchRun
  fromCache: boolean
  reused: boolean
  /** Present when the run could not be started or completed; never fabricated. */
  error: string | null
}

/** Longest a `running` run may stay in flight before a new attempt replaces it. */
const MAX_RUNNING_AGE_MS = 15 * 60 * 1000

function inferProfession(persona: ContentPersona): string {
  const role = `${persona.personaRole ?? ''}`.toLowerCase()
  if (/engineer|developer|architect|sre|devops/.test(role)) return 'software-engineer'
  if (/founder|ceo|cto|chief/.test(role)) return 'founder'
  if (/recruit|talent|hr|people/.test(role)) return 'recruiting'
  if (/market|growth|brand|content/.test(role)) return 'marketing'
  if (/product|pm/.test(role)) return 'product'
  if (/design|ux|ui/.test(role)) return 'design'
  if (/writ|copywrit|journalist|author/.test(role)) return 'writer'
  return 'software-engineer'
}

/**
 * Research for a persona: reuse a fresh completed run, resume an in-flight one,
 * or start a new one. A failure is returned, never thrown, so the caller can
 * still produce ideas and report the research state honestly.
 */
export async function runPersonaResearch(input: PersonaResearchInput): Promise<PersonaResearchResult> {
  const io = input.io ?? resolveResearchIo(input.client)
  const profession = input.profession ?? inferProfession(input.persona)
  const profile = getProfession(profession)
  const query = input.query ?? (profile?.sources[0]?.query ?? 'industry developments and best practice')
  const freshnessMs = (input.freshnessHours ?? 24) * 3_600_000

  let previous: ResearchRun | null = null
  try {
    const runs = await io.store.list(input.persona.organizationId)
    previous = runs.find((run) => run.personaId === input.persona.id) ?? null
  } catch (error) {
    return {
      run: failedRun(input, profession, query, error instanceof Error ? error.message : String(error)),
      fromCache: false,
      reused: false,
      error: 'research history unavailable',
    }
  }

  if (previous?.status === 'succeeded' && Date.now() - Date.parse(previous.updatedAt) < freshnessMs) {
    return { run: previous, fromCache: true, reused: true, error: null }
  }

  if (previous?.status === 'running' && !previous.cancelRequested) {
    const age = Date.now() - Date.parse(previous.createdAt)
    if (age < MAX_RUNNING_AGE_MS) return { run: previous, fromCache: false, reused: true, error: null }

    // A killed process leaves its row `running` forever, and the one-in-flight
    // unique index then rejects every later attempt with an opaque 502. Reap the
    // stale row so a new run can start.
    try {
      const stale = {
        ...previous,
        status: 'failed' as const,
        error: `Run abandoned after ${Math.round(age / 60_000)} minutes without progress`,
        updatedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      }
      await io.store.append(previous.organizationId, stale)
    } catch {
      // If the reap fails the unique index still blocks; the caller reports the
      // resulting error rather than hanging.
    }
  }

  const claim = await claimWork(
    input.client,
    [researchWorkLimit(resolveWorkLimits())],
    `research:${input.persona.id}:${randomUUID()}`,
  )
  if (!claim) {
    return {
      run: failedRun(input, profession, query, 'Research concurrency limit reached. Try again shortly.'),
      fromCache: false,
      reused: false,
      error: 'research concurrency limit reached',
    }
  }

  try {
    const started = await startResearchRun({
      personaId: input.persona.id,
      organizationId: input.persona.organizationId,
      profession,
      query,
      store: io.store,
      fetchSource: io.fetcher,
      signal: input.signal,
    })
    return { run: started.run, fromCache: started.fromCache, reused: false, error: started.run.error }
  } catch (error) {
    return {
      run: failedRun(input, profession, query, error instanceof Error ? error.message : String(error)),
      fromCache: false,
      reused: false,
      error: error instanceof Error ? error.message : String(error),
    }
  } finally {
    await claim.release()
  }
}

function failedRun(input: PersonaResearchInput, profession: string, query: string, message: string): ResearchRun {
  const now = new Date().toISOString()
  return {
    id: `failed-${Date.now()}`,
    organizationId: input.persona.organizationId,
    personaId: input.persona.id,
    profession,
    query,
    status: 'failed',
    stages: [],
    sources: [],
    findings: [],
    error: message,
    cancelRequested: false,
    createdAt: now,
    updatedAt: now,
    completedAt: now,
  }
}

/** Grounding block for the writer, built only from verified findings. */
export function buildResearchSignalBlock(run: ResearchRun): string {
  if (run.findings.length === 0) return ''
  const lines = run.findings
    .slice(0, 6)
    .map((finding) => `- ${finding.title} (relevance ${finding.score.toFixed(2)}, ${finding.evidenceQuality} evidence): ${finding.summary} [${finding.sourceUrls.join(', ')}]`)
  return `VERIFIED RESEARCH FINDINGS:\n${lines.join('\n')}`
}
