/**
 * Canonical sales funnel.
 *
 * One pure derivation over rows the system already stores, so every surface can
 * report the same distinct counts with the same denominators. A metric is a
 * real count (0 is an actual zero) only when an authority for it exists; a
 * metric with no authority is `null` and named in `missingTracking`, never
 * presented as zero.
 *
 * Authorities (src/lib/sales/meetings.ts, src/lib/sales/outcomes.ts):
 *   - messages sent / contacted / inbound / replying — `messages`
 *   - connections accepted — `leads.connection_accepted_at`, `outcomes`
 *   - meaningful conversations / positive commercial replies — `outcomes`,
 *     `conversation_states`
 *   - qualified opportunities — `outcomes`, `conversation_states`,
 *     `OPPORTUNITY_CREATED` action events
 *   - meetings scheduled — `MEETING_BOOKED` action events, `outcomes`,
 *     `conversation_states`
 *   - proposals — `outcomes`, `conversation_states`
 *   - contracts won / agreed / collected — `client_contracts`, `CLIENT_WON`
 *     action events, `outcomes`
 *
 * Meeting proposals, reschedules, completions, cancellations and no-shows are
 * distinct action-event types, so a completed meeting is never presented as a
 * booking. Invoiced value has an authority (`client_contracts.invoiced_amount`);
 * when no invoice has been recorded it is `null` and named in `missingTracking`.
 */
import type { DbClient } from '@/lib/db/types'
import { isBetterOutcome, outcomeFromConversationStage, outcomeFromStoredStage, type SalesOutcome } from './outcomes'
import { MEETING_EVENT, WIN_EVENT } from './meetings'

export interface FunnelMessageRow {
  leadId: string | null
  direction: string | null
}

export interface FunnelLeadRow {
  id: string
  connectionAcceptedAt?: string | null
}

export interface FunnelOutcomeRow {
  leadId: string | null
  stage: string | null
}

export interface FunnelConversationRow {
  leadId: string
  stage?: string | null
}

export interface FunnelActionRow {
  leadId?: string | null
  actionType?: string | null
  executionStatus?: string | null
}

export interface FunnelContractRow {
  leadId?: string | null
  status?: string | null
  contractValue?: number | null
  invoicedValue?: number | null
  collectedValue?: number | null
}

export interface FunnelEvidence {
  messages: readonly FunnelMessageRow[]
  leads: readonly FunnelLeadRow[]
  outcomes: readonly FunnelOutcomeRow[]
  conversations: readonly FunnelConversationRow[]
  actionEvents: readonly FunnelActionRow[]
  contracts: readonly FunnelContractRow[]
}

export interface FunnelCohort {
  leads: number
  contacted: number
  accepted: number
  replied: number
}

export interface CanonicalFunnel {
  messagesSent: number
  uniqueContacted: number
  connectionsAccepted: number
  inboundMessages: number
  uniqueReplyProspects: number
  meaningfulConversations: number
  positiveCommercialReplies: number
  qualifiedOpportunities: number
  meetingsProposed: number
  meetingsScheduled: number
  meetingsRescheduled: number
  meetingsCompleted: number
  meetingsCancelled: number
  meetingsNoShow: number
  proposalsPrepared: number
  proposals: number
  negotiations: number
  deferred: number
  contractsWon: number
  agreedValue: number | null
  invoicedValue: number | null
  collectedRevenue: number | null
  /** Metric keys with no tracking authority; their value is null. */
  missingTracking: string[]
  cohort: FunnelCohort
}

/** Stored outcome stages the taxonomy actually defines; legacy stages are ignored. */
const CANONICAL_STORED_STAGES = new Set([
  'won', 'qualified_opportunity', 'meeting', 'proposal',
  'positive_commercial_reply', 'connection_accepted', 'no_response',
  'negative', 'lost', 'deferred', 'do_not_contact', 'replied',
])

/** Replies that close the conversation are not meaningful conversations. */
const REFUSALS: ReadonlySet<SalesOutcome> = new Set<SalesOutcome>(['NEGATIVE', 'DO_NOT_CONTACT', 'LOST'])

function idOf(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.length > 0
}

/** Best canonical outcome per lead across outcomes, conversation state and action events. */
export function bestOutcomeByLead(evidence: FunnelEvidence): Map<string, SalesOutcome> {
  const byLead = new Map<string, SalesOutcome>()
  const consider = (leadId: string | null | undefined, outcome: SalesOutcome): void => {
    if (!idOf(leadId)) return
    const prev = byLead.get(leadId)
    if (!prev || isBetterOutcome(outcome, prev)) byLead.set(leadId, outcome)
  }
  for (const row of evidence.outcomes) {
    if (row.stage && CANONICAL_STORED_STAGES.has(row.stage)) consider(row.leadId, outcomeFromStoredStage(row.stage))
  }
  for (const row of evidence.conversations) {
    if (row.stage) consider(row.leadId, outcomeFromConversationStage(row.stage))
  }
  for (const event of evidence.actionEvents) {
    if (event.executionStatus === 'failed') continue
    if (event.actionType === MEETING_EVENT) consider(event.leadId, 'MEETING')
    else if (event.actionType === WIN_EVENT) consider(event.leadId, 'WON')
    else if (event.actionType === 'OPPORTUNITY_CREATED') consider(event.leadId, 'QUALIFIED_OPPORTUNITY')
  }
  return byLead
}

/**
 * Distinct counts over one consistent cohort. Message counts are rows; every
 * prospect count is a distinct lead id. Acceptance alone is never the headline:
 * messages sent, unique contacted and inbound replies are reported beside it.
 */
export function buildCanonicalFunnel(evidence: FunnelEvidence): CanonicalFunnel {
  const best = bestOutcomeByLead(evidence)

  const outbound = evidence.messages.filter((m) => m.direction === 'outbound')
  const inbound = evidence.messages.filter((m) => m.direction === 'inbound')
  const contacted = new Set(outbound.map((m) => m.leadId).filter(idOf))
  const repliers = new Set(inbound.map((m) => m.leadId).filter(idOf))

  const accepted = new Set<string>()
  for (const lead of evidence.leads) if (lead.connectionAcceptedAt) accepted.add(lead.id)
  for (const row of evidence.outcomes) {
    if (row.stage === 'connection_accepted' && idOf(row.leadId)) accepted.add(row.leadId)
  }

  // A meaningful conversation is a reply that is not a refusal/opt-out/loss.
  let meaningfulConversations = 0
  for (const leadId of repliers) {
    const outcome = best.get(leadId)
    if (outcome && !REFUSALS.has(outcome)) meaningfulConversations += 1
  }

  const positiveCommercial = new Set<string>()
  for (const row of evidence.outcomes) {
    if (row.stage === 'positive_commercial_reply' && idOf(row.leadId)) positiveCommercial.add(row.leadId)
  }
  for (const row of evidence.conversations) {
    if (row.stage === 'interested') positiveCommercial.add(row.leadId)
  }

  const qualified = new Set<string>()
  for (const row of evidence.outcomes) {
    if (row.stage === 'qualified_opportunity' && idOf(row.leadId)) qualified.add(row.leadId)
  }
  for (const row of evidence.conversations) {
    if (row.stage === 'qualifying' || row.stage === 'negotiation') qualified.add(row.leadId)
  }
  for (const event of evidence.actionEvents) {
    if (event.actionType === 'OPPORTUNITY_CREATED' && event.executionStatus !== 'failed' && idOf(event.leadId)) {
      qualified.add(event.leadId)
    }
  }

  const actionableEvents = evidence.actionEvents.filter((event) => event.executionStatus !== 'failed')
  const distinctLeadsForType = (actionType: string): Set<string> => {
    const leads = new Set<string>()
    for (const event of actionableEvents) {
      if (event.actionType === actionType && idOf(event.leadId)) leads.add(event.leadId)
    }
    return leads
  }

  // A meeting proposal, booking, reschedule, completion, cancellation and
  // no-show are distinct event types. Completion never counts as a booking and
  // a booking never counts as a completion.
  const meetingsProposed = distinctLeadsForType('MEETING_PROPOSED')
  const meetingsRescheduled = distinctLeadsForType('MEETING_RESCHEDULED')
  const meetingsCompleted = distinctLeadsForType('MEETING_COMPLETED')
  const meetingsCancelled = distinctLeadsForType('MEETING_CANCELLED')
  const meetingsNoShow = distinctLeadsForType('MEETING_NO_SHOW')
  const proposalsPrepared = distinctLeadsForType('PROPOSAL_PREPARED')
  const negotiations = distinctLeadsForType('NEGOTIATION_STARTED')
  const deferred = distinctLeadsForType('OPPORTUNITY_DEFERRED')

  const meetingsScheduled = distinctLeadsForType(MEETING_EVENT)
  for (const row of evidence.outcomes) {
    if (row.stage === 'meeting' && idOf(row.leadId)) meetingsScheduled.add(row.leadId)
  }
  for (const row of evidence.conversations) {
    if (row.stage === 'meeting') meetingsScheduled.add(row.leadId)
  }

  const proposals = new Set<string>()
  for (const row of evidence.outcomes) {
    if (row.stage === 'proposal' && idOf(row.leadId)) proposals.add(row.leadId)
  }
  for (const row of evidence.conversations) {
    if (row.stage === 'proposal' || row.stage === 'negotiation') proposals.add(row.leadId)
  }
  for (const event of actionableEvents) {
    if (event.actionType === 'PROPOSAL_SENT' && idOf(event.leadId)) proposals.add(event.leadId)
  }

  const won = new Set<string>()
  let agreedValue = 0
  let invoicedValue = 0
  let collectedRevenue = 0
  let hasContract = false
  let hasInvoice = false
  let hasCollection = false
  for (const row of evidence.contracts) {
    if (!idOf(row.leadId) || row.status === 'written_off') continue
    won.add(row.leadId)
    hasContract = true
    agreedValue += row.contractValue ?? 0
    if (row.invoicedValue != null) {
      hasInvoice = true
      invoicedValue += row.invoicedValue
    }
    if (row.collectedValue != null) {
      hasCollection = true
      collectedRevenue += row.collectedValue
    }
  }
  for (const row of evidence.outcomes) {
    if (row.stage === 'won' && idOf(row.leadId)) won.add(row.leadId)
  }
  for (const event of actionableEvents) {
    if (event.actionType === WIN_EVENT && idOf(event.leadId)) won.add(event.leadId)
  }

  const missingTracking: string[] = []
  if (!hasInvoice) missingTracking.push('invoicedValue')

  return {
    messagesSent: outbound.length,
    uniqueContacted: contacted.size,
    connectionsAccepted: accepted.size,
    inboundMessages: inbound.length,
    uniqueReplyProspects: repliers.size,
    meaningfulConversations,
    positiveCommercialReplies: positiveCommercial.size,
    qualifiedOpportunities: qualified.size,
    meetingsProposed: meetingsProposed.size,
    meetingsScheduled: meetingsScheduled.size,
    meetingsRescheduled: meetingsRescheduled.size,
    meetingsCompleted: meetingsCompleted.size,
    meetingsCancelled: meetingsCancelled.size,
    meetingsNoShow: meetingsNoShow.size,
    proposalsPrepared: proposalsPrepared.size,
    proposals: proposals.size,
    negotiations: negotiations.size,
    deferred: deferred.size,
    contractsWon: won.size,
    agreedValue: hasContract ? Math.round(agreedValue * 100) / 100 : null,
    invoicedValue: hasInvoice ? Math.round(invoicedValue * 100) / 100 : null,
    collectedRevenue: hasCollection ? Math.round(collectedRevenue * 100) / 100 : null,
    missingTracking,
    cohort: {
      leads: evidence.leads.length,
      contacted: contacted.size,
      accepted: accepted.size,
      replied: repliers.size,
    },
  }
}

const CAP = 5000

/**
 * Bounded, org-scoped read of every funnel authority. Callers decide how a
 * failed read is surfaced; the qa-views route isolates it per section.
 * shortcut: 5000 rows per table, raise when an org outgrows it.
 */
export async function loadFunnelEvidence(client: DbClient, orgId: string): Promise<FunnelEvidence> {
  const [messages, leads, outcomes, conversations, actionEvents, contracts] = await Promise.all([
    client.from('messages').select('lead_id, direction').eq('organization_id', orgId).limit(CAP),
    client.from('leads').select('id, connection_accepted_at').eq('organization_id', orgId).limit(CAP),
    client.from('outcomes').select('lead_id, stage').eq('organization_id', orgId).limit(CAP),
    client.from('conversation_states').select('lead_id, stage').eq('organization_id', orgId).limit(CAP),
    client
      .from('action_events')
      .select('lead_id, action_type, execution_status')
      .eq('organization_id', orgId)
      .in('action_type', [
        MEETING_EVENT,
        'MEETING_PROPOSED',
        'MEETING_RESCHEDULED',
        'MEETING_COMPLETED',
        'MEETING_CANCELLED',
        'MEETING_NO_SHOW',
        'PROPOSAL_PREPARED',
        'PROPOSAL_SENT',
        'NEGOTIATION_STARTED',
        'OPPORTUNITY_DEFERRED',
        'OPPORTUNITY_CREATED',
        WIN_EVENT,
      ])
      .limit(CAP),
    client
      .from('client_contracts')
      .select('lead_id, status, budget_earned, invoiced_amount, collected_amount')
      .eq('organization_id', orgId)
      .limit(CAP),
  ])
  if (messages.error) throw messages.error
  if (leads.error) throw leads.error
  if (outcomes.error) throw outcomes.error
  if (conversations.error) throw conversations.error
  if (actionEvents.error) throw actionEvents.error
  if (contracts.error) throw contracts.error

  return {
    messages: ((messages.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      leadId: (row.lead_id as string | null) ?? null,
      direction: (row.direction as string | null) ?? null,
    })),
    leads: ((leads.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: row.id as string,
      connectionAcceptedAt: (row.connection_accepted_at as string | null) ?? null,
    })),
    outcomes: ((outcomes.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      leadId: (row.lead_id as string | null) ?? null,
      stage: (row.stage as string | null) ?? null,
    })),
    conversations: ((conversations.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      leadId: row.lead_id as string,
      stage: (row.stage as string | null) ?? null,
    })),
    actionEvents: ((actionEvents.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      leadId: (row.lead_id as string | null) ?? null,
      actionType: (row.action_type as string | null) ?? null,
      executionStatus: (row.execution_status as string | null) ?? null,
    })),
    contracts: ((contracts.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      leadId: (row.lead_id as string | null) ?? null,
      status: (row.status as string | null) ?? null,
      contractValue: (row.budget_earned as number | null) ?? null,
      invoicedValue: (row.invoiced_amount as number | null) ?? null,
      collectedValue: (row.collected_amount as number | null) ?? null,
    })),
  }
}
