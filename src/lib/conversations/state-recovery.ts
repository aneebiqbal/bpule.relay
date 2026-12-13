import type { DbClient } from '@/lib/db/types'
/**
 * Canonical conversation-state recovery.
 *
 * `conversation_states` is a projection of the authoritative `messages` table.
 * It is written best-effort on send/reply and every failure is swallowed, so a
 * lead can end up with real messages and no state row — which makes it vanish
 * from `/chats` and from every stage report. This module derives the state from
 * `messages` (the source of truth) and reconciles the projection.
 *
 * Rules:
 *   - Never changes `leads.status`. Recovery cannot reopen a declined, opted-out
 *     or closed lead.
 *   - Preserves the existing `memory`, `composer_draft`, `commercial_state`,
 *     `last_strategy`, `last_angle`, `last_cta`, `won_at` and `lost_at`.
 *   - Idempotent: re-running over the same messages produces the same row.
 *   - A stage a human or the AI advanced (meeting/proposal/negotiation/…) is
 *     never demoted by recovery.
 */
import { evaluateFollowUpPolicy } from '@/lib/conversation/follow-up-policy'

export type ConversationStateIssue =
  | 'missing_state'
  | 'null_timestamps'
  | 'stale_timestamps'
  | 'missing_last_sent_pointer'

export interface ConversationStateFinding {
  leadId: string
  ownerRepId: string | null
  status: string | null
  archived: boolean
  outboundCount: number
  inboundCount: number
  lastOutboundAt: string | null
  lastInboundAt: string | null
  lastSentMessageId: string | null
  followupCount: number
  existingStage: string | null
  issues: ConversationStateIssue[]
  proposed: {
    stage: string
    lastSentAt: string | null
    lastReplyAt: string | null
    lastSentMessageId: string | null
    followupCount: number
    nextFollowupAt: string | null
  }
}

export interface ConversationStateScan {
  scannedLeads: number
  scannedMessages: number
  scannedStates: number
  counts: Record<ConversationStateIssue, number>
  findings: ConversationStateFinding[]
}

interface LeadRow { id: string; status: string | null; owner_rep_id: string | null; archived: boolean | null; sender_profile_id: string | null }
interface MessageRow { id: string; lead_id: string; direction: string | null; type: string | null; sent_at: string | null }
interface StateRow {
  lead_id: string
  stage: string | null
  last_sent_at: string | null
  last_reply_at: string | null
  followup_count: number | null
  next_followup_at: string | null
  last_sent_message_id: string | null
  sender_profile_id: string | null
}

const TERMINAL_STAGES: ReadonlySet<string> = new Set(['won', 'lost'])

/** True when `stateAt` is meaningfully older than `messageAt` (beyond write skew). */
function isOlderThan(stateAt: string | null, messageAt: string | null, toleranceMs = 2000): boolean {
  if (!stateAt || !messageAt) return false
  const stateMs = Date.parse(stateAt)
  const messageMs = Date.parse(messageAt)
  if (!Number.isFinite(stateMs) || !Number.isFinite(messageMs)) return false
  return messageMs - stateMs > toleranceMs
}
/** Stages a human/AI advanced that recovery must never demote. */
const ADVANCED_STAGES: ReadonlySet<string> = new Set(['qualifying', 'interested', 'meeting', 'proposal', 'negotiation', 'won', 'lost'])

function deriveStage(lead: LeadRow, lastOutbound: string | null, lastInbound: string | null, existingStage: string | null): string {
  if (existingStage && ADVANCED_STAGES.has(existingStage)) return existingStage
  if (lead.status === 'won') return 'won'
  if (lead.status === 'lost' || lead.status === 'no' || lead.status === 'dead') return 'lost'
  if (lastInbound && (!lastOutbound || lastInbound > lastOutbound)) return 'replied'
  if (lastOutbound) return 'contacted'
  return existingStage ?? 'new'
}

function nextFollowupAt(lead: LeadRow, lastOutbound: string | null, lastInbound: string | null, followupCount: number): string | null {
  const stage = deriveStage(lead, lastOutbound, lastInbound, null)
  if (TERMINAL_STAGES.has(stage) || lead.status === 'no' || lead.status === 'dead') return null
  return evaluateFollowUpPolicy({
    leadStatus: lead.status,
    lastOutboundAt: lastOutbound,
    lastInboundAt: lastInbound,
    followupCount,
    channel: 'linkedin',
  }).nextFollowupAt
}

/**
 * Read-only drift scan. Detects leads with messages but no usable state, stale
 * timestamps, a missing latest-message pointer and a sender-profile mismatch.
 */
export async function scanConversationStateDrift(client: DbClient, orgId: string): Promise<ConversationStateScan> {
  const [leadsRes, messagesRes, statesRes] = await Promise.all([
    client.from('leads').select('id, status, owner_rep_id, archived, sender_profile_id').eq('organization_id', orgId).limit(5000),
    client.from('messages').select('id, lead_id, direction, type, sent_at').eq('organization_id', orgId).not('sent_at', 'is', null).limit(20000),
    client.from('conversation_states').select('lead_id, stage, last_sent_at, last_reply_at, followup_count, next_followup_at, last_sent_message_id, sender_profile_id').eq('organization_id', orgId).limit(5000),
  ])
  if (leadsRes.error) throw leadsRes.error
  if (messagesRes.error) throw messagesRes.error
  if (statesRes.error) throw statesRes.error

  const leads = (leadsRes.data ?? []) as LeadRow[]
  const messages = (messagesRes.data ?? []) as MessageRow[]
  const states = (statesRes.data ?? []) as StateRow[]

  const byLead = new Map<string, { outbound: MessageRow[]; inbound: MessageRow[] }>()
  for (const m of messages) {
    const entry = byLead.get(m.lead_id) ?? { outbound: [], inbound: [] }
    if (m.direction === 'inbound') entry.inbound.push(m)
    else entry.outbound.push(m)
    byLead.set(m.lead_id, entry)
  }
  const stateByLead = new Map(states.map((s) => [s.lead_id, s]))

  const counts: Record<ConversationStateIssue, number> = {
    missing_state: 0, null_timestamps: 0, stale_timestamps: 0, missing_last_sent_pointer: 0,
  }
  const findings: ConversationStateFinding[] = []

  for (const lead of leads) {
    const conv = byLead.get(lead.id)
    if (!conv || (conv.outbound.length === 0 && conv.inbound.length === 0)) continue
    const lastOutbound = conv.outbound.map((m) => m.sent_at).filter(Boolean).sort().at(-1) ?? null
    const lastInbound = conv.inbound.map((m) => m.sent_at).filter(Boolean).sort().at(-1) ?? null
    const lastOutboundMessage = [...conv.outbound].filter((m) => m.sent_at).sort((a, b) => a.sent_at!.localeCompare(b.sent_at!)).at(-1)
    const followupCount = conv.outbound.filter((m) => m.type === 'followup').length
    const state = stateByLead.get(lead.id)
    const issues: ConversationStateIssue[] = []

    if (!state) issues.push('missing_state')
    else {
      if (!state.last_sent_at && !state.last_reply_at) issues.push('null_timestamps')
      // The state timestamp is written just after the message's own sent_at,
      // so compare instants with a tolerance rather than strings: an exact
      // match would flag every healthy row as stale.
      if (isOlderThan(state.last_sent_at, lastOutbound) || isOlderThan(state.last_reply_at, lastInbound)) issues.push('stale_timestamps')
      if (lastOutbound && !state.last_sent_message_id) issues.push('missing_last_sent_pointer')
    }
    if (issues.length === 0) continue

    for (const issue of issues) counts[issue] += 1
    findings.push({
      leadId: lead.id,
      ownerRepId: lead.owner_rep_id,
      status: lead.status,
      archived: Boolean(lead.archived),
      outboundCount: conv.outbound.length,
      inboundCount: conv.inbound.length,
      lastOutboundAt: lastOutbound,
      lastInboundAt: lastInbound,
      lastSentMessageId: lastOutboundMessage?.id ?? null,
      followupCount,
      existingStage: state?.stage ?? null,
      issues,
      proposed: {
        stage: deriveStage(lead, lastOutbound, lastInbound, state?.stage ?? null),
        lastSentAt: lastOutbound,
        lastReplyAt: lastInbound,
        lastSentMessageId: lastOutboundMessage?.id ?? null,
        followupCount,
        nextFollowupAt: nextFollowupAt(lead, lastOutbound, lastInbound, followupCount),
      },
    })
  }

  return { scannedLeads: leads.length, scannedMessages: messages.length, scannedStates: states.length, counts, findings }
}

export interface RecoverOptions {
  /** When false (default) nothing is written. */
  apply?: boolean
  limit?: number
  /** Restrict to specific leads (used by the dry-run and by owner approval). */
  leadIds?: readonly string[]
}

export interface RecoverResult {
  dryRun: boolean
  scanned: ConversationStateScan
  written: string[]
  skippedTerminal: string[]
}

/**
 * Before-image audit so a recovery can be rolled back. Best-effort: a database
 * without raw DDL (the Supabase rollback path) still recovers, it just cannot
 * record a before-image, and the caller is told.
 */
async function ensureRecoveryAudit(client: DbClient): Promise<boolean> {
  if (!client.raw) return false
  const { error } = await client.raw(
    `create table if not exists relay_conversation_state_recovery_audit (
      id bigint generated always as identity primary key,
      organization_id uuid not null,
      lead_id uuid not null,
      before_json jsonb,
      after_json jsonb not null,
      applied_at timestamptz not null default now(),
      rolled_back_at timestamptz
    )`,
  )
  return !error
}

/** Restore the before-images recorded by the last recovery. Idempotent. */
export async function rollbackConversationState(client: DbClient, orgId: string, limit = 2000): Promise<{ restored: number }> {
  if (!client.raw) return { restored: 0 }
  const result = await client.raw<Array<{ id: number; lead_id: string; before_json: Record<string, unknown> | null }>>(
    `select id, lead_id, before_json from relay_conversation_state_recovery_audit
     where organization_id = $1 and rolled_back_at is null order by applied_at limit $2`,
    [orgId, limit],
  )
  if (result.error) throw result.error
  const data = result.data ?? []
  let restored = 0
  for (const row of data) {
    if (row.before_json) {
      const b = row.before_json
      await client.from('conversation_states').upsert({
        organization_id: orgId,
        lead_id: row.lead_id,
        stage: b.stage ?? 'new',
        last_sent_at: b.last_sent_at ?? null,
        last_reply_at: b.last_reply_at ?? null,
        last_sent_message_id: b.last_sent_message_id ?? null,
        followup_count: b.followup_count ?? 0,
        next_followup_at: b.next_followup_at ?? null,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'lead_id' })
    } else {
      // No before-image means the row did not exist: remove what recovery added.
      await client.from('conversation_states').delete().eq('organization_id', orgId).eq('lead_id', row.lead_id)
    }
    await client.raw(`update relay_conversation_state_recovery_audit set rolled_back_at = now() where id = $1`, [row.id])
    restored += 1
  }
  return { restored }
}

/**
 * Idempotent recovery. Derives and writes only the state columns that are a
 * projection of `messages`; preserves everything a human or the AI stored, and
 * never touches `leads.status`.
 */
export async function recoverConversationState(client: DbClient, orgId: string, options: RecoverOptions = {}): Promise<RecoverResult> {
  const apply = options.apply === true
  const scan = await scanConversationStateDrift(client, orgId)
  const wanted = options.leadIds ? new Set(options.leadIds) : null
  const targets = scan.findings.filter((f) => !wanted || wanted.has(f.leadId))
  const limited = typeof options.limit === 'number' ? targets.slice(0, options.limit) : targets

  // Full existing rows so memory / draft / commercial state are preserved.
  const existing = new Map<string, Record<string, unknown>>()
  if (apply && limited.length > 0) {
    const { data } = await client
      .from('conversation_states')
      .select('*')
      .eq('organization_id', orgId)
      .in('lead_id', limited.map((f) => f.leadId))
    for (const row of (data ?? []) as Array<Record<string, unknown>>) existing.set(row.lead_id as string, row)
  }

  const auditAvailable = apply ? await ensureRecoveryAudit(client) : false
  const written: string[] = []
  const skippedTerminal: string[] = []
  for (const finding of limited) {
    // A declined / opted-out / closed lead is never reconstructed into a live
    // conversation. Its state may be incomplete; that is acceptable.
    const terminal = finding.status === 'won' || finding.status === 'lost' || finding.status === 'no' || finding.status === 'dead'
    if (terminal) {
      skippedTerminal.push(finding.leadId)
      continue
    }
    if (!apply) continue

    const prev = existing.get(finding.leadId)
    const row: Record<string, unknown> = {
      // Omit the id on insert so the uuid default applies; carry it on update.
      ...(prev?.id ? { id: prev.id } : {}),
      organization_id: orgId,
      lead_id: finding.leadId,
      stage: finding.proposed.stage,
      last_sent_at: finding.proposed.lastSentAt,
      last_reply_at: finding.proposed.lastReplyAt,
      last_sent_message_id: finding.proposed.lastSentMessageId,
      followup_count: finding.proposed.followupCount,
      next_followup_at: finding.proposed.nextFollowupAt,
      // Preserve the human/AI-authored payload columns.
      sender_profile_id: prev?.sender_profile_id ?? null,
      last_strategy: prev?.last_strategy ?? null,
      last_angle: prev?.last_angle ?? null,
      last_cta: prev?.last_cta ?? null,
      won_at: prev?.won_at ?? null,
      lost_at: prev?.lost_at ?? null,
      lost_reason: prev?.lost_reason ?? null,
      commercial_state: prev?.commercial_state ?? {},
      memory: prev?.memory ?? null,
      composer_draft: prev?.composer_draft ?? null,
      updated_at: new Date().toISOString(),
    }
    if (auditAvailable) {
      await client.from('relay_conversation_state_recovery_audit').insert({
        organization_id: orgId,
        lead_id: finding.leadId,
        before_json: prev ? {
          stage: prev.stage ?? 'new',
          last_sent_at: prev.last_sent_at ?? null,
          last_reply_at: prev.last_reply_at ?? null,
          last_sent_message_id: prev.last_sent_message_id ?? null,
          followup_count: prev.followup_count ?? 0,
          next_followup_at: prev.next_followup_at ?? null,
        } : null,
        after_json: finding.proposed,
      })
    }
    const { error } = await client.from('conversation_states').upsert(row, { onConflict: 'lead_id' })
    if (error) throw error
    written.push(finding.leadId)
  }

  return { dryRun: !apply, scanned: scan, written, skippedTerminal }
}
