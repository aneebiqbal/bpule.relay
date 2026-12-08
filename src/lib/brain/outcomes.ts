/**
 * Outcome learning — turn a real won/lost lead into an auditable decision and,
 * only when a repeated allowlisted pattern exists, one bounded preference
 * proposal.
 *
 * Hard rules:
 *   - the decision row is written from stored fields; nothing is inferred
 *   - evidence refs are limited to verified ledger entries
 *   - a call is idempotent per (lead, outcome): a replay writes nothing
 *   - messaging policy moves at most one bounded step, only for `lost`, and
 *     only after a repeated no-reply pattern
 *   - rejected/dismissed feedback never reaches this path (it has no outcome)
 */
import type { DbClient } from '@/lib/db/types'
import {
  PREFERENCE_BOUNDS,
  latestPreferenceValue,
  proposePreferenceUpdate,
  recordDecision,
  toDecisionRow,
  type DecisionRow,
  type PreferenceRow,
} from './service'

export type LeadOutcome = 'won' | 'lost'

export interface OutcomeLearningAuth {
  orgId: string
  repId: string
}

export interface OutcomeLearningInput {
  leadId: string
  outcome: LeadOutcome
  actorRepId?: string | null
}

export interface OutcomeLearningResult {
  decision: DecisionRow
  preferenceUpdate: PreferenceRow | null
  alreadyRecorded: boolean
}

/** Repeated lost-with-no-reply leads before cadence may move. */
const NO_REPLY_LOSS_THRESHOLD = 3
const SIGNAL_WINDOW_DAYS = 30
const DAY_MS = 86_400_000
/** Documented starting point when a rep has no stored cadence yet. */
const DEFAULT_FOLLOWUP_CADENCE = 7
const MAX_EVIDENCE_REFS = 5

/**
 * Record what a real outcome taught. Returns the decision that was written (or
 * the existing one on a replay) and the single bounded preference proposal, if
 * the allowlisted signal existed.
 */
export async function recordLeadOutcomeLearning(
  client: DbClient,
  auth: OutcomeLearningAuth,
  input: OutcomeLearningInput,
): Promise<OutcomeLearningResult> {
  if (input.outcome !== 'won' && input.outcome !== 'lost') throw new Error('INVALID_OUTCOME')
  if (!input.leadId) throw new Error('INVALID_LEAD_ID')

  const decision = input.outcome === 'won' ? 'WON' : 'LOST'
  const existing = await findOutcomeDecision(client, auth.orgId, input.leadId, decision)
  if (existing) return { decision: existing, preferenceUpdate: null, alreadyRecorded: true }

  const [leadRes, conversationRes] = await Promise.all([
    client
      .from('leads')
      .select('id, company, owner_rep_id, status, evidence_ledger')
      .eq('id', input.leadId)
      .eq('organization_id', auth.orgId)
      .maybeSingle(),
    client
      .from('conversation_states')
      .select('stage, last_sent_at, last_reply_at, won_at, lost_at, lost_reason, followup_count')
      .eq('lead_id', input.leadId)
      .eq('organization_id', auth.orgId)
      .maybeSingle(),
  ])
  if (leadRes.error) throw leadRes.error
  if (conversationRes.error) throw conversationRes.error
  const lead = (leadRes.data ?? null) as Record<string, unknown> | null
  const conversation = (conversationRes.data ?? null) as Record<string, unknown> | null
  if (!lead) throw new Error('UNKNOWN_LEAD')

  const actorRepId = input.actorRepId ?? auth.repId
  const decisionRow = await recordDecision(client, {
    orgId: auth.orgId,
    actorRepId,
    subjectType: 'lead',
    subjectId: input.leadId,
    decision,
    rationale: outcomeRationale(lead, conversation, input.outcome),
    evidence: verifiedEvidence(lead),
    source: 'outcome',
  })

  const preferenceUpdate = await proposeOutcomePreference(client, auth, {
    lead,
    conversation,
    leadId: input.leadId,
    outcome: input.outcome,
    actorRepId,
  })

  return { decision: decisionRow, preferenceUpdate, alreadyRecorded: false }
}

async function findOutcomeDecision(
  client: DbClient,
  orgId: string,
  leadId: string,
  decision: string,
): Promise<DecisionRow | null> {
  const { data, error } = await client
    .from('decision_history')
    .select('*')
    .eq('organization_id', orgId)
    .eq('subject_type', 'lead')
    .eq('subject_id', leadId)
    .eq('decision', decision)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data ? toDecisionRow(data as Record<string, unknown>) : null
}

/**
 * One bounded, reversible `followup_cadence` step after repeated losses where
 * outreach got no reply. A single loss is evidence, not a pattern.
 */
async function proposeOutcomePreference(
  client: DbClient,
  auth: OutcomeLearningAuth,
  context: {
    lead: Record<string, unknown>
    conversation: Record<string, unknown> | null
    leadId: string
    outcome: LeadOutcome
    actorRepId: string
  },
): Promise<PreferenceRow | null> {
  if (context.outcome !== 'lost') return null
  const conversation = context.conversation
  if (!conversation || !conversation.last_sent_at || conversation.last_reply_at) return null

  const repId = (context.lead.owner_rep_id as string | null) ?? context.actorRepId
  if (!repId) return null

  const cutoffMs = Date.now() - SIGNAL_WINDOW_DAYS * DAY_MS
  const [lostLeadRes, lostConversationRes] = await Promise.all([
    client
      .from('leads')
      .select('id')
      .eq('organization_id', auth.orgId)
      .eq('owner_rep_id', repId)
      .eq('status', 'lost')
      .limit(500),
    client
      .from('conversation_states')
      .select('lead_id,last_sent_at,last_reply_at,lost_at')
      .eq('organization_id', auth.orgId)
      .not('lost_at', 'is', null)
      .limit(1000),
  ])
  if (lostLeadRes.error) throw lostLeadRes.error
  if (lostConversationRes.error) throw lostConversationRes.error

  const repLeadIds = new Set(
    ((lostLeadRes.data ?? []) as Array<{ id: string }>).map((row) => String(row.id)),
  )
  let repeats = 0
  let currentCounted = false
  for (const row of ((lostConversationRes.data ?? []) as Array<Record<string, unknown>>)) {
    const leadId = String(row.lead_id)
    if (!repLeadIds.has(leadId)) continue
    const lostMs = parseTimeValue(row.lost_at)
    if (lostMs === null || lostMs < cutoffMs) continue
    if (!row.last_sent_at || row.last_reply_at) continue
    repeats += 1
    if (leadId === context.leadId) currentCounted = true
  }
  // The outcome being learned from counts even if its conversation row has not
  // been stamped yet; the integrator calls this after persisting the outcome.
  if (!currentCounted) repeats += 1
  if (repeats < NO_REPLY_LOSS_THRESHOLD) return null

  const previous = await latestPreferenceValue(client, auth.orgId, repId, 'followup_cadence')
  const base = typeof previous === 'number' && Number.isFinite(previous)
    ? previous
    : DEFAULT_FOLLOWUP_CADENCE
  const bounds = PREFERENCE_BOUNDS.followup_cadence
  const next = Math.min(bounds.max, Math.max(bounds.min, base + 1))
  if (next === base) return null

  // shortcut: replay guard is the decision_history lookup above; two concurrent
  // calls could both propose. Upgrade with a unique (rep, key, reason) index if
  // the outcome route ever retries in parallel.
  try {
    return await proposePreferenceUpdate(client, {
      orgId: auth.orgId,
      repId,
      preferenceKey: 'followup_cadence',
      newValue: next,
      reason: `lead:${context.leadId}:lost_no_reply`,
      source: 'outcome',
      actorRepId: context.actorRepId,
    })
  } catch (error) {
    // Learning must never fail the outcome operation (e.g. a manager writing a
    // preference owned by the lead's rep under RLS).
    console.error('[brain] outcome preference proposal failed', error instanceof Error ? error.message : error)
    return null
  }
}

function outcomeRationale(
  lead: Record<string, unknown>,
  conversation: Record<string, unknown> | null,
  outcome: LeadOutcome,
): string {
  const company = typeof lead.company === 'string' && lead.company.trim()
    ? lead.company.trim()
    : 'Unknown company'
  const parts = [`${outcome === 'won' ? 'Won' : 'Lost'} ${company}`]
  parts.push(`leadStatus=${String(lead.status ?? 'unknown')}`)
  parts.push(`stage=${conversation ? String(conversation.stage ?? 'none') : 'no_state'}`)
  if (conversation) {
    if (conversation.lost_reason) parts.push(`reason=${truncate(String(conversation.lost_reason), 200)}`)
    else if (outcome === 'lost' && conversation.last_sent_at && !conversation.last_reply_at) {
      parts.push('no reply after outreach')
    }
    if (typeof conversation.followup_count === 'number' && conversation.followup_count > 0) {
      parts.push(`followups=${conversation.followup_count}`)
    }
  }
  return truncate(parts.join('; '), 500)
}

/** Only verified ledger entries may back a decision; unverified stays out. */
function verifiedEvidence(lead: Record<string, unknown>): Array<{ text: string; source: string | null }> {
  const ledger = lead.evidence_ledger
  if (!Array.isArray(ledger)) return []
  return ledger
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
    .filter((entry) => entry.verified === true)
    .slice(0, MAX_EVIDENCE_REFS)
    .map((entry) => ({
      text: truncate(String(entry.text ?? ''), 200),
      source: typeof entry.source === 'string' ? entry.source : null,
    }))
}

function parseTimeValue(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value
}
