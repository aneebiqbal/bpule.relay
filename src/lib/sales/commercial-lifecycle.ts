/**
 * Canonical commercial event lifecycle.
 *
 * One vocabulary for the events a rep actually records, mapped onto the
 * canonical append-only tables the rest of the product already reads:
 *
 *   - `action_events` — every event, with actor, timestamp, source evidence and
 *     a deterministic idempotency key. A meeting proposal and a meeting
 *     completion are different event types; a prepared proposal and a sent one
 *     are different event types.
 *   - `outcomes` — the canonical stage a lead reached, one row per
 *     (lead, stage, UTC day) via `recordOutcomeEvent`. Only events that mean
 *     "the lead is now at this stage" write one.
 *   - `conversation_states` — the lead's current stage, written by the route.
 *   - `client_contracts` — agreed / invoiced / collected money, kept separate by
 *     `src/lib/revenue/service`.
 *
 * Nothing here infers a later stage from an earlier one: a positive reply is
 * never a contract, and an agreed value is never an invoice or a collection.
 */
import type { DbClient } from '@/lib/db/types'
import { emitAction, type ActionEventType } from '@/lib/action-ledger'
import { recordOutcomeEvent, outcomeEventDay } from './outcome-events'
import { MEETING_EVENT, WIN_EVENT } from './meetings'

export const MEETING_LIFECYCLE_EVENTS = [
  'proposed',
  'scheduled',
  'rescheduled',
  'completed',
  'cancelled',
  'no_show',
] as const
export type MeetingLifecycleEvent = (typeof MEETING_LIFECYCLE_EVENTS)[number]

export const PROPOSAL_LIFECYCLE_EVENTS = ['prepared', 'sent'] as const
export type ProposalLifecycleEvent = (typeof PROPOSAL_LIFECYCLE_EVENTS)[number]

/**
 * Every lifecycle event that has an action_events type. `contract_won` /
 * `contract_lost` are produced by the canonical outcome route as well; they are
 * part of the vocabulary so reporting and the recorder share one mapping.
 */
export type CommercialLifecycleEvent =
  | `meeting_${MeetingLifecycleEvent}`
  | 'opportunity_qualified'
  | `proposal_${ProposalLifecycleEvent}`
  | 'negotiation_started'
  | 'deferred'
  | 'contract_won'
  | 'contract_lost'
  | 'contract_invoiced'
  | 'revenue_collected'

/** Events the conversation-workspace recorder accepts. Won/lost stay on the outcome route. */
export type RecorderCommercialEvent = Exclude<CommercialLifecycleEvent, 'contract_won' | 'contract_lost'>

export const COMMERCIAL_EVENT_TYPES: Record<CommercialLifecycleEvent, ActionEventType> = {
  meeting_proposed: 'MEETING_PROPOSED',
  meeting_scheduled: MEETING_EVENT,
  meeting_rescheduled: 'MEETING_RESCHEDULED',
  meeting_completed: 'MEETING_COMPLETED',
  meeting_cancelled: 'MEETING_CANCELLED',
  meeting_no_show: 'MEETING_NO_SHOW',
  opportunity_qualified: 'OPPORTUNITY_CREATED',
  proposal_prepared: 'PROPOSAL_PREPARED',
  proposal_sent: 'PROPOSAL_SENT',
  negotiation_started: 'NEGOTIATION_STARTED',
  deferred: 'OPPORTUNITY_DEFERRED',
  contract_won: WIN_EVENT,
  contract_lost: 'LEAD_LOST',
  contract_invoiced: 'CONTRACT_INVOICED',
  revenue_collected: 'REVENUE_COLLECTED',
}

export interface CommercialEventRecord {
  actionType: ActionEventType
  /** Conversation stage the lead is in after the event; null leaves it untouched. */
  conversationStage: 'qualifying' | 'meeting' | 'proposal' | 'negotiation' | 'won' | 'lost' | null
  /** Canonical `outcomes.stage` to record; null writes no outcome row. */
  outcomeStage: string | null
}

/**
 * The one allowed record per event. Meeting completion is deliberately not a
 * meeting booking and not a proposal: it is its own event with no canonical
 * stage change, so "completed" can never inflate the scheduled count.
 */
export const COMMERCIAL_EVENT_RECORDS: Record<CommercialLifecycleEvent, CommercialEventRecord> = {
  meeting_proposed: { actionType: 'MEETING_PROPOSED', conversationStage: null, outcomeStage: null },
  meeting_scheduled: { actionType: MEETING_EVENT, conversationStage: 'meeting', outcomeStage: 'meeting' },
  meeting_rescheduled: { actionType: 'MEETING_RESCHEDULED', conversationStage: 'meeting', outcomeStage: null },
  meeting_completed: { actionType: 'MEETING_COMPLETED', conversationStage: null, outcomeStage: null },
  meeting_cancelled: { actionType: 'MEETING_CANCELLED', conversationStage: null, outcomeStage: null },
  meeting_no_show: { actionType: 'MEETING_NO_SHOW', conversationStage: null, outcomeStage: null },
  opportunity_qualified: { actionType: 'OPPORTUNITY_CREATED', conversationStage: 'qualifying', outcomeStage: 'qualified_opportunity' },
  proposal_prepared: { actionType: 'PROPOSAL_PREPARED', conversationStage: null, outcomeStage: null },
  proposal_sent: { actionType: 'PROPOSAL_SENT', conversationStage: 'proposal', outcomeStage: 'proposal' },
  negotiation_started: { actionType: 'NEGOTIATION_STARTED', conversationStage: 'negotiation', outcomeStage: null },
  deferred: { actionType: 'OPPORTUNITY_DEFERRED', conversationStage: null, outcomeStage: 'deferred' },
  contract_won: { actionType: WIN_EVENT, conversationStage: 'won', outcomeStage: 'won' },
  contract_lost: { actionType: 'LEAD_LOST', conversationStage: 'lost', outcomeStage: 'lost' },
  contract_invoiced: { actionType: 'CONTRACT_INVOICED', conversationStage: null, outcomeStage: null },
  revenue_collected: { actionType: 'REVENUE_COLLECTED', conversationStage: null, outcomeStage: null },
}

export function isCommercialLifecycleEvent(value: string): value is CommercialLifecycleEvent {
  return Object.prototype.hasOwnProperty.call(COMMERCIAL_EVENT_RECORDS, value)
}

export function commercialEventRecord(event: CommercialLifecycleEvent): CommercialEventRecord {
  return COMMERCIAL_EVENT_RECORDS[event]
}

/** Stable per-event idempotency key: a repeated submit on the same UTC day is a no-op. */
export function commercialEventKey(leadId: string, event: CommercialLifecycleEvent, occurredAt: string): string {
  return `commercial:${event}:${leadId}:${outcomeEventDay(occurredAt)}`
}

export interface RecordCommercialEventInput {
  organizationId: string
  leadId: string
  event: CommercialLifecycleEvent
  occurredAt?: string | null
  actorType?: 'rep' | 'admin' | 'system' | 'integration'
  actorId?: string | null
  senderProfileId?: string | null
  /** Quoted client language or another source backing the event. */
  evidence?: readonly string[] | null
  source?: string | null
  metadata?: Record<string, unknown> | null
  /** Override the derived key; prefer the derived key so retries dedupe. */
  idempotencyKey?: string | null
  client?: DbClient
}

export interface RecordedCommercialEvent {
  actionId: string | null
  actionType: ActionEventType
  outcomeStage: string | null
  occurredAt: string
}

/**
 * Append one lifecycle event and, when the event means the lead reached a
 * canonical stage, record that stage idempotently. The action event is the
 * audit trail; the outcome row is the stage authority reports read.
 */
export async function recordCommercialEvent(
  client: DbClient,
  input: RecordCommercialEventInput,
): Promise<RecordedCommercialEvent> {
  const record = commercialEventRecord(input.event)
  const rawOccurredAt = input.occurredAt?.trim() ? String(input.occurredAt) : ''
  const parsedMs = rawOccurredAt ? Date.parse(rawOccurredAt) : Date.now()
  if (!Number.isFinite(parsedMs)) throw new Error('INVALID_OCCURRED_AT')
  const occurredAt = new Date(parsedMs).toISOString()

  const evidence = (input.evidence ?? []).map((item) => String(item).trim()).filter(Boolean).slice(0, 10)
  const actionId = await emitAction({
    orgId: input.organizationId,
    actionType: record.actionType,
    actorType: input.actorType ?? 'rep',
    actorId: input.actorId ?? null,
    senderProfileId: input.senderProfileId ?? null,
    leadId: input.leadId,
    executionStatus: 'sent',
    occurredAt,
    metadata: {
      event: input.event,
      evidence,
      source: input.source ?? 'conversation_workspace',
      ...(input.metadata ?? {}),
    },
    idempotencyKey: input.idempotencyKey ?? commercialEventKey(input.leadId, input.event, occurredAt),
    client,
  })

  if (record.outcomeStage) {
    await recordOutcomeEvent(client, {
      organizationId: input.organizationId,
      leadId: input.leadId,
      stage: record.outcomeStage,
      occurredAt,
    })
  }

  return { actionId, actionType: record.actionType, outcomeStage: record.outcomeStage, occurredAt }
}
