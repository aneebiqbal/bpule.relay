/**
 * Executive metric derivations.
 *
 * Pure functions over rows the revenue-intelligence API already reads. Every
 * result carries a basis so a manager can tell a recorded outcome from a
 * provider estimate, a partial telemetry sample, or a missing feed — no figure
 * is silently presented as fact.
 */

export type MetricBasis = 'ACTUAL' | 'ESTIMATE' | 'PARTIAL_ESTIMATE' | 'MISSING'

export const BASIS_LABEL: Record<MetricBasis, string> = {
  ACTUAL: 'Recorded',
  ESTIMATE: 'Estimate',
  PARTIAL_ESTIMATE: 'Partial estimate',
  MISSING: 'Missing data',
}

const round2 = (n: number): number => Math.round(n * 100) / 100

/** Numeric instant for timestamp comparison; null when absent or unparseable. */
function parseInstant(value: string | null): number | null {
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

// ── Draft approval and human editing ─────────────────────────────────────────

export interface DraftApprovalMetrics {
  total: number
  /** Generated but never reviewed: no disposition and no send time. */
  generatedOnly: number
  /** Drafts a human decided on (sent in some form, or rejected). */
  reviewed: number
  /** Reviewed drafts that were sent (unchanged, lightly edited, heavily edited, or sent without a label). */
  approved: number
  /** Sent drafts a human changed (light + heavy edits). */
  edited: number
  unchanged: number
  lightEdits: number
  heavyEdits: number
  rejected: number
  approvalRate: number | null
  editRate: number | null
  unchangedRate: number | null
  heavyEditRate: number | null
  rejectionRate: number | null
  basis: MetricBasis
}

/**
 * Draft approval + human edit rates over reviewed drafts only. Generated-only
 * drafts are excluded from the denominator: they were never decisions.
 */
export function draftApprovalMetrics(
  messages: ReadonlyArray<{ sendDisposition?: string | null; sentAt?: string | null }>,
): DraftApprovalMetrics {
  let unchanged = 0
  let lightEdits = 0
  let heavyEdits = 0
  let rejected = 0
  let unlabelledSent = 0
  let reviewed = 0

  for (const message of messages) {
    const disposition = message.sendDisposition
    if (!disposition && !message.sentAt) continue
    reviewed += 1
    if (disposition === 'SENT_UNCHANGED') unchanged += 1
    else if (disposition === 'LIGHT_EDIT') lightEdits += 1
    else if (disposition === 'HEAVY_EDIT') heavyEdits += 1
    else if (disposition === 'REJECTED') rejected += 1
    else unlabelledSent += 1
  }

  const approved = unchanged + lightEdits + heavyEdits + unlabelledSent
  const edited = lightEdits + heavyEdits
  const rate = (n: number): number | null => (reviewed > 0 ? n / reviewed : null)

  return {
    total: messages.length,
    generatedOnly: messages.length - reviewed,
    reviewed,
    approved,
    edited,
    unchanged,
    lightEdits,
    heavyEdits,
    rejected,
    approvalRate: rate(approved),
    editRate: rate(edited),
    unchangedRate: rate(unchanged),
    heavyEditRate: rate(heavyEdits),
    rejectionRate: rate(rejected),
    basis: reviewed > 0 ? 'ACTUAL' : 'MISSING',
  }
}

// ── AI cost per qualified opportunity ────────────────────────────────────────

export interface CostPerQualifiedOpportunity {
  costPerQualified: number | null
  totalCost: number
  qualified: number
  /** Share of AI calls that carry a cost figure. */
  costCoverage: number
  totalAiCalls: number
  basis: MetricBasis
  reason: string | null
}

/**
 * Recorded AI spend divided by qualified opportunities. Cost itself is an
 * estimate (provider pricing × measured tokens), so a fully covered figure is
 * labelled ESTIMATE, never ACTUAL; invoices stay the final truth.
 */
export function costPerQualifiedOpportunity(input: {
  totalCost: number
  qualified: number
  costCoverage: number
  totalAiCalls: number
}): CostPerQualifiedOpportunity {
  const { totalCost, qualified, costCoverage, totalAiCalls } = input
  const base = { totalCost: round2(totalCost), qualified, costCoverage, totalAiCalls }

  if (totalAiCalls === 0 || costCoverage === 0) {
    return { ...base, costPerQualified: null, basis: 'MISSING', reason: 'No recorded AI cost telemetry in this window.' }
  }
  if (qualified === 0) {
    return { ...base, costPerQualified: null, basis: 'MISSING', reason: 'No qualified opportunities recorded in this window.' }
  }

  const partial = costCoverage < 0.95
  return {
    ...base,
    costPerQualified: round2(totalCost / qualified),
    basis: partial ? 'PARTIAL_ESTIMATE' : 'ESTIMATE',
    reason: partial
      ? `Cost telemetry covers ${Math.round(costCoverage * 100)}% of AI calls; the true cost is at least this high.`
      : 'Provider-estimated cost across all recorded calls, including non-pipeline work; invoices remain the final truth.',
  }
}

// ── Conversations needing attention ──────────────────────────────────────────

export interface ConversationAttentionRow {
  leadId: string
  stage: string
  lastReplyAt: string | null
  lastSentAt: string | null
  followupCount: number
  reason: 'CLIENT_REPLIED_AWAITING_RESPONSE'
}

export interface ConversationAttention {
  /** Open threads where the prospect's last message is newer than ours. Oldest first. */
  replyAwaiting: ConversationAttentionRow[]
  openConversations: number
  /** Open threads whose timestamps are absent or unparseable — attention cannot be assessed. */
  unassessable: number
  basis: MetricBasis
}

/**
 * A conversation needs attention when it is not closed and the client replied
 * after our last outbound message (or replied when we never sent anything).
 * This is derived from stored timestamps only; it does not score or rank reps.
 */
export function conversationsNeedingAttention(
  conversations: ReadonlyArray<{
    leadId: string
    stage: string
    lastReplyAt?: string | null
    lastSentAt?: string | null
    followupCount?: number | null
    wonAt?: string | null
    lostAt?: string | null
  }>,
): ConversationAttention {
  const replyAwaiting: ConversationAttentionRow[] = []
  let openConversations = 0
  let unassessable = 0

  for (const conversation of conversations) {
    const closed = conversation.stage === 'won' || conversation.stage === 'lost' || Boolean(conversation.wonAt || conversation.lostAt)
    if (closed) continue
    openConversations += 1
    const lastReplyAt = conversation.lastReplyAt ?? null
    const lastSentAt = conversation.lastSentAt ?? null
    const replyMs = parseInstant(lastReplyAt)
    const sentMs = parseInstant(lastSentAt)
    // An unparseable timestamp is a data gap, not proof the thread is idle.
    if ((lastReplyAt && replyMs === null) || (lastSentAt && sentMs === null) || (!lastReplyAt && !lastSentAt)) {
      unassessable += 1
      continue
    }
    const waiting = replyMs !== null && (sentMs === null || replyMs > sentMs)
    if (waiting) {
      replyAwaiting.push({
        leadId: conversation.leadId,
        stage: conversation.stage,
        lastReplyAt,
        lastSentAt,
        followupCount: conversation.followupCount ?? 0,
        reason: 'CLIENT_REPLIED_AWAITING_RESPONSE',
      })
    }
  }

  replyAwaiting.sort((a, b) => parseInstant(a.lastReplyAt ?? null)! - parseInstant(b.lastReplyAt ?? null)!)

  return {
    replyAwaiting,
    openConversations,
    unassessable,
    basis: openConversations > 0 ? 'ACTUAL' : 'MISSING',
  }
}

// ── Drafts awaiting review ───────────────────────────────────────────────────

export interface PendingDraftRow {
  id: string
  leadId: string | null
  repId: string | null
  type: string | null
  createdAt: string
}

/** Generated messages nobody has reviewed yet, oldest first. */
export function pendingReviewDrafts(
  messages: ReadonlyArray<{ id: string; leadId?: string | null; repId?: string | null; type?: string | null; createdAt?: string | null; sendDisposition?: string | null; sentAt?: string | null }>,
): PendingDraftRow[] {
  return messages
    .filter((message) => !message.sendDisposition && !message.sentAt)
    .map((message) => ({
      id: message.id,
      leadId: message.leadId ?? null,
      repId: message.repId ?? null,
      type: message.type ?? null,
      createdAt: message.createdAt ?? '',
    }))
    .sort((a, b) => (parseInstant(a.createdAt) ?? 0) - (parseInstant(b.createdAt) ?? 0))
}

// ── Communication audit (message_feedback) ───────────────────────────────────

export interface DraftFlagMetrics {
  /** Outbound messages carrying generated or sent copy — the flaggable population. */
  generatedMessages: number
  /** Distinct flagged messages, human preference only. */
  flaggedMessages: number
  flagRate: number | null
  basis: MetricBasis
}

/**
 * Share of generated outbound messages a rep/manager flagged as weak.
 * Denominator is flaggable messages, not every row: inbound replies cannot be
 * flagged. A flag is a human judgement, never a business outcome.
 */
export function draftFlagRate(
  messages: ReadonlyArray<{ id?: string | null; direction?: string | null; draftText?: string | null; sentText?: string | null }>,
  feedback: ReadonlyArray<{ messageId?: string | null; signalType?: string | null }>,
): DraftFlagMetrics {
  const generated = messages.filter(
    (message) => message.direction !== 'inbound' && Boolean(message.draftText || message.sentText),
  )
  const flaggedIds = new Set(
    feedback
      .filter((row) => row.signalType === 'HUMAN_PREFERENCE' && row.messageId)
      .map((row) => row.messageId as string),
  )
  const flaggedMessages = generated.filter((message) => message.id && flaggedIds.has(message.id)).length
  return {
    generatedMessages: generated.length,
    flaggedMessages,
    flagRate: generated.length > 0 ? flaggedMessages / generated.length : null,
    basis: generated.length > 0 ? 'ACTUAL' : 'MISSING',
  }
}

export interface ManagerApprovalMetrics {
  flags: number
  approved: number
  dismissed: number
  open: number
  /** Flags with a manager decision (approved + dismissed). */
  decided: number
  approvalRate: number | null
  basis: MetricBasis
  reason: string | null
}

/**
 * Manager approval over decided flags. OPEN flags are excluded from the
 * denominator: they are awaiting a decision, not a negative one.
 */
export function managerApprovalRate(
  feedback: ReadonlyArray<{ signalType?: string | null; status?: string | null }>,
): ManagerApprovalMetrics {
  const flags = feedback.filter((row) => row.signalType === 'HUMAN_PREFERENCE')
  const approved = flags.filter((row) => row.status === 'APPROVED').length
  const dismissed = flags.filter((row) => row.status === 'DISMISSED').length
  const open = flags.filter((row) => row.status === 'OPEN').length
  const decided = approved + dismissed
  return {
    flags: flags.length,
    approved,
    dismissed,
    open,
    decided,
    approvalRate: decided > 0 ? approved / decided : null,
    basis: decided > 0 ? 'ACTUAL' : 'MISSING',
    reason: decided > 0
      ? null
      : flags.length > 0
        ? 'No flag has a manager decision yet.'
        : 'No human-preference flags recorded.',
  }
}

export interface RecurringProblem {
  reason: string
  count: number
}

export interface RecurringProblems {
  totalFlags: number
  /** Free-text reasons at or above the recurrence threshold, most frequent first. */
  recurring: RecurringProblem[]
  threshold: number
  basis: MetricBasis
  reason: string | null
}

function normalizeReason(reason: string): string {
  return reason.trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Repeated weak-message reasons. `message_feedback` has no category column, so
 * recurrence clusters on the normalised free-text reason — no category is
 * inferred. Threshold 2 means "raised at least twice".
 */
export function recurringCommunicationProblems(
  feedback: ReadonlyArray<{ signalType?: string | null; reason?: string | null }>,
  threshold = 2,
): RecurringProblems {
  const counts = new Map<string, { reason: string; count: number }>()
  for (const row of feedback) {
    if (row.signalType !== 'HUMAN_PREFERENCE') continue
    const key = normalizeReason(row.reason ?? '')
    if (!key) continue
    const entry = counts.get(key) ?? { reason: (row.reason ?? '').trim(), count: 0 }
    entry.count += 1
    counts.set(key, entry)
  }
  const recurring = [...counts.values()]
    .filter((entry) => entry.count >= threshold)
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
  const totalFlags = feedback.filter((row) => row.signalType === 'HUMAN_PREFERENCE').length
  return {
    totalFlags,
    recurring,
    threshold,
    basis: totalFlags > 0 ? 'ACTUAL' : 'MISSING',
    reason: totalFlags > 0 ? null : 'No human-preference flags recorded.',
  }
}

export interface CoachingCompletion {
  /** REVIEW tasks are the coaching tasks a manager's coaching note opens. */
  tasks: number
  completed: number
  cancelled: number
  open: number
  completionRate: number | null
  basis: MetricBasis
  reason: string | null
}

/**
 * Coaching completion over REVIEW tasks. DONE / all REVIEW tasks; cancelled
 * tasks stay in the denominator and are reported separately so a cancelled
 * task is never counted as coaching done.
 */
export function coachingCompletion(
  tasks: ReadonlyArray<{ kind?: string | null; status?: string | null }>,
): CoachingCompletion {
  const coaching = tasks.filter((task) => task.kind === 'REVIEW')
  const completed = coaching.filter((task) => task.status === 'DONE').length
  const cancelled = coaching.filter((task) => task.status === 'CANCELLED').length
  const open = coaching.length - completed - cancelled
  return {
    tasks: coaching.length,
    completed,
    cancelled,
    open,
    completionRate: coaching.length > 0 ? completed / coaching.length : null,
    basis: coaching.length > 0 ? 'ACTUAL' : 'MISSING',
    reason: coaching.length > 0 ? null : 'No coaching (REVIEW) tasks recorded.',
  }
}

// ── Late-funnel progression ──────────────────────────────────────────────────

export interface CommercialProgression {
  qualifiedConversations: number
  meetings: number
  opportunities: number
  /** Lead-linked client_contracts rows that are not written off. */
  wonContracts: number
  writtenOff: number
  agreedValue: number
  collectedValue: number
  basis: MetricBasis
  gap: string | null
}

/**
 * Late-funnel counts from their canonical authorities:
 * - qualified conversations: relay_events INTENT_DETECTED / CONVERSATION_ADVANCED
 * - meetings: action_events MEETING_BOOKED (never lead status)
 * - opportunities: action_events OPPORTUNITY_CREATED
 * - won contracts: client_contracts, agreed value separate from collected
 * Lead status is not used as a meeting or opportunity signal.
 */
export function commercialProgression(input: {
  qualifiedConversations: number
  actionEvents: ReadonlyArray<{ actionType?: string | null; executionStatus?: string | null }>
  contracts: ReadonlyArray<{ status?: string | null; contractValue?: number | null; collectedValue?: number | null }>
}): CommercialProgression {
  const actionable = input.actionEvents.filter((event) => event.executionStatus !== 'failed')
  const meetings = actionable.filter((event) => event.actionType === 'MEETING_BOOKED').length
  const opportunities = actionable.filter((event) => event.actionType === 'OPPORTUNITY_CREATED').length
  const won = input.contracts.filter((row) => row.status !== 'written_off')
  const writtenOff = input.contracts.length - won.length
  const agreedValue = round2(won.reduce((sum, row) => sum + (row.contractValue ?? 0), 0))
  const collectedValue = round2(won.reduce((sum, row) => sum + (row.collectedValue ?? 0), 0))
  const hasTelemetry = input.actionEvents.length > 0 || input.contracts.length > 0 || input.qualifiedConversations > 0
  const gap = input.actionEvents.length === 0
    ? 'No action_events in this window; meetings and opportunities are unassessed, not zero.'
    : null
  return {
    qualifiedConversations: input.qualifiedConversations,
    meetings,
    opportunities,
    wonContracts: won.length,
    writtenOff,
    agreedValue,
    collectedValue,
    basis: hasTelemetry ? 'ACTUAL' : 'MISSING',
    gap,
  }
}

// ── Product / capability interest ────────────────────────────────────────────

export interface CapabilityInterest {
  totalLeads: number
  /** Leads whose canonical intelligence names at least one requested capability. */
  withData: number
  missing: number
  coverage: number
  byCapability: Array<{ capability: string; count: number }>
  basis: MetricBasis
}

function capabilitiesFromCanonical(canonicalIntelligence: unknown): string[] {
  const root = canonicalIntelligence && typeof canonicalIntelligence === 'object'
    ? (canonicalIntelligence as Record<string, unknown>)
    : {}
  const packet = root.v3DecisionPacket && typeof root.v3DecisionPacket === 'object'
    ? (root.v3DecisionPacket as Record<string, unknown>)
    : null
  const facts = packet && typeof packet.sourceFacts === 'object'
    ? (packet.sourceFacts as Record<string, unknown>)
    : null
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value.trim()) capabilities.add(value.trim())
  }

  const capabilities = new Set<string>()
  // Explicit requests from the decision episodes.
  const episodes = packet && Array.isArray(packet.episodes) ? packet.episodes : []
  for (const episode of episodes) {
    const list = episode && typeof episode === 'object'
      ? (episode as Record<string, unknown>).requestedCapabilities
      : null
    if (!Array.isArray(list)) continue
    for (const item of list) add(item)
  }
  // Deterministic buyer/hiring needs.
  if (facts && Array.isArray(facts.capabilityNeeds)) {
    for (const item of facts.capabilityNeeds) add(item)
  }
  // The technology context is populated for essentially every lead; reading it
  // is what keeps a real capability from being reported as "no data".
  // `domains` is deliberately excluded — it carries industry names, not needs.
  const tech = facts && typeof facts.technologyContext === 'object'
    ? (facts.technologyContext as Record<string, unknown>)
    : null
  if (tech) {
    for (const key of ['languages', 'frameworks', 'platforms'] as const) {
      const list = tech[key]
      if (Array.isArray(list)) for (const item of list) add(item)
    }
  }
  return [...capabilities]
}

/**
 * Counts which capabilities prospects asked for, one vote per lead per
 * capability. Only leads scored by the V3 decision packet carry this data;
 * coverage says how many do, so a low count is never read as zero demand.
 */
export function capabilityInterest(
  leads: ReadonlyArray<{ canonicalIntelligence?: unknown }>,
): CapabilityInterest {
  const counts = new Map<string, number>()
  let withData = 0

  for (const lead of leads) {
    const capabilities = capabilitiesFromCanonical(lead.canonicalIntelligence)
    if (capabilities.length === 0) continue
    withData += 1
    for (const capability of capabilities) {
      counts.set(capability, (counts.get(capability) ?? 0) + 1)
    }
  }

  const totalLeads = leads.length
  const coverage = totalLeads > 0 ? withData / totalLeads : 0
  return {
    totalLeads,
    withData,
    missing: totalLeads - withData,
    coverage,
    byCapability: [...counts.entries()]
      .map(([capability, count]) => ({ capability, count }))
      .sort((a, b) => b.count - a.count || a.capability.localeCompare(b.capability)),
    // Recorded requested capabilities are actual; `coverage` says how much of
    // the lead population they describe, so partial coverage stays visible.
    basis: withData > 0 ? 'ACTUAL' : 'MISSING',
  }
}
