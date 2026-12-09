/**
 * Permitted discovery run — turn public provider results into dossiers.
 *
 * Only the existing enrichment adapters are used (Prospeo / Snov). Apollo is a
 * non-dependency and is refused. There is no keyless adapter today, so when no
 * provider is configured or the network call fails the run reports
 * `mode: 'fixture'` with an empty result set — it never invents live data.
 */
import type { DbClient } from '@/lib/db/types'
import { getProviderAdapter, providerConfigured } from '@/lib/enrichment/provider-registry'
import { scoreProviderPersonWithIntent, intentSignalsForPerson } from '@/lib/enrichment/buyer-intent-match'
import type { ProviderName, ProviderPerson, ProviderSearchQuery } from '@/lib/enrichment/providers/types'
import {
  loadDueSources,
  MAX_FAILURES_BEFORE_DISABLE,
} from '@/lib/job-discovery/ingest'
import { upsertDossier, upsertDossierFromUpworkJob, type OpportunityDossierRow } from './service'
import { signalsFromText, type DossierSignal } from './dossier'
import { isQualifiedIntent, type IntentLabel } from './intent'
import {
  isKeylessAdapter,
  loadQualifiedUpworkJobs,
  loadSourceHealth,
  qualifiedYieldFromHealth,
  opportunityDedupeKey,
  opportunityInputFromJob,
  opportunitySignalKey,
  resolveSourceAdapter,
  type SourceHealthRow,
} from './sources'

export interface DiscoveryProviderSummary {
  name: string
  /** True only for an adapter that needs no credential. None exists today. */
  keyless: boolean
  configured: boolean
  /** The adapter only reads public professional feeds. */
  publicFeed: boolean
  note: string
}

export const PROVIDER_REGISTRY: DiscoveryProviderSummary[] = [
  {
    name: 'prospeo',
    keyless: false,
    configured: providerConfigured('prospeo'),
    publicFeed: true,
    note: 'Public professional profiles. Requires PROSPEO_API_KEY.',
  },
  {
    name: 'snov',
    keyless: false,
    configured: providerConfigured('snov'),
    publicFeed: true,
    note: 'Public professional profiles. Requires SNOV_CLIENT_ID / SNOV_CLIENT_SECRET.',
  },
  {
    name: 'apollo',
    keyless: false,
    configured: false,
    publicFeed: true,
    note: 'Disabled by design — a non-dependency, never called.',
  },
]

export interface DiscoveryRunQuery {
  titles?: string[]
  seniority?: string[]
  countries?: string[]
  industries?: string[]
  page?: number
}

export interface DiscoveryRunInput {
  client: DbClient
  orgId: string
  provider: string
  query: DiscoveryRunQuery
  limit?: number
}

export interface DiscoveredPersonDossier {
  person: ProviderPerson
  dossier: OpportunityDossierRow
  score: number
  qualification: string
  reasons: string[]
  evidenceUrl: string | null
}

export interface DiscoveryRunResult {
  provider: string
  mode: 'live' | 'fixture'
  people: DiscoveredPersonDossier[]
  creditsUsed: number
  reason?: string
}

const PERMITTED_PROVIDERS: readonly ProviderName[] = ['prospeo', 'snov']

export async function runPermittedDiscoveryRun(input: DiscoveryRunInput): Promise<DiscoveryRunResult> {
  const { client, orgId, provider } = input
  const limit = Math.max(1, Math.min(input.limit ?? 25, 50))

  if (!PERMITTED_PROVIDERS.includes(provider as ProviderName)) {
    return { provider, mode: 'fixture', people: [], creditsUsed: 0, reason: `${provider} is not a permitted public discovery adapter` }
  }
  if (provider === 'apollo') {
    return { provider, mode: 'fixture', people: [], creditsUsed: 0, reason: 'apollo is disabled by design' }
  }
  if (!providerConfigured(provider as ProviderName)) {
    return { provider, mode: 'fixture', people: [], creditsUsed: 0, reason: `${provider} is not configured on the server` }
  }

  const query: ProviderSearchQuery = {
    titles: input.query.titles ?? [],
    seniority: input.query.seniority ?? [],
    countries: input.query.countries ?? [],
    companySize: [],
    industries: input.query.industries ?? [],
    excludeTitles: [],
    page: input.query.page ?? 1,
    perPage: limit,
  }

  const adapter = getProviderAdapter(provider as ProviderName, { organizationId: orgId })

  let page
  try {
    page = await adapter.search(query, AbortSignal.timeout(15000))
  } catch (error) {
    return {
      provider,
      mode: 'fixture',
      people: [],
      creditsUsed: 0,
      reason: error instanceof Error ? error.message : String(error),
    }
  }

  const now = new Date().toISOString()
  const searchLike = {
    titles: query.titles,
    seniority: query.seniority,
    countries: query.countries,
    industries: query.industries,
  }

  const people: DiscoveredPersonDossier[] = []
  for (const person of page.people.slice(0, limit)) {
    const scored = scoreProviderPersonWithIntent(person, searchLike)
    const intent = intentSignalsForPerson(person)
    const signals: DossierSignal[] = [...signalsFromText(`${person.title} ${person.company} ${person.companyDomain}`)]
    if (intent.intent.explicitAsk || intent.intent.seekingVendor) {
      signals.push({ topic: 'buyer_request', polarity: 'positive', strength: 'strong', evidence: 'source states a request or vendor search' })
    }
    if (intent.person.isRecruiter) {
      signals.push({ topic: 'authority', polarity: 'negative', strength: 'strong', evidence: 'recruiter/hiring role, not a buyer' })
    }

    const evidence = [
      {
        text: `${person.displayName} — ${person.title} at ${person.company}`,
        source: provider,
        observedAt: now,
        topic: 'profile',
        polarity: 'positive' as const,
      },
      {
        text: person.linkedinUrl,
        source: provider,
        observedAt: now,
        topic: 'profile_url',
        polarity: 'neutral' as const,
      },
    ]

    const dossier = await upsertDossier(client, orgId, {
      company: person.company,
      title: `${person.title} · ${person.company}`,
      domain: person.companyDomain,
      companyDomain: person.companyDomain,
      // A provider contact is a research row, not a demand signal.
      intent: null,
      context: {
        provider,
        providerPersonId: person.providerPersonId,
        linkedinUrl: person.linkedinUrl,
        city: person.city,
        country: person.country,
        search: searchLike,
      },
      signals,
      evidence,
      decisionMakers: [
        { name: person.displayName, title: person.title, role: null, evidence: person.linkedinUrl },
      ],
      risks: intent.person.isRecruiter
        ? [{ topic: 'authority', detail: 'Recruiter/hiring role, not a buyer', severity: 'HIGH' as const }]
        : [],
      serviceFit: {
        score: scored.score,
        level: scored.qualification.qualification,
        reasons: scored.reasons,
        capabilities: [],
      },
      value: { amount: null, currency: null, basis: 'UNKNOWN', note: null },
      source: 'discovery',
      sourceRef: person.providerPersonId,
      signalKey: `${provider}:${person.providerPersonId}`,
    })

    people.push({
      person,
      dossier,
      score: scored.score,
      qualification: scored.qualification.qualification,
      reasons: scored.reasons,
      evidenceUrl: person.linkedinUrl,
    })
  }

  return { provider, mode: 'live', people, creditsUsed: page.creditsUsed }
}

// ── Keyless opportunity discovery ───────────────────────────────────────────
//
// This run reads the same `job_sources` rows the scheduled job feed uses, but
// turns every parsed row into an opportunity dossier instead of a job listing.
// It writes its own `ingestion_runs` / `source_snapshots` rows so source health
// stays observable, and it never invents records: an unreachable source is a
// failed summary, not a fabricated fixture.

const OP_LOCK_KEY = 'opportunity-discovery'
const OP_LOCK_TTL_MS = 5 * 60 * 1000

export interface OpportunityRunOptions {
  sourceIds?: string[]
  maxSources?: number
  timeoutMs?: number
  /** Re-read sources regardless of their polling interval. */
  force?: boolean
  fetchFn?: typeof fetch
  now?: Date
  /** Also project qualified Upwork jobs into dossiers (opt-in). */
  includeUpwork?: boolean
  upworkLimit?: number
}

export interface OpportunitySourceSummary {
  sourceId: string
  status: 'ok' | 'failed'
  found: number
  dossiersCreated: number
  dossiersUpdated: number
  /** Purchasing or partner-channel rows created/updated this run. */
  qualified: number
  intents: Record<IntentLabel, number>
  cursor: string | null
  keyless: boolean
  error?: string
}

export interface UpworkDiscoverySummary {
  considered: number
  dossiersCreated: number
  dossiersUpdated: number
  error?: string
}

export interface OpportunityDiscoveryResult {
  ok: boolean
  locked?: boolean
  mode: 'live' | 'fixture'
  summaries: OpportunitySourceSummary[]
  dossiersCreated: number
  dossiersUpdated: number
  /** Purchasing or partner-channel rows this run: the qualified subset of `found`. */
  qualified: number
  intents: Record<IntentLabel, number>
  /** Real stored conversions / dossiers across every source; null when no dossier exists. */
  qualifiedYield: number | null
  upwork: UpworkDiscoverySummary | null
  health: SourceHealthRow[]
}

interface SourceRow {
  id: string
  name: string
  kind: string
  config: Record<string, unknown>
  cursor: string | null
  interval_secs: number
}

const INTENT_LABELS: readonly IntentLabel[] = [
  'purchasing_intent',
  'hiring',
  'strategic_hypothesis',
  'partner_channel',
]

function emptyIntents(): Record<IntentLabel, number> {
  return { purchasing_intent: 0, hiring: 0, strategic_hypothesis: 0, partner_channel: 0 }
}

async function acquireOpportunityLock(db: DbClient, now: Date): Promise<boolean> {
  const expires = new Date(now.getTime() + OP_LOCK_TTL_MS)
  await db.raw!('delete from job_discovery_locks where lock_key = ? and expires_at < ?', [OP_LOCK_KEY, now])
  const result = await db.raw!(
    'insert into job_discovery_locks (lock_key, acquired_at, expires_at) values (?, ?, ?) on conflict (lock_key) do nothing returning lock_key',
    [OP_LOCK_KEY, now, expires],
  )
  return Array.isArray(result.data) && result.data.length > 0
}

async function releaseOpportunityLock(db: DbClient): Promise<void> {
  await db.raw!('delete from job_discovery_locks where lock_key = ?', [OP_LOCK_KEY])
}

async function insertOpportunityRun(db: DbClient, sourceId: string, now: Date): Promise<string> {
  const result = await db.raw!<{ id: string }[]>(
    `insert into ingestion_runs (source_id, started_at, status) values (?, ?, 'running') returning id`,
    [sourceId, now],
  )
  if (result.error) throw new Error(result.error.message)
  const id = result.data?.[0]?.id
  if (!id) throw new Error(`Could not start ingestion run for ${sourceId}`)
  return id
}

/**
 * One source: fetch, classify every row, upsert one dossier each. Created vs
 * updated is decided against a pre-loaded set of this org's dedupe keys — the
 * upsert itself is idempotent, the counters are for observability only.
 */
async function runOpportunitySource(
  db: DbClient,
  orgId: string,
  source: SourceRow,
  options: OpportunityRunOptions,
  knownKeys: Set<string>,
  now: Date,
): Promise<OpportunitySourceSummary> {
    const base: OpportunitySourceSummary = {
    sourceId: source.id,
    status: 'ok',
    found: 0,
    dossiersCreated: 0,
    dossiersUpdated: 0,
    qualified: 0,
    intents: emptyIntents(),
    cursor: source.cursor,
    keyless: isKeylessAdapter(String(source.config.adapter ?? source.id)),
  }

  let runId: string
  try {
    runId = await insertOpportunityRun(db, source.id, now)
  } catch (err) {
    return { ...base, status: 'failed', error: err instanceof Error ? err.message : String(err) }
  }

  try {
    const adapter = resolveSourceAdapter(source)
    const configuredTimeout = Number(source.config.timeout_ms)
    const result = await adapter({
      config: source.config,
      cursor: source.cursor,
      timeoutMs: Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : (options.timeoutMs ?? 8000),
      fetchFn: options.fetchFn ?? fetch,
    })

    for (const job of result.jobs) {
      if (!job.sourceJobId || !job.title) continue
      const input = opportunityInputFromJob(job, source, now)
      const meta = input.context?.discovery as { companyDomain?: string | null } | undefined
      const key = opportunityDedupeKey(
        job.company,
        opportunitySignalKey(source.id, job),
        meta?.companyDomain ?? null,
      )
      const isNew = !knownKeys.has(key)
      // Throws on a real write failure; the run is marked failed below.
      await upsertDossier(db, orgId, input)
      if (isNew) {
        knownKeys.add(key)
        base.dossiersCreated += 1
      } else {
        base.dossiersUpdated += 1
      }
      const discovery = input.context?.discovery as { intent?: { classification?: IntentLabel } } | undefined
      const intent = discovery?.intent?.classification
      if (intent) {
        base.intents[intent] += 1
        if (isQualifiedIntent(intent)) base.qualified += 1
      }
    }

    await db.raw!(
      `update ingestion_runs
       set finished_at = ?, status = ?, jobs_found = ?, jobs_inserted = 0, jobs_updated = 0,
           metadata = ?
       where id = ?`,
      [
        new Date(),
        'ok',
        result.jobs.length,
        JSON.stringify({
          kind: 'opportunity_discovery',
          dossiers_created: base.dossiersCreated,
          dossiers_updated: base.dossiersUpdated,
          intents: base.intents,
        }),
        runId,
      ],
    )
    await db.raw!(
      `insert into source_snapshots (ingestion_run_id, source_id, url, http_status, etag, last_modified, content_hash)
       values (?, ?, ?, ?, ?, ?, ?)`,
      [runId, source.id, result.snapshot.url, result.snapshot.httpStatus, result.snapshot.etag ?? null, result.snapshot.lastModified ?? null, result.snapshot.contentHash],
    )
    await db.raw!(
      `update job_sources
       set last_run_at = ?, last_ok_at = ?, cursor = ?, last_error = null, consecutive_failures = 0, updated_at = ?
       where id = ?`,
      [new Date(), new Date(), result.cursor, new Date(), source.id],
    )
    return { ...base, found: result.jobs.length, cursor: result.cursor }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown discovery failure'
    await db.raw!(
      `update ingestion_runs
       set finished_at = ?, status = 'failed', error = ?, metadata = ?
       where id = ?`,
      [new Date(), message, JSON.stringify({ kind: 'opportunity_discovery' }), runId],
    )
    const failure = await db.raw!<{ consecutive_failures: number; enabled: boolean }[]>(
      `update job_sources
       set last_run_at = ?, last_error = ?, consecutive_failures = consecutive_failures + 1,
           enabled = case when consecutive_failures + 1 >= ${MAX_FAILURES_BEFORE_DISABLE} then false else enabled end,
           updated_at = ?
       where id = ?
       returning consecutive_failures, enabled`,
      [new Date(), message, new Date(), source.id],
    )
    const state = failure.data?.[0]
    return {
      ...base,
      status: 'failed',
      error: state?.enabled === false ? `${message} (source auto-disabled after repeated failures)` : message,
    }
  }
}

/**
 * Opt-in Upwork projection, exposed behind the discover route rather than the
 * save path. Only score/verdict-qualified, non-archived jobs are considered,
 * and the dossier dedupe key makes repeats free.
 */
async function runUpworkDossiers(
  db: DbClient,
  orgId: string,
  limit: number,
  knownKeys: Set<string>,
): Promise<UpworkDiscoverySummary> {
  try {
    const jobs = await loadQualifiedUpworkJobs(db, orgId, limit)
    let created = 0
    let updated = 0
    for (const job of jobs) {
      const fields = (job.extractedFields ?? {}) as Record<string, unknown>
      const companyDomain = typeof fields.companyDomain === 'string' ? fields.companyDomain : null
      const key = opportunityDedupeKey(job.clientName ?? 'Unknown Upwork client', `job:${job.id}`, companyDomain)
      const isNew = !knownKeys.has(key)
      await upsertDossierFromUpworkJob(db, orgId, job)
      if (isNew) {
        knownKeys.add(key)
        created += 1
      } else {
        updated += 1
      }
    }
    return { considered: jobs.length, dossiersCreated: created, dossiersUpdated: updated }
  } catch (err) {
    return { considered: 0, dossiersCreated: 0, dossiersUpdated: 0, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function runOpportunityDiscovery(
  db: DbClient,
  orgId: string,
  options: OpportunityRunOptions = {},
): Promise<OpportunityDiscoveryResult> {
  const now = options.now ?? new Date()
  if (!(await acquireOpportunityLock(db, now))) {
    return { ok: false, locked: true, mode: 'fixture', summaries: [], dossiersCreated: 0, dossiersUpdated: 0, qualified: 0, intents: emptyIntents(), qualifiedYield: null, upwork: null, health: [] }
  }
  try {
    const sources: SourceRow[] = await loadDueSources(
      db,
      options.sourceIds,
      options.maxSources ?? 4,
      now,
      options.force === true,
    )
    const existing = await db.raw!<{ dedupe_key: string }[]>(
      'select dedupe_key from opportunity_dossiers where organization_id = ?',
      [orgId],
    )
    if (existing.error) throw new Error(existing.error.message)
    const knownKeys = new Set((existing.data ?? []).map((row) => row.dedupe_key))

    const summaries: OpportunitySourceSummary[] = []
    for (const source of sources) {
      summaries.push(await runOpportunitySource(db, orgId, source, options, knownKeys, now))
    }

    let upwork: UpworkDiscoverySummary | null = null
    if (options.includeUpwork) {
      upwork = await runUpworkDossiers(db, orgId, options.upworkLimit ?? 25, knownKeys)
    }

    // Bound history growth, mirroring the job-feed worker.
    await db.raw!('delete from source_snapshots where captured_at < ?', [new Date(now.getTime() - 30 * 86_400_000)])
    await db.raw!('delete from ingestion_runs where started_at < ?', [new Date(now.getTime() - 90 * 86_400_000)])

    const intents = emptyIntents()
    let dossiersCreated = 0
    let dossiersUpdated = 0
    let qualified = 0
    for (const summary of summaries) {
      dossiersCreated += summary.dossiersCreated
      dossiersUpdated += summary.dossiersUpdated
      qualified += summary.qualified
      for (const label of INTENT_LABELS) intents[label] += summary.intents[label]
    }

    const health = await loadSourceHealth(db, orgId)
    // No source row means nothing was attempted; that is the only "empty" mode
    // and it carries no synthetic records.
    return {
      ok: true,
      mode: summaries.length > 0 ? 'live' : 'fixture',
      summaries,
      dossiersCreated,
      dossiersUpdated,
      qualified,
      intents,
      qualifiedYield: qualifiedYieldFromHealth(health),
      upwork,
      health,
    }
  } finally {
    await releaseOpportunityLock(db)
  }
}
