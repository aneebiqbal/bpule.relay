import { randomUUID } from 'node:crypto'
import type { ContentPersona, ContentProfile, ContentResearchFinding } from '@/lib/domain/types'
import type { TrendCandidate } from '@/lib/trends/types'
import type { ScoutStore } from '@/lib/store/types'
import type { DbClient } from '@/lib/db/types'
import { serviceDbClient } from '@/lib/db/client'
import type { ResearchFinding } from './run'

/** The outbox state of a persona's research job. */
export type ResearchJobState = 'pending' | 'running' | 'done' | 'dead'

/** What the Studio brief needs to know about research before it arrives. */
export interface ResearchBriefState {
  findings: ContentResearchFinding[]
  /** `running` = a job is queued/working; `ready` = verified findings exist; `none` = not planned. */
  status: 'running' | 'ready' | 'none'
  runId: string | null
}

/**
 * Research capture for the Studio daily brief.
 *
 * Research is an asynchronous operational job, never work the brief request
 * waits on: the daily-brief POST enqueues a `CONTENT_RESEARCH` job (deduped per
 * persona/day/profession/query) and immediately reads whatever verified
 * findings already exist. The operational worker runs the executor, persists
 * new findings in `content_research_findings`, and records every stage in
 * `content_research_runs`.
 */

const PROFESSION_KEYWORDS: Array<[string, string[]]> = [
  ['software-engineer', ['engineer', 'developer', 'devops', 'sre', 'architect', 'programmer', 'software']],
  ['founder', ['founder', 'ceo', 'co-founder', 'entrepreneur', 'owner']],
  ['product', ['product manager', 'product management', 'pm']],
  ['design', ['designer', 'design', 'ux', 'ui']],
  ['marketing', ['marketing', 'growth', 'seo', 'demand gen']],
  ['writer', ['writer', 'content', 'journalist', 'editor', 'copywriter']],
  ['hr', ['hr', 'people ops', 'human resources', 'talent', 'people']],
  ['recruiting', ['recruiter', 'recruiting', 'talent acquisition', 'sourcing']],
]

export function resolvePersonaProfession(
  persona: ContentPersona,
  profile: ContentProfile | null,
): string | null {
  const role = `${profile?.role ?? ''} ${persona.personaRole ?? ''}`.toLowerCase()
  for (const [profession, keywords] of PROFESSION_KEYWORDS) {
    if (keywords.some((keyword) => role.includes(keyword))) return profession
  }
  return null
}

export function buildResearchQuery(
  trendCandidates: TrendCandidate[],
  persona: ContentPersona,
  profile: ContentProfile | null,
): string {
  const topTrend = trendCandidates[0]?.item.title?.trim()
  if (topTrend) return topTrend
  const territory = profile?.territories?.[0]?.trim()
  if (territory) return territory
  return persona.personaRole ?? profile?.role ?? ''
}

/** The research a persona needs, or null when the profession is unknown. */
export function planResearch(
  persona: ContentPersona,
  profile: ContentProfile | null,
  trendCandidates: TrendCandidate[],
): { profession: string; query: string } | null {
  const profession = resolvePersonaProfession(persona, profile)
  const query = buildResearchQuery(trendCandidates, persona, profile).trim()
  if (!profession || !query) return null
  return { profession, query }
}

/** A prompt block that makes verified research part of the approved facts. */
export function researchFindingsBlock(findings: ContentResearchFinding[]): string {
  if (findings.length === 0) return ''
  const lines = findings
    .slice(0, 8)
    .map((finding) => `- ${finding.finding} (source: ${finding.sourceLabel}, ${finding.sourceUrl})`)
  return `\n\nVERIFIED RESEARCH (real sources; use these facts and cite the source, never invent beyond them):\n${lines.join('\n')}`
}

/**
 * Enqueue one research run. The outbox is unique on (organization_id,
 * dedupe_key), so a repeated click or two overlapping requests produce one job;
 * a dead job is re-armed rather than duplicated.
 */
export async function enqueueResearchRun(
  client: DbClient,
  input: { organizationId: string; personaId: string; profession: string; query: string; businessDate: string },
): Promise<{ runId: string; enqueued: boolean; state: ResearchJobState }> {
  const runId = randomUUID()
  const query = input.query.toLowerCase().replace(/\s+/g, ' ').trim()
  const dedupeKey = `${input.personaId}:${input.businessDate}:${input.profession}:${query}`

  const { data: existing, error: lookupError } = await client
    .from('operational_jobs')
    .select('id, state, payload')
    .eq('organization_id', input.organizationId)
    .eq('dedupe_key', dedupeKey)
    .maybeSingle()
  if (lookupError) throw lookupError
  const existingRunId = (existing?.payload as { runId?: unknown } | null)?.runId
  const runnableRunId = typeof existingRunId === 'string' ? existingRunId : runId

  if (existing) {
    // A dead or cancelled row keeps its dedupe key, so an explicit re-run is a
    // re-arm, not a duplicate job.
    if (existing.state === 'dead' || existing.state === 'cancelled') {
      await client
        .from('operational_jobs')
        .update({ state: 'pending', attempt: 0, next_attempt_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', existing.id)
      return { runId: runnableRunId, enqueued: true, state: 'pending' }
    }
    return { runId: runnableRunId, enqueued: false, state: existing.state as ResearchJobState }
  }

  const { error } = await client.from('operational_jobs').insert({
    organization_id: input.organizationId,
    business_date: input.businessDate,
    rep_id: null,
    job_kind: 'CONTENT_RESEARCH',
    time_bucket: 'research',
    dedupe_key: dedupeKey,
    state: 'pending',
    payload: { personaId: input.personaId, profession: input.profession, query: input.query, runId },
    next_attempt_at: new Date().toISOString(),
  })
  if (error) {
    // Lost an enqueue race: the winner's job is the run, so return its id.
    if (/duplicate key|unique/i.test(error.message)) {
      const { data: winner } = await client
        .from('operational_jobs')
        .select('state, payload')
        .eq('organization_id', input.organizationId)
        .eq('dedupe_key', dedupeKey)
        .maybeSingle()
      const winnerRunId = (winner?.payload as { runId?: unknown } | null)?.runId
      return {
        runId: typeof winnerRunId === 'string' ? winnerRunId : runId,
        enqueued: false,
        state: (winner?.state as ResearchJobState) ?? 'pending',
      }
    }
    throw error
  }
  return { runId, enqueued: true, state: 'pending' }
}

/**
 * Persist a run's verified findings. A first-time persona may have no topic
 * cluster yet; create one so the findings are never dropped for a schema
 * technicality. Deduped by source URL.
 */
export async function persistResearchFindings(
  client: DbClient,
  organizationId: string,
  personaId: string,
  findings: ResearchFinding[],
): Promise<number> {
  if (findings.length === 0) return 0
  const clusterId = await ensureResearchCluster(client, organizationId, personaId)
  if (!clusterId) return 0

  const { data: existing, error: lookupError } = await client
    .from('content_research_findings')
    .select('source_url')
    .eq('persona_id', personaId)
  if (lookupError) throw lookupError
  const seen = new Set((existing ?? []).map((row) => row.source_url))

  let persisted = 0
  for (const finding of findings) {
    const url = finding.sourceUrls[0]
    if (!url || seen.has(url)) continue
    const { error } = await client.from('content_research_findings').insert({
      organization_id: organizationId,
      persona_id: personaId,
      topic_cluster_id: clusterId,
      finding: researchFindingText(finding),
      source_label: finding.title,
      source_url: url,
    })
    if (!error) {
      seen.add(url)
      persisted += 1
    }
  }
  return persisted
}

async function ensureResearchCluster(
  client: DbClient,
  organizationId: string,
  personaId: string,
): Promise<string | null> {
  const { data: clusters, error: lookupError } = await client
    .from('topic_clusters')
    .select('id')
    .eq('persona_id', personaId)
    .limit(1)
  if (lookupError) throw lookupError
  if (clusters?.[0]?.id) return clusters[0].id

  const { data: created, error } = await client
    .from('topic_clusters')
    .insert({
      organization_id: organizationId,
      persona_id: personaId,
      cluster_name: 'General research',
      description: '',
      source_type: 'research',
    })
    .select('id')
    .single()
  if (!error?.message) return created?.id ?? null

  // Lost a create race: re-read instead of failing the run.
  const { data: again } = await client
    .from('topic_clusters')
    .select('id')
    .eq('persona_id', personaId)
    .limit(1)
  return again?.[0]?.id ?? null
}

/**
 * Queue research for the persona and return the findings the brief can use
 * right now plus the run's state. Never awaits the run: the worker owns
 * execution, progress and retries.
 */
export async function ensureResearchFindings(
  store: ScoutStore,
  persona: ContentPersona,
  profile: ContentProfile | null,
  trendCandidates: TrendCandidate[],
  businessDate: string,
): Promise<ResearchBriefState> {
  const findings = await store.listResearchFindings(persona.id, { unusedOnly: true, limit: 20 }).catch(() => [])
  const plan = planResearch(persona, profile, trendCandidates)
  if (!plan) return { findings, status: 'none', runId: null }

  try {
    const enqueued = await enqueueResearchRun(serviceDbClient(), {
      organizationId: persona.organizationId,
      personaId: persona.id,
      profession: plan.profession,
      query: plan.query,
      businessDate,
    })
    return {
      findings,
      status: enqueued.state === 'done' ? 'ready' : 'running',
      runId: enqueued.runId,
    }
  } catch {
    // Enqueueing is best-effort; the brief still generates.
    return { findings, status: 'none', runId: null }
  }
}

/**
 * The research state for a persona's Studio surface, derived from the outbox
 * and the durable run log. Used when reloading an already-generated brief so a
 * run that is still in flight is not silently presented as finished.
 */
export async function getResearchState(
  client: DbClient,
  organizationId: string,
  personaId: string,
): Promise<{ status: 'running' | 'ready' | 'none'; runId: string | null }> {
  const { data: jobs, error: jobError } = await client
    .from('operational_jobs')
    .select('state, payload')
    .eq('organization_id', organizationId)
    .eq('job_kind', 'CONTENT_RESEARCH')
    .order('created_at', { ascending: false })
    .limit(50)
  if (!jobError) {
    const job = ((jobs as Array<{ state: string; payload: { personaId?: string; runId?: string } | null }> | null) ?? [])
      .find((row) => row.payload?.personaId === personaId)
    if (job && (job.state === 'pending' || job.state === 'running')) {
      return { status: 'running', runId: job.payload?.runId ?? null }
    }
  }

  const { data: runs, error: runError } = await client
    .from('content_research_runs')
    .select('id, status')
    .eq('persona_id', personaId)
    .order('created_at', { ascending: false })
    .limit(1)
  if (runError) return { status: 'none', runId: null }
  const latest = ((runs as Array<{ id: string; status: string }> | null) ?? [])[0]
  if (!latest) return { status: 'none', runId: null }
  if (latest.status === 'succeeded') return { status: 'ready', runId: latest.id }
  if (latest.status === 'pending' || latest.status === 'running') return { status: 'running', runId: latest.id }
  return { status: 'none', runId: null }
}

function researchFindingText(finding: ResearchFinding): string {
  const quality = finding.evidenceQuality === 'high' ? 'High-confidence finding. ' : ''
  return `${quality}${finding.summary || finding.title}`.trim()
}
