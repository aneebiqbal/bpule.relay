/**
 * Relay Brain service — bounded, reversible learning loop over existing data.
 *
 * Reads/writes only: decision_history, recommendation_feedback,
 * preference_updates, relay_daily_digest, plus read-only reuse of
 * content_research_runs. No AI, no model routing, no production writes.
 *
 * Invariants:
 *   - history is append-only (no delete; a revert appends a new row)
 *   - feedback never mutates a preference automatically
 *   - a preference value must be in an allowlisted key and a bounded range
 *   - weights are advisory only; see feedback.ts
 */

import { createHash } from 'node:crypto'
import type { DbClient } from '@/lib/db/types'
import {
  canTransition,
  isFeedbackState,
  type FeedbackState,
  type OutcomeRow,
} from './feedback'
import {
  buildDigest,
  computeStaleRecommendations,
  DAY_MS,
  DIGEST_WINDOW_DAYS,
  type DigestDecisionRow,
  type DigestFeedbackRow,
  type DigestPayload,
} from './digest'

// ── Contracts ────────────────────────────────────────────────────────────────

export const DECISION_SUBJECT_TYPES = [
  'lead',
  'opportunity',
  'dossier',
  'upwork_job',
  'message',
] as const
export type DecisionSubjectType = (typeof DECISION_SUBJECT_TYPES)[number]

export const ALLOWED_PREFERENCE_KEYS = [
  'messaging_tone',
  'followup_cadence',
  'research_depth',
] as const
export type AllowedPreferenceKey = (typeof ALLOWED_PREFERENCE_KEYS)[number]

export const PREFERENCE_SOURCES = ['feedback', 'outcome', 'manual', 'digest'] as const
export type PreferenceSource = (typeof PREFERENCE_SOURCES)[number]

export const PREFERENCE_BOUNDS: Record<AllowedPreferenceKey, { min: number; max: number; label: string }> = {
  messaging_tone: { min: 0, max: 1, label: '0 = terse, 1 = expansive' },
  followup_cadence: { min: 1, max: 14, label: 'days between follow-ups' },
  research_depth: { min: 0, max: 1, label: '0 = quick, 1 = deep' },
}

export function isDecisionSubjectType(value: unknown): value is DecisionSubjectType {
  return typeof value === 'string' && (DECISION_SUBJECT_TYPES as readonly string[]).includes(value)
}

export function isAllowedPreferenceKey(value: unknown): value is AllowedPreferenceKey {
  return typeof value === 'string' && (ALLOWED_PREFERENCE_KEYS as readonly string[]).includes(value)
}

/**
 * Validate and normalise a preference value. Throws INVALID_PREFERENCE_VALUE /
 * UNKNOWN_PREFERENCE_KEY / PREFERENCE_OUT_OF_BOUNDS so routes can map to 400.
 */
export function validatePreferenceValue(key: unknown, value: unknown): number {
  if (!isAllowedPreferenceKey(key)) throw new Error('UNKNOWN_PREFERENCE_KEY')
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error('INVALID_PREFERENCE_VALUE')
  }
  const bounds = PREFERENCE_BOUNDS[key]
  if (value < bounds.min || value > bounds.max) throw new Error('PREFERENCE_OUT_OF_BOUNDS')
  return value
}

// ── Row shapes ───────────────────────────────────────────────────────────────

export interface DecisionRow {
  id: string
  subjectType: string
  subjectId: string
  decision: string
  rationale: string | null
  evidence: unknown[]
  source: string | null
  actorRepId: string | null
  createdAt: string
}

export interface FeedbackRow {
  id: string
  recommendationKey: string
  subjectType: string | null
  subjectId: string | null
  state: FeedbackState
  before: unknown
  after: unknown
  note: string | null
  actorRepId: string | null
  createdAt: string
}

export interface PreferenceRow {
  id: string
  repId: string
  preferenceKey: string
  previousValue: unknown
  newValue: unknown
  reason: string | null
  source: PreferenceSource
  reversible: boolean
  revertedAt: string | null
  createdAt: string
}

export interface PreferenceSnapshotEntry {
  repId: string
  key: string
  value: unknown
  source: PreferenceSource
  updatedAt: string
}

export interface ResearchCacheHit {
  id: string
  query: string
  createdAt: string
  completedAt: string | null
  findings: unknown[]
}

export interface SubjectFilter {
  subjectType?: string
  subjectId?: string
}

// ── Row mappers (DB snake_case → domain camelCase) ───────────────────────────

export function toDecisionRow(row: Record<string, unknown>): DecisionRow {
  return {
    id: String(row.id),
    subjectType: String(row.subject_type),
    subjectId: String(row.subject_id),
    decision: String(row.decision),
    rationale: (row.rationale as string | null) ?? null,
    evidence: (row.evidence as unknown[]) ?? [],
    source: (row.source as string | null) ?? null,
    actorRepId: (row.actor_rep_id as string | null) ?? null,
    createdAt: String(row.created_at),
  }
}

function toFeedbackRow(row: Record<string, unknown>): FeedbackRow {
  return {
    id: String(row.id),
    recommendationKey: String(row.recommendation_key),
    subjectType: (row.subject_type as string | null) ?? null,
    subjectId: (row.subject_id as string | null) ?? null,
    state: row.state as FeedbackState,
    before: row.before,
    after: row.after,
    note: (row.note as string | null) ?? null,
    actorRepId: (row.actor_rep_id as string | null) ?? null,
    createdAt: String(row.created_at),
  }
}

function toPreferenceRow(row: Record<string, unknown>): PreferenceRow {
  return {
    id: String(row.id),
    repId: String(row.rep_id),
    preferenceKey: String(row.preference_key),
    previousValue: row.previous_value ?? null,
    newValue: row.new_value ?? null,
    reason: (row.reason as string | null) ?? null,
    source: row.source as PreferenceSource,
    reversible: Boolean(row.reversible),
    revertedAt: (row.reverted_at as string | null) ?? null,
    createdAt: String(row.created_at),
  }
}

// ── Decision history ─────────────────────────────────────────────────────────

export async function recordDecision(
  client: DbClient,
  input: {
    orgId: string
    actorRepId: string | null
    subjectType: string
    subjectId: string
    decision: string
    rationale?: string | null
    evidence?: unknown[] | null
    source?: string | null
  },
): Promise<DecisionRow> {
  if (!isDecisionSubjectType(input.subjectType)) throw new Error('INVALID_SUBJECT_TYPE')
  if (!input.subjectId) throw new Error('INVALID_SUBJECT_ID')
  if (!input.decision) throw new Error('INVALID_DECISION')

  const { data, error } = await client
    .from('decision_history')
    .insert({
      organization_id: input.orgId,
      subject_type: input.subjectType,
      subject_id: input.subjectId,
      decision: input.decision,
      rationale: input.rationale ?? null,
      evidence: input.evidence ?? [],
      source: input.source ?? null,
      actor_rep_id: input.actorRepId,
      created_at: new Date().toISOString(),
    })
    .select('*')
    .single()
  if (error) throw toError(error)
  return toDecisionRow(data as Record<string, unknown>)
}

export async function listDecisions(
  client: DbClient,
  orgId: string,
  subjectFilter?: SubjectFilter,
): Promise<DecisionRow[]> {
  let query = client
    .from('decision_history')
    .select('*')
    .eq('organization_id', orgId)
  if (subjectFilter?.subjectType) query = query.eq('subject_type', subjectFilter.subjectType)
  if (subjectFilter?.subjectId) query = query.eq('subject_id', subjectFilter.subjectId)
  const { data, error } = await query.order('created_at', { ascending: false }).limit(100)
  if (error) throw toError(error)
  return ((data ?? []) as Array<Record<string, unknown>>).map(toDecisionRow)
}

// ── Recommendation feedback ──────────────────────────────────────────────────

export async function recordFeedback(
  client: DbClient,
  input: {
    orgId: string
    actorRepId: string | null
    recommendationKey: string
    subjectType?: string | null
    subjectId?: string | null
    state: string
    before?: unknown
    after?: unknown
    note?: string | null
  },
): Promise<FeedbackRow> {
  if (!isFeedbackState(input.state)) throw new Error('INVALID_FEEDBACK_STATE')
  if (!input.recommendationKey || typeof input.recommendationKey !== 'string') {
    throw new Error('INVALID_RECOMMENDATION_KEY')
  }

  // A second signal on the same recommendation must be a legal transition.
  const previous = await latestFeedback(
    client,
    input.orgId,
    input.recommendationKey,
    input.subjectType ?? null,
    input.subjectId ?? null,
  )
  if (previous && !canTransition(previous.state, input.state)) {
    throw new Error('INVALID_FEEDBACK_TRANSITION')
  }

  const { data, error } = await client
    .from('recommendation_feedback')
    .insert({
      organization_id: input.orgId,
      recommendation_key: input.recommendationKey,
      subject_type: input.subjectType ?? null,
      subject_id: input.subjectId ?? null,
      state: input.state,
      before: input.before ?? null,
      after: input.after ?? null,
      note: input.note ?? null,
      actor_rep_id: input.actorRepId,
      created_at: new Date().toISOString(),
    })
    .select('*')
    .single()
  if (error) throw toError(error)
  const feedback = toFeedbackRow(data as Record<string, unknown>)

  // Every disposition is auditable in the same history as every other
  // decision. Feedback never proposes a preference here — that stays explicit.
  try {
    await recordDecision(client, {
      orgId: input.orgId,
      actorRepId: input.actorRepId,
      subjectType:
        input.subjectType && isDecisionSubjectType(input.subjectType) ? input.subjectType : 'message',
      subjectId: input.subjectId ?? input.recommendationKey,
      decision: input.state.toUpperCase(),
      rationale: truncate(
        `${input.state.toUpperCase()} ${input.recommendationKey}${input.note ? `: ${input.note}` : ''}`,
        1000,
      ),
      evidence: [
        {
          recommendationKey: input.recommendationKey,
          state: input.state,
          note: input.note ? truncate(input.note, 500) : null,
        },
      ],
      source: 'feedback',
    })
  } catch (auditError) {
    // The disposition itself is recorded; a lost audit row must not undo it.
    console.error('[brain] feedback decision audit failed', auditError instanceof Error ? auditError.message : auditError)
  }

  return feedback
}

export async function listFeedback(
  client: DbClient,
  orgId: string,
  filter?: { recommendationKey?: string; subjectType?: string; subjectId?: string },
): Promise<FeedbackRow[]> {
  let query = client
    .from('recommendation_feedback')
    .select('*')
    .eq('organization_id', orgId)
  if (filter?.recommendationKey) query = query.eq('recommendation_key', filter.recommendationKey)
  if (filter?.subjectType) query = query.eq('subject_type', filter.subjectType)
  if (filter?.subjectId) query = query.eq('subject_id', filter.subjectId)
  const { data, error } = await query.order('created_at', { ascending: false }).limit(200)
  if (error) throw toError(error)
  return ((data ?? []) as Array<Record<string, unknown>>).map(toFeedbackRow)
}

async function latestFeedback(
  client: DbClient,
  orgId: string,
  recommendationKey: string,
  subjectType: string | null,
  subjectId: string | null,
): Promise<FeedbackRow | null> {
  let query = client
    .from('recommendation_feedback')
    .select('*')
    .eq('organization_id', orgId)
    .eq('recommendation_key', recommendationKey)
  if (subjectType) query = query.eq('subject_type', subjectType)
  if (subjectId) query = query.eq('subject_id', subjectId)
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw toError(error)
  return data ? toFeedbackRow(data as Record<string, unknown>) : null
}

// ── Preference proposals (bounded + reversible) ──────────────────────────────

export async function proposePreferenceUpdate(
  client: DbClient,
  input: {
    orgId: string
    repId: string
    preferenceKey: string
    newValue: unknown
    reason?: string | null
    source?: PreferenceSource
    actorRepId: string | null
  },
): Promise<PreferenceRow> {
  const value = validatePreferenceValue(input.preferenceKey, input.newValue)
  const source: PreferenceSource = input.source ?? 'manual'
  if (!(PREFERENCE_SOURCES as readonly string[]).includes(source)) {
    throw new Error('INVALID_PREFERENCE_SOURCE')
  }

  const previous = await latestPreferenceValue(client, input.orgId, input.repId, input.preferenceKey)

  const { data, error } = await client
    .from('preference_updates')
    .insert({
      organization_id: input.orgId,
      rep_id: input.repId,
      preference_key: input.preferenceKey,
      previous_value: previous,
      new_value: value,
      reason: input.reason ?? null,
      source,
      reversible: true,
      reverted_at: null,
      created_at: new Date().toISOString(),
    })
    .select('*')
    .single()
  if (error) throw toError(error)
  return toPreferenceRow(data as Record<string, unknown>)
}

/**
 * Revert by appending: a new row restores the previous value and the old row is
 * stamped reverted_at. History is never deleted, so the chain stays auditable.
 * Reverting an already-reverted row is a no-op (idempotent).
 */
export async function revertPreferenceUpdate(
  client: DbClient,
  input: { orgId: string; updateId: string; actorRepId?: string | null; reason?: string | null },
): Promise<{ ok: boolean; alreadyReverted?: boolean; update?: PreferenceRow }> {
  const { data: row, error } = await client
    .from('preference_updates')
    .select('*')
    .eq('id', input.updateId)
    .eq('organization_id', input.orgId)
    .maybeSingle()
  if (error) throw toError(error)
  if (!row) throw new Error('UNKNOWN_PREFERENCE_UPDATE')

  const existing = toPreferenceRow(row as Record<string, unknown>)
  if (existing.revertedAt) return { ok: true, alreadyReverted: true, update: existing }
  if (existing.previousValue === null || existing.previousValue === undefined) {
    throw new Error('NOT_REVERTIBLE')
  }

  const snapshot = await getPreferenceSnapshot(client, input.orgId, existing.repId)
  const current = snapshot.find((entry) => entry.key === existing.preferenceKey)
  const reason = `Revert of ${input.updateId}${input.reason ? `: ${input.reason}` : ''}`

  const write = async (tx: DbClient): Promise<PreferenceRow> => {
    const { data: created, error: insertError } = await tx
      .from('preference_updates')
      .insert({
        organization_id: input.orgId,
        rep_id: existing.repId,
        preference_key: existing.preferenceKey,
        previous_value: current?.value ?? null,
        new_value: existing.previousValue,
        reason,
        source: 'manual',
        reversible: true,
        reverted_at: null,
        created_at: new Date().toISOString(),
      })
      .select('*')
      .single()
    if (insertError) throw toError(insertError)

    const { error: markError } = await tx
      .from('preference_updates')
      .update({ reverted_at: new Date().toISOString() })
      .eq('id', input.updateId)
      .eq('organization_id', input.orgId)
    if (markError) throw toError(markError)

    return toPreferenceRow(created as Record<string, unknown>)
  }

  if (client.transaction && !client.inTransaction) {
    return { ok: true, update: await client.transaction(write) }
  }
  return { ok: true, update: await write(client) }
}

export async function getPreferenceSnapshot(
  client: DbClient,
  orgId: string,
  repId?: string,
): Promise<PreferenceSnapshotEntry[]> {
  let query = client
    .from('preference_updates')
    .select('rep_id,preference_key,new_value,source,created_at')
    .eq('organization_id', orgId)
    .is('reverted_at', 'null')
    .order('created_at', { ascending: false })
    .limit(1000)
  if (repId) query = query.eq('rep_id', repId)

  const { data, error } = await query
  if (error) throw toError(error)

  const seen = new Set<string>()
  const out: PreferenceSnapshotEntry[] = []
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    const key = `${String(row.rep_id)}:${String(row.preference_key)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      repId: String(row.rep_id),
      key: String(row.preference_key),
      value: row.new_value,
      source: row.source as PreferenceSource,
      updatedAt: String(row.created_at),
    })
  }
  return out
}

export async function latestPreferenceValue(
  client: DbClient,
  orgId: string,
  repId: string,
  preferenceKey: string,
): Promise<unknown> {
  const { data, error } = await client
    .from('preference_updates')
    .select('new_value')
    .eq('organization_id', orgId)
    .eq('rep_id', repId)
    .eq('preference_key', preferenceKey)
    .is('reverted_at', 'null')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw toError(error)
  return (data as { new_value?: unknown } | null)?.new_value ?? null
}

// ── Research cache reuse ─────────────────────────────────────────────────────

/**
 * Deterministic cache key for a research query. Normalised so whitespace and
 * case do not defeat reuse. md5 is used for cache identity, not security.
 */
export function researchQueryHash(query: string): string {
  return createHash('md5')
    .update(query.trim().toLowerCase().replace(/\s+/g, ' '))
    .digest('hex')
}

/**
 * Newest successful research run for a query hash, or null. Read-only; never
 * calls a model. Rows are newest-first, so the first match is the newest.
 */
export async function findResearchCache(
  client: DbClient,
  orgId: string,
  hash: string,
): Promise<ResearchCacheHit | null> {
  const { data, error } = await client
    .from('content_research_runs')
    .select('*')
    .eq('organization_id', orgId)
    .eq('status', 'succeeded')
    .order('created_at', { ascending: false })
    .limit(500)
  if (error) throw toError(error)

  const hit = ((data ?? []) as Array<Record<string, unknown>>).find(
    (row) => researchQueryHash(String(row.query ?? '')) === hash,
  )
  if (!hit) return null
  return {
    id: String(hit.id),
    query: String(hit.query ?? ''),
    createdAt: String(hit.created_at ?? ''),
    completedAt: (hit.completed_at as string | null) ?? null,
    findings: (hit.findings as unknown[]) ?? [],
  }
}

async function countResearchReuses(
  client: DbClient,
  orgId: string,
): Promise<{ reuses: number; runs: number }> {
  const { data, error } = await client
    .from('content_research_runs')
    .select('query,created_at')
    .eq('organization_id', orgId)
    .eq('status', 'succeeded')
    .order('created_at', { ascending: false })
    .limit(500)
  if (error) throw toError(error)

  const seen = new Set<string>()
  let reuses = 0
  for (const row of (data ?? []) as Array<{ query?: string }>) {
    const hash = researchQueryHash(String(row.query ?? ''))
    if (seen.has(hash)) reuses += 1
    else seen.add(hash)
  }
  return { reuses, runs: (data ?? []).length }
}

// ── Daily digest ─────────────────────────────────────────────────────────────

/**
 * Aggregate the learning loop for one org and cache it per day. Idempotent:
 * relay_daily_digest has a unique (organization_id, digest_date), so a second
 * call on the same day replaces the cache row instead of appending.
 */
export async function dailyDigest(client: DbClient, orgId: string): Promise<DigestPayload> {
  const windowDays = DIGEST_WINDOW_DAYS
  const now = new Date()
  const nowIso = now.toISOString()
  const cutoff = new Date(now.getTime() - windowDays * DAY_MS).toISOString()

  const [decisionsRes, feedbackRes, conversationRes] = await Promise.all([
    client
      .from('decision_history')
      .select('subject_type,subject_id,decision,rationale,source,actor_rep_id,created_at')
      .eq('organization_id', orgId)
      .gte('created_at', cutoff)
      .order('created_at', { ascending: false })
      .limit(200),
    client
      .from('recommendation_feedback')
      .select('recommendation_key,state,subject_type,subject_id,created_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false })
      .limit(500),
    client
      .from('conversation_states')
      .select('lead_id,won_at,lost_at')
      .eq('organization_id', orgId)
      .limit(1000),
  ])
  if (decisionsRes.error) throw toError(decisionsRes.error)
  if (feedbackRes.error) throw toError(feedbackRes.error)
  if (conversationRes.error) throw toError(conversationRes.error)

  const decisions = ((decisionsRes.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    subjectType: String(row.subject_type),
    subjectId: String(row.subject_id),
    decision: String(row.decision),
    rationale: (row.rationale as string | null) ?? null,
    source: (row.source as string | null) ?? null,
    actorRepId: (row.actor_rep_id as string | null) ?? null,
    createdAt: String(row.created_at),
  })) as DigestDecisionRow[]
  const feedbackRows = ((feedbackRes.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    recommendationKey: String(row.recommendation_key),
    state: row.state as DigestFeedbackRow['state'],
    subjectType: (row.subject_type as string | null) ?? null,
    subjectId: (row.subject_id as string | null) ?? null,
    createdAt: String(row.created_at),
  })) as DigestFeedbackRow[]
  const windowedFeedback = feedbackRows.filter((row) => row.createdAt >= cutoff)
  const staleRecommendations = computeStaleRecommendations(feedbackRows, windowDays, nowIso)
  const { reuses, runs } = await countResearchReuses(client, orgId)
  const outcomes = conversationOutcomeRows(
    ((conversationRes.data ?? []) as Array<Record<string, unknown>>),
    cutoff,
  )

  const payload = buildDigest({
    orgId,
    generatedAt: nowIso,
    windowDays,
    decisions,
    feedback: windowedFeedback,
    staleRecommendations,
    researchCacheReuses: reuses,
    researchRuns: runs,
    outcomes,
  })

  const { error } = await client
    .from('relay_daily_digest')
    .upsert(
      {
        organization_id: orgId,
        digest_date: nowIso.slice(0, 10),
        payload,
      },
      { onConflict: 'organization_id,digest_date' },
    )
  if (error) throw toError(error)

  return payload
}

/**
 * Real won/lost outcomes in the window, keyed by lead id — a lead carries no
 * recommendation key. When both terminal timestamps exist, only the latest one
 * counts, so a correction is not double-counted.
 */
function conversationOutcomeRows(
  rows: readonly Record<string, unknown>[],
  cutoffIso: string,
): OutcomeRow[] {
  const cutoffMs = Date.parse(cutoffIso)
  const out: OutcomeRow[] = []
  for (const row of rows) {
    if (!row || typeof row.lead_id !== 'string') continue
    const wonMs = parseTimeValue(row.won_at)
    const lostMs = parseTimeValue(row.lost_at)
    const won = wonMs !== null && wonMs >= cutoffMs
    const lost = lostMs !== null && lostMs >= cutoffMs
    if (won && (!lost || wonMs! >= lostMs!)) out.push({ recommendationKey: row.lead_id, outcome: 'won' })
    else if (lost) out.push({ recommendationKey: row.lead_id, outcome: 'lost' })
  }
  return out
}

function parseTimeValue(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

export interface DigestHistoryEntry {
  digestDate: string
  payload: DigestPayload
}

/** Stored digests for the last `days`, newest first. */
export async function listDigestHistory(
  client: DbClient,
  orgId: string,
  days = DIGEST_WINDOW_DAYS,
): Promise<DigestHistoryEntry[]> {
  const span = Math.min(365, Math.max(1, Math.floor(days) || DIGEST_WINDOW_DAYS))
  const since = new Date(Date.now() - span * DAY_MS).toISOString().slice(0, 10)
  const { data, error } = await client
    .from('relay_daily_digest')
    .select('digest_date,payload')
    .eq('organization_id', orgId)
    .gte('digest_date', since)
    .order('digest_date', { ascending: false })
    .limit(span)
  if (error) throw toError(error)
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    digestDate: String(row.digest_date),
    payload: row.payload as DigestPayload,
  }))
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value
}

function toError(error: unknown): Error {
  if (error instanceof Error) return error
  const message = (error as { message?: string } | null)?.message
  return new Error(message ?? 'Relay Brain database error')
}
