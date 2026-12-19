/**
 * Neon implementation of the canonical database contract.
 *
 * Two things make RLS work here, and both are load-bearing:
 *
 *  1. Identity travels in the `app.current_user_id` session GUC. The
 *     compatibility functions in the `auth` schema read it (falling back to
 *     `request.jwt.claims->>'sub'`), so every policy behaves exactly as it did
 *     under Supabase. The browser never supplies an organization id.
 *
 *  2. Reads set that GUC inside the same round trip, using a `LATERAL` join so
 *     Postgres must evaluate the `set_config` before the table scan — verified
 *     against a live RLS policy. Writes use a short transaction with
 *     `SET LOCAL` because their policies are evaluated during the target scan.
 *
 * Nothing here trusts a table name or column name from the browser: identifiers
 * are quoted and validated against `[A-Za-z_][A-Za-z0-9_]*`.
 */
import { Pool, types as neonTypes } from '@neondatabase/serverless'
import type { PoolClient } from '@neondatabase/serverless'
import type {
  CountStrategy,
  DbSingleResult,
  DbClient,
  DbQueryBuilder,
  DbResult,
  OrderOptions,
  SelectOptions,
  UpsertOptions,
} from './types'

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * A Neon/pg client that fails while connecting or idle emits an `error` event.
 * pg attaches its idle-client listener only after `connect()` resolves, so a
 * failure before that point has no listener and would surface as an
 * `uncaughtException`. Attach a pool-level listener: the query still rejects,
 * so callers see the failure, but the server keeps serving.
 */
const reportedPoolErrors = new Set<string>()

function logPoolError(label: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err)
  const key = `${label}:${message}`
  if (reportedPoolErrors.has(key)) return
  reportedPoolErrors.add(key)
  console.error(`[db] ${label} client error (degraded): ${message}`)
}

/** Wires pool-level error handling. Must be called before the pool is used. */
export function attachPoolErrorHandling(pool: Pool, label: string): Pool {
  pool.on('error', (err: unknown) => logPoolError(label, err))
  return pool
}

/** Query-level timing, off unless `RELAY_PERF_TRACE=1`. */
const TRACE_QUERIES = process.env.RELAY_PERF_TRACE === '1'

function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`Refusing to quote suspicious identifier: ${name}`)
  return `"${name}"`
}

/**
 * Every jsonb/json column in the schema, keyed `table.column`.
 *
 * The pg and Neon drivers serialize a JS array as a Postgres array literal
 * (`{a,b}`), which is not valid JSON — writing one to a jsonb column fails with
 * "invalid input syntax for type json". Callers that already `JSON.stringify`
 * (the store does) are unaffected; this is the safety net for every other
 * write path. Keyed by table because several names (`skills`, `technologies`,
 * `industries`, `detected_people`, …) are real array/scalar columns elsewhere.
 * Keep in sync with information_schema (data_type in json/jsonb).
 */
const JSONB_COLUMNS = new Set([
  'accountability_audit_log.detail', 'accountability_audit_log.new_value', 'accountability_audit_log.previous_value', 'action_events.metadata',
  'activity_log.metadata', 'captured_prospects.canonical_intelligence', 'captured_prospects.score_breakdown', 'content_evaluations.distribution_notes',
  'content_evaluations.quality_notes', 'content_idea_genomes.content_memory_overlap', 'content_opportunities.qualification', 'content_personas.onboarding_data',
  'content_personas.trend_interest_profile', 'content_profiles.experiences', 'content_profiles.expertise', 'content_profiles.field_confidence',
  'content_profiles.goals', 'content_profiles.opinions', 'content_profiles.projects', 'content_profiles.sources',
  'content_profiles.storytelling_tendencies', 'content_profiles.technologies', 'content_profiles.topics_avoided', 'content_profiles.topics_cared',
  'content_profiles.voice_samples', 'content_profiles.writing_characteristics', 'content_quick_captures.suggested_angles', 'content_research_runs.stages', 'content_research_runs.sources', 'content_research_runs.findings', 'content_taste_profiles.short_term',
  'content_taste_profiles.territory_affinity', 'conversation_states.commercial_state', 'conversation_states.composer_draft', 'conversation_states.memory',
  'csv_imports.details', 'daily_content_briefs.trend_snapshot', 'daily_content_ideas.quality_result', 'daily_growth_briefs.alternate_ideas',
  'daily_growth_briefs.quality_result', 'daily_growth_briefs.trend_snapshot', 'day_closes.completion_snapshot', 'email_delivery_events.payload',
  'email_mailboxes.metadata', 'email_mailboxes.secrets_ciphertext', 'email_sending_policies.suppression_rules', 'eval_runs.details',
  'help_requests.context', 'intelligence_sample_events.payload', 'intelligence_samples.capture_failures', 'intelligence_samples.client_replies',
  'intelligence_samples.evidence_ledger', 'intelligence_samples.extracted_identity', 'intelligence_samples.followup_drafts', 'intelligence_samples.human_edited_text',
  'intelligence_samples.human_feedback', 'intelligence_samples.model_raw_output', 'intelligence_samples.rejected_signals', 'intelligence_samples.reply_drafts',
  'intelligence_samples.resolved_decision', 'intelligence_samples.score_dimensions', 'intelligence_samples.screening_answers', 'intelligence_samples.sender_rankings',
  'intelligence_samples.source_facts', 'job_matches.breakdown', 'job_matches.evidence', 'job_sources.config',
  'jobs.attribution', 'jobs.eligibility', 'jobs.raw', 'jobs.verification_evidence',
  'saved_job_filters.filters',
  'application_documents.ats', 'application_documents.content', 'ingestion_runs.metadata',
  'leads.canonical_intelligence', 'leads.evidence_ledger', 'leads.extraction_completeness',
  'leads.extraction_profile', 'leads.inbound_raw', 'leads.raw_source_data', 'leads.remote_eligibility',
  'leads.score_breakdown', 'message_evaluations.dimensions', 'monthly_accountability_reviews.consistency_snapshot', 'monthly_accountability_reviews.execution_snapshot',
  'monthly_accountability_reviews.outcome_snapshot', 'monthly_accountability_reviews.quality_snapshot', 'notification_log.payload', 'notifications.metadata',
  'operational_jobs.payload', 'operational_jobs.result', 'organization_operating_policy.coverage_limits', 'organization_operating_policy.target_pack',
  'organization_operating_policy.warning_thresholds', 'organization_rulebooks.performance_weights', 'organization_rulebooks.signals', 'organization_rulebooks.sla_config',
  'organization_rulebooks.verdict_thresholds', 'organizations.holidays', 'organizations.settings', 'prepared_email_drafts.claim_safety',
  'prepared_email_drafts.research_brief', 'prepared_email_drafts.strategy', 'profile_enrichment_runs.audit', 'profile_enrichment_runs.decisions',
  'profile_enrichment_runs.profile_snapshot_before', 'profile_enrichment_runs.proposal', 'profile_enrichment_runs.relationship_counts_after', 'profile_enrichment_runs.relationship_counts_before',
  'profile_import_batches.metadata', 'profile_merge_log.counts_after', 'profile_merge_log.counts_before', 'profile_merge_log.identity_check',
  'profile_merge_log.merged_fields', 'profile_merge_log.reassigned_refs', 'profile_merge_log.removed_duplicates', 'profile_merge_log.source_snapshot',
  'profile_merge_log.target_snapshot_before', 'profile_opportunity_matches.matching_capabilities', 'profile_opportunity_matches.missing_capabilities', 'profile_opportunity_matches.relevant_proof',
  'profile_reviews.relevant_skills', 'profile_sources.detected_people', 'profile_sources.extraction_result', 'profiles.ai_context',
  'profiles.audience_client_fit', 'profiles.communication_style', 'profiles.differentiators', 'profiles.industries',
  'profiles.languages', 'profiles.positioning_by_channel', 'profiles.preferred_engagement_types', 'profiles.primary_skills', 'profiles.secondary_skills',
  'profiles.service_capabilities', 'profiles.specialties', 'profiles.technologies', 'relay_events.metadata',
  'relay_events.payload', 'relay_growth_drafts.post_plan', 'relay_growth_experiments.results', 'relay_reconciliation_v51_applications_backup.risks',
  'relay_reconciliation_v51_applications_backup.screening_answers', 'relay_reconciliation_v51_events_backup.metadata', 'relay_reconciliation_v51_jobs_backup.extracted_fields', 'relay_reconciliation_v51_jobs_backup.job_facts',
  'relay_reconciliation_v51_jobs_backup.location_restrictions', 'relay_reconciliation_v51_jobs_backup.profile_match', 'relay_reconciliation_v51_jobs_backup.score_breakdown', 'relay_reconciliation_v51_jobs_backup.skills',
  'relay_runs.context', 'relay_runs.metadata', 'relay_runs.result_snapshot', 'relay_runs.strategy_snapshot',
  'relay_v51_upwork_applications_backup.question_answers', 'relay_v51_upwork_applications_backup.risks', 'relay_v51_upwork_jobs_backup.extracted_fields', 'relay_v51_upwork_jobs_backup.job_facts',
  'relay_v51_upwork_jobs_backup.location_restrictions', 'relay_v51_upwork_jobs_backup.profile_match', 'relay_v51_upwork_jobs_backup.score_breakdown', 'relay_v51_upwork_jobs_backup.skills',
  'rep_day.carryover', 'rep_day.shortfall', 'revenue_identities.allowed_first_person_claims', 'revenue_identities.channel_rules',
  'revenue_identities.expertise', 'revenue_identities.industries', 'revenue_identities.preferred_opportunity_types', 'revenue_identities.skills',
  'revenue_identities.technologies', 'revenue_identities.voice_tone', 'reward_eligibility.reason_snapshot', 'reward_policies.criteria',
  'scoring_feedback.expected', 'scoring_feedback.observed', 'scoring_feedback.versions', 'scoring_labels.evidence_lines',
  'scoring_labels.observed', 'scoring_shadow_decisions.candidate_detail', 'scoring_shadow_decisions.features', 'scoring_shadow_decisions.routing_v1',
  'scoring_shadow_decisions.routing_v2', 'scoring_shadow_decisions.sales_thesis', 'style_cards.style_card', 'tailored_cvs.ats_dimensions',
  'tailored_cvs.base_resume_snapshot', 'tailored_cvs.tailored_resume', 'task_events.metadata', 'trend_items.metrics',
  'trend_sources.config', 'upwork_applications.risks', 'upwork_applications.screening_answers', 'upwork_jobs.extracted_fields',
  'upwork_jobs.job_facts', 'upwork_jobs.location_restrictions', 'upwork_jobs.profile_match', 'upwork_jobs.score_breakdown',
  'upwork_jobs.skills', 'upwork_proposal_versions.proof_refs', 'upwork_proposal_versions.screening_answers', 'voice_profiles.style_card',
  // Kept in sync with information_schema (data_type in json/jsonb); see the
  // audit that produced this list. Missing entries fail at runtime with
  // "invalid input syntax for type json" on insert/update.
  'execution_channels.identity_requirements', 'job_sync_requests.result', 'job_sync_requests.source_ids',
  'jobs.quality_reasons', 'jobs.requirements', 'master_resumes.content', 'prepared_jobs.assessment',
  'prepared_jobs.documents', 'relay_reconciliation_v51_applications_backup.question_answers',
  'relay_reconciliation_v51_jobs_backup.screening_questions', 'responsibility_handoffs.plan',
  'responsibility_handoffs.result', 'retention_runs.preview', 'retention_runs.result',
  'upwork_jobs.screening_questions',
  // Upwork Revenue OS (mission/upwork-revenue-os). Additive; keep in sync with
  // 20261226000000_upwork_revenue_os.sql.
  'upwork_os_captures.extracted_fields',
  'upwork_os_referrals.evidence',
  'upwork_os_profile_dossiers.skills', 'upwork_os_profile_dossiers.employment',
  'upwork_os_profile_dossiers.portfolio', 'upwork_os_profile_dossiers.positioning',
  'upwork_os_profile_dossiers.communication', 'upwork_os_profile_dossiers.sources',
  'upwork_os_profile_dossiers.missing',
  'upwork_os_profile_variants.skills',
  'upwork_os_conversations.agreed_requirements', 'upwork_os_conversations.unresolved_questions',
  'upwork_os_conversations.promises',
  'upwork_os_outcomes.milestones',
  // V21.1 competitor research (20261263000000_upwork_competitor_research.sql).
  'upwork_os_competitor_research.services', 'upwork_os_competitor_research.public_pricing',
  // Learning & release pass (mission/upwork-revenue-os).
  'upwork_os_learning_recommendations.evidence',
  // V20.5 versioned professional AI context.
  'profile_ai_context_versions.context', 'profile_ai_context_versions.source_evidence',
  'upwork_os_catalog_projects.skills', 'upwork_os_catalog_projects.tags',
  'upwork_os_catalog_projects.packages', 'upwork_os_catalog_projects.client_requirements',
  'upwork_os_catalog_projects.faqs', 'upwork_os_catalog_projects.evidence',
  'upwork_os_catalog_projects.missing',
  'upwork_os_lifecycle_recovery.provenance',
  // Growth V2 product workspace. jsonb columns must be sent as JSON strings.
  'growth_events.metadata', 'growth_snapshots.metrics',
  'growth_products.competitors', 'growth_products.goals', 'growth_products.channels',
  'growth_opportunities.evidence', 'growth_opportunities.execution_steps',
  'growth_daily_reports.summary',
])

/** Arrays/objects bound for a jsonb column must be sent as a JSON string. */
export function writeValue(table: string, column: string, value: unknown): unknown {
  if (!JSONB_COLUMNS.has(`${table}.${column}`)) return value
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

/**
 * Normalize a thrown driver error into the `DbError` the contract promises.
 * Postgres errors carry a `code` (42P01, 42703, ...); Neon wraps them in a plain
 * `Error`, so callers that branch on the code get it when the driver does.
 */
function toDbError(reason: unknown): { message: string; code?: string } {
  const err = reason as { message?: string; code?: string }
  const message = err?.message ?? String(reason)
  return typeof err?.code === 'string' ? { message, code: err.code } : { message }
}

const DATE_TYPE = 1082
const TIMESTAMP_TYPE = 1114
const TIMESTAMPTZ_TYPE = 1184

/**
 * The driver parses temporal columns into JS `Date` objects, while PostgREST
 * emits their text form. Returning the raw text keeps both providers
 * interchangeable and leaves DATE columns as plain `YYYY-MM-DD`.
 */
export function neonTypeParser(id: number, format?: 'text' | 'binary'): (value: string) => unknown {
  if (id === DATE_TYPE || id === TIMESTAMP_TYPE || id === TIMESTAMPTZ_TYPE) {
    return (value) => value
  }
  return neonTypes.getTypeParser(id, format)
}

/**
 * Translate a PostgREST select expression into SQL.
 *
 * PostgREST allows two things plain SQL does not:
 *
 *   - a JSON path alias: `alias:column->key` or `alias:column->>key`
 *   - a table embed: `alias:table(cols)`
 *
 * Embeds are not expressible in a single SELECT, so this only handles the JSON
 * path form and leaves the rest for the caller to resolve as a second read.
 */
function translateSelect(columns: string): string {
  return columns
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const colon = part.indexOf(':')
      if (colon < 0) return part

      const alias = part.slice(0, colon).trim()
      const expression = part.slice(colon + 1).trim()

      // `alias:table(cols)` is a table embed — not translatable here.
      const embed = /^([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(expression)
      if (embed) return part

      // `alias:column->key` / `alias:column->>key` — a JSON path.
      const json = /^([A-Za-z_][A-Za-z0-9_]*)\s*(->>?)\s*([A-Za-z_][A-Za-z0-9_]*)$/.exec(expression)
      if (json) {
        const [, column, , key] = json
        // `->` returns jsonb, `->>` returns text; PostgREST's text form is the
        // one that matters for the app's display fields.
        return `(${ident(column)}->>'${key.replace(/'/g, "''")}') AS ${ident(alias)}`
      }

      return part
    })
    .join(', ')
}

/**
 * Low-level executor: runs SQL with the caller's identity in scope.
 *
 * Reads set the identity inside the same round trip (a `LATERAL` join forces
 * Postgres to evaluate the `set_config` before the table scan), so no connection
 * is held between calls. Writes run in a short transaction with `SET LOCAL`,
 * because their RLS policies are evaluated during the target scan.
 */
export interface NeonExecutorApi {
  /** Single round trip for reads; identity is set via a LATERAL join. */
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<T[]>
  /** Transaction for writes; identity is set with SET LOCAL. */
  queryInWrite<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<T[]>
  /**
   * Run `fn` in ONE physical transaction on ONE connection, with the caller's
   * RLS identity set once (`SET LOCAL`). Optional because the Supabase adapter
   * has no equivalent; callers must fall back safely when it is absent.
   */
  transaction?<T>(fn: (executor: NeonExecutorApi) => Promise<T>): Promise<T>
}

type BoundConnection = PoolClient

/**
 * Executor bound to an already-checked-out connection inside a transaction.
 * It never issues BEGIN/COMMIT itself — the owner does.
 */
class BoundNeonExecutor implements NeonExecutorApi {
  constructor(
    private readonly client: BoundConnection,
    private readonly userId: string | null,
  ) {}

  async query<T>(text: string, values: unknown[] = []): Promise<T[]> {
    return this.run<T>(text, values)
  }

  async queryInWrite<T>(text: string, values: unknown[] = []): Promise<T[]> {
    return this.run<T>(text, values)
  }

  private async run<T>(text: string, values: unknown[]): Promise<T[]> {
    let n = 0
    const rewritten = text.replace(/\?/g, () => `$${++n}`)
    try {
      const res = await this.client.query(rewritten, values)
      return res.rows as T[]
    } catch (error) {
      throw new Error(`Neon query failed: ${(error as Error).message}\n${rewritten}`)
    }
  }
}

let pool: Pool | null = null
let servicePool: Pool | null = null

export function getNeonPool(): Pool {
  if (pool) return pool
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not configured for the Neon provider')
  pool = attachPoolErrorHandling(
    new Pool({
      connectionString: url,
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      types: { getTypeParser: (id, format) => neonTypeParser(id, format) },
    }),
    'neon',
  )
  return pool
}

/**
 * The service pool. Falls back to `DATABASE_URL`, but a deployment that points
 * `DATABASE_URL` at a least-privilege role (`relay_app`) must set
 * `SERVICE_DATABASE_URL` to the owner URL — the service client relies on the
 * owner's RLS bypass for scheduled jobs and signed callbacks.
 */
export function getNeonServicePool(): Pool {
  if (servicePool) return servicePool
  const url = process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not configured for the Neon provider')
  servicePool = attachPoolErrorHandling(
    new Pool({
      connectionString: url,
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      types: { getTypeParser: (id, format) => neonTypeParser(id, format) },
    }),
    'neon-service',
  )
  return servicePool
}

/** Closes the pools. Used by tests and graceful shutdown. */
export async function closeNeonPool(): Promise<void> {
  if (pool) await pool.end()
  if (servicePool) await servicePool.end()
  pool = null
  servicePool = null
}

export class NeonExecutorImpl implements NeonExecutorApi {
  readonly provider = 'neon' as const

  constructor(
    private readonly pool: Pool,
    private readonly userId: string | null,
  ) {}

  async query<T>(text: string, values: unknown[] = []): Promise<T[]> {
    // The RLS identity must be set before the statement's plan is built. A
    // LATERAL set_config can be evaluated before the GUC is set for some plans,
    // which silently returns zero rows; a transaction with SET LOCAL is the
    // only reliable ordering. The connection is held for the read only.
    let n = 0
    const rewritten = text.replace(/\?/g, () => `$${++n}`)
    const client = await this.pool.connect()
    const started = TRACE_QUERIES ? performance.now() : 0
    try {
      await client.query('BEGIN')
      if (this.userId) {
        await client.query('SELECT set_config($1, $2, true)', ['app.current_user_id', this.userId])
      }
      let res
      try {
        res = await client.query(rewritten, values)
      } catch (error) {
        // Include the statement: a placeholder or quoting defect is otherwise
        // invisible behind Postgres' terse position marker.
        throw new Error(`Neon query failed: ${(error as Error).message}\n${rewritten}`)
      }
      await client.query('COMMIT')
      if (TRACE_QUERIES) {
        console.log(`[sql] ${Math.round(performance.now() - started)}ms ${rewritten.slice(0, 160)}`)
      }
      return res.rows as T[]
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally {
      client.release()
    }
  }

  async queryInWrite<T>(text: string, values: unknown[] = []): Promise<T[]> {
    let n = 0
    const inner = text.replace(/\?/g, () => `$${++n}`)
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      if (this.userId) {
        await client.query('SELECT set_config($1, $2, true)', ['app.current_user_id', this.userId])
      }
      let res
      try {
        res = await client.query(inner, values)
      } catch (error) {
        throw new Error(`Neon write failed: ${(error as Error).message}\n${inner}`)
      }
      await client.query('COMMIT')
      return res.rows as T[]
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally {
      client.release()
    }
  }

  async transaction<T>(fn: (executor: NeonExecutorApi) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      if (this.userId) {
        await client.query('SELECT set_config($1, $2, true)', ['app.current_user_id', this.userId])
      }
      const bound = new BoundNeonExecutor(client, this.userId)
      const result = await fn(bound)
      await client.query('COMMIT')
      return result
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally {
      client.release()
    }
  }
}

/**
 * Opens a Neon session bound to one authenticated user. Prefer
 * `new NeonDbClient(pool, userId)` for request-scoped use; this helper exists
 * for callers that want to wrap a whole unit of work in one connection.
 */
export async function withNeonSession<T>(
  userId: string,
  fn: (executor: NeonExecutorApi) => Promise<T>,
): Promise<T> {
  return fn(new NeonExecutorImpl(getNeonPool(), userId))
}

// ---------------------------------------------------------------------------
// PostgREST `or` filter strings
// ---------------------------------------------------------------------------

function splitTopLevel(input: string, sep = ','): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === sep && depth === 0) {
      out.push(input.slice(start, i))
      start = i + 1
    }
  }
  out.push(input.slice(start))
  return out.map((s) => s.trim()).filter(Boolean)
}

/**
 * Translates a PostgREST `or` filter string into SQL. Supports the operators
 * the app uses: eq, neq, gt, gte, lt, lte, like, ilike, is, in, cs, cd, and
 * `and(...)`/`or(...)` groups. Returns the SQL fragment and its params in order.
 */
function parseFilterString(filter: string, joiner = 'OR'): { sql: string; params: unknown[] } {
  const params: unknown[] = []
  const parts = splitTopLevel(filter).map((part) => {
    const grouped = /^(and|or)\((.*)\)$/.exec(part)
    if (grouped) {
      // A group keeps its own joiner and contributes its params in place, so
      // the outer placeholder order stays aligned with the bound values.
      const inner = parseFilterString(grouped[2], grouped[1].toUpperCase())
      params.push(...inner.params)
      return `(${inner.sql})`
    }
    const dot = part.indexOf('.')
    if (dot < 0) return part
    const column = part.slice(0, dot)
    const rest = part.slice(dot + 1)
    const opMatch = /^([a-zA-Z.]+)\.([\s\S]*)$/.exec(rest)
    const op = opMatch?.[1] ?? 'eq'
    const raw = opMatch?.[2] ?? ''
    const col = ident(column)
    const add = (v: unknown) => {
      params.push(v)
      return '?'
    }

    switch (op) {
      case 'eq':
        return `${col} = ${add(raw)}`
      case 'neq':
      case 'not.eq':
        return `${col} <> ${add(raw)}`
      case 'gt':
        return `${col} > ${add(raw)}`
      case 'gte':
        return `${col} >= ${add(raw)}`
      case 'lt':
        return `${col} < ${add(raw)}`
      case 'lte':
        return `${col} <= ${add(raw)}`
      case 'is': {
        if (raw === 'null') return `${col} IS NULL`
        if (raw === 'not.null') return `${col} IS NOT NULL`
        if (raw === 'true') return `${col} IS TRUE`
        if (raw === 'false') return `${col} IS FALSE`
        return `${col} = ${add(raw)}`
      }
      case 'not.is': {
        // PostgREST `col=not.is.null` — negated IS, not an equality against the
        // string 'null'.
        if (raw === 'null') return `${col} IS NOT NULL`
        if (raw === 'true') return `${col} IS NOT TRUE`
        if (raw === 'false') return `${col} IS NOT FALSE`
        return `${col} <> ${add(raw)}`
      }
      case 'like':
      case 'ilike':
        return `${col} ${op.toUpperCase()} ${add(raw.replace(/\*/g, '%'))}`
      case 'in': {
        const inner = raw.replace(/^\(|\)$/g, '')
        const vals = splitTopLevel(inner)
        return `${col} IN (${vals.map((v) => add(v)).join(', ')})`
      }
      case 'cs':
        return `${col} @> ${add(raw)}`
      case 'cd':
        return `${col} <@ ${add(raw)}`
      default:
        return `${col} = ${add(raw)}`
    }
  })
  return { sql: parts.join(` ${joiner} `), params }
}

// ---------------------------------------------------------------------------
// Query builder
// ---------------------------------------------------------------------------

type Op = 'select' | 'insert' | 'update' | 'upsert' | 'delete'

/**
 * Generic Postgres query builder. It emits `?` placeholders and leaves the
 * driver-specific rewriting and RLS identity to the executor, so the Neon and
 * standard-Postgres adapters share it.
 */
export class PostgresQueryBuilder<T = Record<string, unknown>> implements DbQueryBuilder<T> {
  private columns = '*'
  private count?: CountStrategy
  private filters: string[] = []
  private filterParams: unknown[] = []
  private orders: string[] = []
  private limitValue?: number
  private offsetValue?: number
  private op: Op = 'select'
  private values?: unknown
  private upsertOptions?: UpsertOptions
  private returningRows = false
  private lastCount: number | null = null
  private headValue = false

  constructor(
    private readonly executor: NeonExecutorApi,
    private readonly table: string,
  ) {
    // Table and column names are quoted, so anything that is not a plain
    // identifier is refused rather than silently mangled.
    if (!IDENT.test(table)) throw new Error(`Refusing to quote suspicious identifier: ${table}`)
  }

  private param(value: unknown): string {
    this.filterParams.push(value)
    return '?'
  }

  select(columns?: string, opts?: SelectOptions): DbQueryBuilder<T> {
    // PostgREST returns the written rows when `.select()` follows a write.
    if (this.op !== 'select') this.returningRows = true
    this.columns = translateSelect((columns ?? '*').trim() || '*')
    this.count = opts?.count
    this.headValue = opts?.head === true
    return this
  }
  eq(column: string, value: unknown) {
    this.filters.push(`${ident(column)} = ${this.param(value)}`)
    return this
  }
  neq(column: string, value: unknown) {
    this.filters.push(`${ident(column)} <> ${this.param(value)}`)
    return this
  }
  gt(column: string, value: unknown) {
    this.filters.push(`${ident(column)} > ${this.param(value)}`)
    return this
  }
  gte(column: string, value: unknown) {
    this.filters.push(`${ident(column)} >= ${this.param(value)}`)
    return this
  }
  lt(column: string, value: unknown) {
    this.filters.push(`${ident(column)} < ${this.param(value)}`)
    return this
  }
  lte(column: string, value: unknown) {
    this.filters.push(`${ident(column)} <= ${this.param(value)}`)
    return this
  }
  is(column: string, value: unknown) {
    if (value === null) this.filters.push(`${ident(column)} IS NULL`)
    else if (value === true) this.filters.push(`${ident(column)} IS TRUE`)
    else if (value === false) this.filters.push(`${ident(column)} IS FALSE`)
    else this.filters.push(`${ident(column)} = ${this.param(value)}`)
    return this
  }
  in(column: string, values: readonly unknown[]) {
    if (!values.length) {
      this.filters.push('FALSE')
      return this
    }
    this.filters.push(`${ident(column)} IN (${values.map((v) => this.param(v)).join(', ')})`)
    return this
  }
  contains(column: string, value: unknown) {
    this.filters.push(`${ident(column)} @> ${this.param(value)}`)
    return this
  }
  or(filter: string) {
    const parsed = parseFilterString(filter)
    this.filters.push(`(${parsed.sql})`)
    this.filterParams.push(...parsed.params)
    return this
  }
  not(column: string, op: string, value: unknown) {
    const col = ident(column)
    const negate = (fragment: string) => (op === 'is' ? `NOT (${fragment})` : `NOT (${fragment})`)
    if (op === 'is') {
      const frag = value === null ? `${col} IS NULL` : value === true ? `${col} IS TRUE` : value === false ? `${col} IS FALSE` : `${col} = ?`
      this.filters.push(negate(frag))
      if (value !== null && value !== true && value !== false) this.filterParams.push(value)
      return this
    }
    if (op === 'in' && Array.isArray(value)) {
      // The list must expand into individual parameters; binding the array as
      // one value produces `IN $1`, which Postgres rejects.
      if (!value.length) {
        this.filters.push('TRUE')
        return this
      }
      this.filters.push(`NOT (${col} IN (${value.map((v) => this.param(v)).join(', ')}))`)
      return this
    }
    const opMap: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'LIKE', ilike: 'ILIKE' }
    const frag = `${col} ${opMap[op] ?? op.toUpperCase()} ?`
    this.filters.push(negate(frag))
    this.filterParams.push(value)
    return this
  }
  filter(column: string, op: string, value: unknown) {
    const col = ident(column)
    const opMap: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'LIKE', ilike: 'ILIKE' }
    const frag = `${col} ${opMap[op] ?? op.toUpperCase()} ?`
    this.filters.push(frag)
    this.filterParams.push(value)
    return this
  }
  ilike(column: string, pattern: string) {
    this.filters.push(`${ident(column)} ILIKE ?`)
    this.filterParams.push(pattern)
    return this
  }
  like(column: string, pattern: string) {
    this.filters.push(`${ident(column)} LIKE ?`)
    this.filterParams.push(pattern)
    return this
  }
  match(filter: Record<string, unknown>) {
    for (const [column, value] of Object.entries(filter)) {
      this.filters.push(`${ident(column)} = ?`)
      this.filterParams.push(value)
    }
    return this
  }
  order(column: string, opts?: OrderOptions) {
    const dir = opts?.ascending === false ? 'DESC' : 'ASC'
    const nulls = opts?.nullsFirst === undefined ? '' : opts.nullsFirst ? ' NULLS FIRST' : ' NULLS LAST'
    this.orders.push(`${ident(column)} ${dir}${nulls}`)
    return this
  }
  limit(count: number) {
    this.limitValue = count
    return this
  }
  range(from: number, to: number) {
    this.offsetValue = from
    this.limitValue = to - from + 1
    return this
  }
  insert(values: unknown) {
    this.op = 'insert'
    this.values = values
    return this
  }
  update(values: unknown) {
    this.op = 'update'
    this.values = values
    return this
  }
  upsert(values: unknown, opts?: UpsertOptions) {
    this.op = 'upsert'
    this.values = values
    this.upsertOptions = opts
    return this
  }
  delete(_opts?: { count?: CountStrategy; returning?: boolean }) {
    this.op = 'delete'
    return this
  }

  /** PostgREST returns inserted/updated rows when the builder is followed by select(). */
  private wantsReturning(): boolean {
    return this.returningRows
  }

  async single(): Promise<DbSingleResult<T>> {
    let rows: T[]
    try {
      // PostgREST applies the query's own LIMIT before the object-shape check,
      // so `.limit(1).single()` returns one row rather than erroring on rows it
      // never asked for. Only impose limit(1) when the caller set none.
      if (this.limitValue === undefined) this.limit(1)
      rows = await this.run()
    } catch (err) {
      return { data: null, error: toDbError(err) }
    }
    if (rows.length === 0) return { data: null, error: { message: 'The result contains 0 rows' } }
    if (rows.length > 1) return { data: null, error: { message: 'The result contains more than 1 row' } }
    return { data: rows[0], error: null }
  }

  async maybeSingle(): Promise<DbSingleResult<T>> {
    let rows: T[]
    try {
      // Cap at 2 only when the caller left the limit open; an explicit
      // `.limit(1)` means "give me the first one", not "error if two exist".
      if (this.limitValue === undefined || this.limitValue > 2) this.limit(2)
      rows = await this.run()
    } catch (err) {
      return { data: null, error: toDbError(err) }
    }
    if (rows.length > 1) return { data: null, error: { message: 'The result contains more than 1 row' } }
    return { data: rows[0] ?? null, error: null }
  }

  then<TResult1 = DbResult<T[]>, TResult2 = never>(
    onfulfilled?: ((value: DbResult<T[]>) => TResult1 | PromiseLike<TResult1>) | null,
    _onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    const promise = this.run().then(
      (rows) => {
        const result: DbResult<T[]> = {
          data: rows,
          error: null,
          count: this.lastCount ?? null,
        }
        return onfulfilled ? onfulfilled(result) : (result as unknown as TResult1)
      },
      (reason) => {
        // PostgREST resolves a failed query with `{ data: null, error }`
        // rather than rejecting; the app's call sites check `.error`, so the
        // Neon adapter must not throw here. `await` supplies its own rejection
        // handler, so this branch must settle through `onfulfilled`.
        const failed: DbResult<T[]> = {
          data: null as unknown as T[],
          error: toDbError(reason),
          count: null,
        }
        if (onfulfilled) return onfulfilled(failed)
        return _onrejected ? _onrejected(reason) : (failed as unknown as TResult1)
      },
    )
    return promise as PromiseLike<TResult1 | TResult2>
  }

  private async run(): Promise<T[]> {
    const whereSql = this.filters.length ? ` WHERE ${this.filters.join(' AND ')}` : ''
    // ORDER BY / LIMIT / OFFSET are SELECT-only in PostgreSQL — an UPDATE or
    // DELETE carrying them is a syntax error. `.single()` sets limit(1), so a
    // write through the builder must not emit it; Postgres already returns
    // every matched row and single() still rejects more than one.
    const selectable = this.op === 'select'
    const orderSql = selectable && this.orders.length ? ` ORDER BY ${this.orders.join(', ')}` : ''
    const limitSql = selectable && this.limitValue !== undefined ? ` LIMIT ${this.limitValue}` : ''
    const offsetSql = selectable && this.offsetValue ? ` OFFSET ${this.offsetValue}` : ''
    const returningSql = this.wantsReturning() ? ' RETURNING *' : ''
    const headOnly = this.headValue === true

    // Params are collected in the order the `?` placeholders appear.
    const params: unknown[] = []
    let sql: string

    const pushFilterParams = () => params.push(...this.filterParams)

    switch (this.op) {
      case 'select':
        sql = `SELECT ${this.columns} FROM ${ident(this.table)}${whereSql}${orderSql}${limitSql}${offsetSql}`
        pushFilterParams()
        break

      case 'insert': {
        const rows = Array.isArray(this.values) ? this.values : [this.values]
        if (!rows.length || typeof rows[0] !== 'object') throw new Error('insert() requires an object or array')
        const cols = Object.keys(rows[0] as object)
        const tuples = rows.map((r) => {
          const obj = r as Record<string, unknown>
          params.push(...cols.map((c) => writeValue(this.table, c, obj[c])))
          return `(${cols.map(() => '?').join(', ')})`
        })
        sql = `INSERT INTO ${ident(this.table)} (${cols.map(ident).join(', ')}) VALUES ${tuples.join(', ')}${returningSql}`
        break
      }

      case 'update': {
        const row = this.values
        if (!row || typeof row !== 'object') throw new Error('update() requires an object')
        const rowObj = row as Record<string, unknown>
        const cols = Object.keys(rowObj)
        params.push(...cols.map((c) => writeValue(this.table, c, rowObj[c])))
        sql = `UPDATE ${ident(this.table)} SET ${cols.map((c) => `${ident(c)} = ?`).join(', ')}${whereSql}${orderSql}${limitSql}${offsetSql}${returningSql}`
        pushFilterParams()
        break
      }

      case 'upsert': {
        const rows = Array.isArray(this.values) ? this.values : [this.values]
        if (!rows.length || typeof rows[0] !== 'object') throw new Error('upsert() requires an object or array')
        const cols = Object.keys(rows[0] as object)
        const tuples = rows.map((r) => {
          const obj = r as Record<string, unknown>
          params.push(...cols.map((c) => writeValue(this.table, c, obj[c])))
          return `(${cols.map(() => '?').join(', ')})`
        })
        let conflictSql = ''
        const conflict = this.upsertOptions?.onConflict
        if (this.upsertOptions?.ignoreDuplicates) conflictSql = ' ON CONFLICT DO NOTHING'
        else if (conflict) {
          const setSql = cols.map((c) => `${ident(c)} = EXCLUDED.${ident(c)}`).join(', ')
          conflictSql = ` ON CONFLICT (${conflict.split(',').map((c) => ident(c.trim())).join(', ')}) DO UPDATE SET ${setSql}`
        }
        sql = `INSERT INTO ${ident(this.table)} (${cols.map(ident).join(', ')}) VALUES ${tuples.join(', ')}${conflictSql}${returningSql}`
        break
      }

      case 'delete':
        sql = `DELETE FROM ${ident(this.table)}${whereSql}${orderSql}${limitSql}${offsetSql}${returningSql}`
        pushFilterParams()
        break
    }

    // The builder emits `?` placeholders; the executor rewrites them to `$n`
    // and prepends the identity GUC, so parameter order stays in one place.
    if (this.op === 'select') {
      if (headOnly) {
        // PostgREST `head: true` fetches no rows, only the count.
        if (this.count === 'exact') {
          const countSql = `SELECT count(*)::bigint AS c FROM ${ident(this.table)}${whereSql}`
          const counts = await this.executor.query<{ c: number }>(countSql, this.filterParams.slice())
          this.lastCount = Number(counts[0]?.c ?? 0)
        }
        return []
      }
      const rows = await this.executor.query<T>(sql, params)
      if (this.count === 'exact') {
        const countSql = `SELECT count(*)::bigint AS c FROM ${ident(this.table)}${whereSql}`
        const counts = await this.executor.query<{ c: number }>(countSql, this.filterParams.slice())
        this.lastCount = Number(counts[0]?.c ?? 0)
      }
      return rows
    }

    return this.executor.queryInWrite<T>(sql, params)
  }
}

export class NeonDbClient implements DbClient {
  readonly provider = 'neon' as const
  readonly inTransaction: boolean

  constructor(
    private readonly executor: NeonExecutorApi,
    private readonly userId: string | null,
    inTransaction = false,
  ) {
    this.inTransaction = inTransaction
  }

  from<T = Record<string, unknown>>(table: string): DbQueryBuilder<T> {
    return new PostgresQueryBuilder<T>(this.executor, table)
  }

  async rpc<T = any>(functionName: string, args: Record<string, unknown> = {}): Promise<DbResult<T>> {
    const keys = Object.keys(args)
    const values = keys.map((k) => args[k])
    // Named notation, never positional: the server binds $n in the order the
    // caller wrote the keys, so an omitted optional parameter silently shifted
    // every later argument into the wrong slot (record_prospect_extracted sent
    // its business date into p_source_event_id, collapsing a whole day of
    // captures into one). Named binding makes the call site self-describing.
    const params = keys.map((k, i) => `${ident(k)} => $${i + 1}`)
    const text = `SELECT * FROM ${ident(functionName)}(${params.join(', ')})`
    try {
      const rows = await this.executor.query(text, values)
      return { data: rows as T, error: null }
    } catch (err) {
      return { data: null as unknown as T, error: { message: err instanceof Error ? err.message : String(err) } }
    }
  }

  /**
   * Raw SQL for aggregates the PostgREST builder cannot express (COUNT FILTER,
   * BOOL_OR, GROUPING SETS). The executor rewrites `?` to `$n` and puts the RLS
   * identity in scope, so the statement is subject to the same policies.
   */
  raw<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<DbResult<T>> {
    return this.executor.query<T>(sql, params).then(
      (rows) => ({ data: rows as T, error: null }),
      (err: unknown) => ({ data: null as unknown as T, error: { message: err instanceof Error ? err.message : String(err) } }),
    )
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    if (!this.executor.transaction) {
      throw new Error('Transactions are not supported by this Neon executor')
    }
    return this.executor.transaction((bound) => fn(new NeonDbClient(bound, this.userId, true)))
  }
}

/** A Neon client bound to one authenticated user. */
export function neonDbClient(userId: string, pool: Pool = getNeonPool()): DbClient {
  return new NeonDbClient(new NeonExecutorImpl(pool, userId), userId)
}

/**
 * A Neon client with no identity in scope. The pooler connects as the branch
 * owner, which bypasses RLS — the service-role equivalent for scheduled jobs.
 */
export function neonServiceDbClient(pool: Pool = getNeonServicePool()): DbClient {
  return new NeonDbClient(new NeonExecutorImpl(pool, null), null)
}
