/**
 * Live-DB schema contract for the V10 / V10.1 / V10.2 release tables.
 *
 * Repository-only checks (RLS policy text, ledger shape) live in
 * tests/qa-relay-release-readiness.test.ts. This file asserts the contract
 * against a REAL database: the canonical tables exist, have RLS enabled, carry
 * the expected columns, and are covered by org-scoped policies.
 *
 * Opt-in and read-only. It connects to, in order:
 *   RELAY_SCHEMA_CONTRACT_DATABASE_URL, SERVICE_DATABASE_URL, DATABASE_URL
 * and skips when none is set, when the URL looks like production, or when the
 * target is unreachable. Never run it against relay_prod_final.
 *
 *   # certify a rehearsal database
 *   RELAY_SCHEMA_CONTRACT_DATABASE_URL=postgres://mac@127.0.0.1:5433/relay_v103_rehearsal_empty \
 *     npx vitest run tests/qa-relay-migration-schema-contract.test.ts
 */
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

const RAW_URL =
  process.env.RELAY_SCHEMA_CONTRACT_DATABASE_URL ??
  process.env.SERVICE_DATABASE_URL ??
  process.env.DATABASE_URL
const PRODUCTION_LIKE = /aivencloud|relay_prod/i

// The canonical, org-scoped tables the release adds. `training_curriculum_days`
// and `training_curriculum_exercises` reach their tenant through the parent
// curriculum, so they intentionally have no organization_id column.
const CANONICAL_TABLES: Record<string, string[]> = {
  companies: ['id', 'organization_id', 'name', 'company_key', 'domain', 'first_seen', 'last_seen'],
  company_knowledge_entries: [
    'id', 'organization_id', 'key', 'category', 'title', 'body', 'source', 'status',
    'supersedes_id', 'version', 'approved_by', 'approved_at', 'expires_at', 'created_by',
    'created_at', 'updated_at',
  ],
  company_knowledge_revisions: [
    'id', 'organization_id', 'entry_id', 'version', 'title', 'body', 'source',
    'change_note', 'changed_by', 'created_at',
  ],
  opportunity_dossiers: [
    'id', 'organization_id', 'dedupe_key', 'source', 'source_ref', 'company_name',
    'domain', 'title', 'context', 'signals', 'evidence', 'service_fit',
    'decision_makers', 'risks', 'contradictions', 'urgency', 'potential_value',
    'potential_value_basis', 'recommended_action', 'confidence', 'status',
    'converted_lead_id', 'freshness', 'intent', 'intent_reasons', 'archive_reason',
    'rejected_at', 'rejected_reason', 'employment_signal', 'company_domain',
    'created_at', 'updated_at',
  ],
  decision_history: [
    'id', 'organization_id', 'subject_type', 'subject_id', 'decision', 'rationale',
    'evidence', 'source', 'actor_rep_id', 'created_at',
  ],
  recommendation_feedback: [
    'id', 'organization_id', 'subject_type', 'subject_id', 'recommendation_key',
    'state', 'before', 'after', 'note', 'actor_rep_id', 'created_at',
  ],
  preference_updates: [
    'id', 'organization_id', 'rep_id', 'preference_key', 'previous_value', 'new_value',
    'reason', 'source', 'reversible', 'reverted_at', 'created_at',
  ],
  relay_daily_digest: ['id', 'organization_id', 'digest_date', 'payload', 'created_at'],
  training_curricula: [
    'id', 'organization_id', 'key', 'version', 'status', 'title', 'summary',
    'published_at', 'published_by', 'created_by', 'created_at', 'updated_at',
  ],
  training_curriculum_days: [
    'id', 'curriculum_id', 'day', 'title', 'summary', 'skills', 'duration_minutes', 'position',
  ],
  training_curriculum_exercises: [
    'id', 'curriculum_id', 'day_id', 'kind', 'prompt', 'expected_points', 'rubric',
    'position', 'status',
  ],
  relay_executive_briefs: ['id', 'organization_id', 'brief_date', 'payload', 'created_at'],
  // Counter table keyed by (organization_id, usage_date): no surrogate id.
  relay_ai_usage: ['organization_id', 'usage_date', 'calls', 'cents', 'created_at', 'updated_at'],
  relay_ideal_customer_profiles: [
    'id', 'organization_id', 'name', 'min_score', 'must_have', 'nice_to_have',
    'negative', 'enabled', 'created_at', 'updated_at',
  ],
  sender_confirmations: [
    'id', 'organization_id', 'lead_id', 'message_id', 'action', 'evidence', 'note',
    'actor_rep_id', 'created_at',
  ],
}

/** Columns the release adds to pre-existing tables. */
const CANONICAL_COLUMNS: Record<string, string[]> = {
  client_contracts: [
    'organization_id', 'lead_id', 'owner_rep_id', 'profile_id', 'client_name',
    'project_title', 'job_description', 'status', 'budget_type', 'budget_currency',
    'budget_earned', 'hourly_rate', 'hours_worked', 'my_role', 'acquisition_source',
    'source_kind', 'is_ongoing', 'collected_amount', 'collected_currency',
    'collected_at', 'client_rating', 'client_feedback', 'evidence_note', 'tags',
    'recorded_at', 'recorded_by', 'project_start_date', 'project_end_date',
  ],
  outcomes: ['organization_id', 'lead_id', 'stage', 'occurred_at'],
  messages: [
    'organization_id', 'sender_profile_id', 'sender_attribution_status',
    'sender_confirmed_at', 'sender_confirmed_by', 'thread_status', 'direction',
    'idempotency_key', 'send_disposition', 'reject_reasons', 'strategy', 'angle',
    'cta_type', 'original_draft', 'revenue_identity_id',
  ],
  training_progress: [
    'organization_id', 'rep_id', 'exercise_id', 'curriculum_version',
    'curriculum_exercise_id', 'status', 'score', 'answer', 'feedback',
    'reviewed_by', 'completed_at',
  ],
  content_research_runs: [
    'organization_id', 'persona_id', 'subject_type', 'subject_id', 'profession',
    'query', 'stages', 'findings', 'sources', 'status', 'error', 'ai_calls',
    'budget_cents', 'cancel_requested', 'completed_at',
  ],
}

let pool: pg.Pool | null = null
if (RAW_URL && !PRODUCTION_LIKE.test(RAW_URL)) {
  const candidate = new pg.Pool({
    connectionString: RAW_URL,
    max: 1,
    connectionTimeoutMillis: 5000,
  })
  try {
    await candidate.query('select 1')
    pool = candidate
  } catch {
    await candidate.end().catch(() => {})
  }
}

const OUTCOME_STAGES = [
  'won', 'qualified_opportunity', 'meeting', 'proposal', 'positive_commercial_reply',
  'connection_accepted', 'no_response', 'negative', 'lost', 'deferred',
  'do_not_contact', 'replied', 'read', 'check', 'slice', 'close', 'standing',
]

describe.skipIf(!pool)('V10/V10.1 live schema contract', () => {
  afterAll(async () => {
    await pool?.end().catch(() => {})
  })

  it('connects to a non-production database', () => {
    expect(pool).not.toBeNull()
    expect(RAW_URL).not.toMatch(PRODUCTION_LIKE)
  })

  it('has a populated migration ledger', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(
      'select count(*)::int as n from supabase_migrations.schema_migrations',
    )
    expect(rows[0].n).toBeGreaterThan(0)
  })

  for (const [table, columns] of Object.entries(CANONICAL_TABLES)) {
    it(`${table} exists with RLS and the canonical columns`, async () => {
      const db = pool as pg.Pool
      const tableRow = (
        await db.query(
          `select c.relrowsecurity as rls
             from pg_tables t
             join pg_class c on c.relname = t.tablename and c.relnamespace = 'public'::regnamespace
            where t.schemaname = 'public' and t.tablename = $1`,
          [table],
        )
      ).rows[0]
      expect(tableRow, `${table} is missing`).toBeTruthy()
      expect(tableRow.rls, `${table} has RLS disabled`).toBe(true)

      const colRows = (
        await db.query(
          `select column_name from information_schema.columns
            where table_schema = 'public' and table_name = $1`,
          [table],
        )
      ).rows
      const present = new Set(colRows.map((r: { column_name: string }) => r.column_name))
      const missing = columns.filter((column) => !present.has(column))
      expect(missing, `${table} is missing columns: ${missing.join(', ')}`).toEqual([])
    })

    it(`${table} has an org-scoped select policy`, async () => {
      const db = pool as pg.Pool
      const { rows } = await db.query(
        `select qual, with_check from pg_policies
          where schemaname = 'public' and tablename = $1 and cmd = 'SELECT'`,
        [table],
      )
      expect(rows.length, `${table} has no SELECT policy`).toBeGreaterThan(0)
      const scoped = rows.some((row: { qual: string | null }) =>
        /organization_id|current_org_id\(\)/i.test(row.qual ?? ''),
      )
      expect(scoped, `${table} SELECT policy is not org-scoped`).toBe(true)
    })
  }

  for (const [table, columns] of Object.entries(CANONICAL_COLUMNS)) {
    it(`${table} carries the release columns`, async () => {
      const db = pool as pg.Pool
      const { rows } = await db.query(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = $1`,
        [table],
      )
      const present = new Set(rows.map((r: { column_name: string }) => r.column_name))
      const missing = columns.filter((column) => !present.has(column))
      expect(missing, `${table} is missing columns: ${missing.join(', ')}`).toEqual([])
    })
  }

  it('exposes the RLS helper functions the new policies depend on', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(
      `select proname from pg_proc where proname in (
         'current_org_id', 'current_rep_id', 'is_org_admin', 'is_org_admin_or_owner'
       ) order by proname`,
    )
    const names = rows.map((r: { proname: string }) => r.proname)
    expect(names).toEqual(
      ['current_org_id', 'current_rep_id', 'is_org_admin', 'is_org_admin_or_owner'].sort(),
    )
  })

  it('exposes the atomic AI-budget reservation RPC', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(
      `select pg_get_function_identity_arguments(oid) as args
         from pg_proc where proname = 'relay_ai_reserve'`,
    )
    expect(rows.length).toBe(1)
    for (const arg of ['p_org', 'p_cents', 'p_daily_calls', 'p_monthly_calls', 'p_daily_cents', 'p_monthly_cents']) {
      expect(rows[0].args).toContain(arg)
    }
  })

  it('widened the outcomes stage taxonomy without dropping legacy stages', async () => {
    const db = pool as pg.Pool
    const { rows } = await db.query(
      `select pg_get_constraintdef(oid) as def from pg_constraint
        where conname = 'outcomes_stage_check' and contype = 'check'`,
    )
    expect(rows.length).toBe(1)
    for (const stage of OUTCOME_STAGES) {
      expect(rows[0].def).toContain(`'${stage}'`)
    }
  })
})
