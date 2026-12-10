import type { RelayQueue, RelayTask, Message } from '@/lib/domain/types'
import type { Lead } from '@/lib/domain/types'
import { deriveNextLeadAction } from './lead-state-machine'
import { resolveConversationIntent } from '@/lib/conversation/intent'
import { detectMeetingCoordination, type CommercialProgressionSignal } from './meeting-coordination'
import type { LeadDetail } from '@/lib/store/types'

export type NextBestActionType =
  | 'REPLY_NOW'
  | 'SEND_CONNECTION'
  | 'SEND_FIRST_DM'
  | 'SEND_FOLLOWUP'
  | 'REVIEW_REFERRAL'
  | 'APPLY_UPWORK'
  | 'RESUME_DRAFT'
  | 'MEETING_COORDINATION'
  | 'OPPORTUNITY_ASSESSMENT'
  | 'NO_ACTION'
  | 'RESEARCH'
  | 'WAIT'

export type NextBestActionChannel =
  | 'LINKEDIN'
  | 'UPWORK'
  | 'INBOUND'
  | 'EMAIL'
  | 'EMAIL_FUTURE'

export interface NextBestAction {
  leadId: string | null
  jobId: string | null
  channel: NextBestActionChannel
  action: NextBestActionType
  priority: number
  reason: string
  dueAt: string | null
  senderProfile: string | null
  confidence: number
  title: string
  subtitle: string
  /**
   * Raw proposed meeting time from the client's own message. Never a confirmed
   * booking: absent when no time was stated or the request has expired.
   */
  proposedTime?: string | null
}

export interface NextBestActionInput {
  queue: RelayQueue
  leads: Lead[]
  messagesByLead: Map<string, Message[]>
  /**
   * Leads with an active suppression row. Step 2 below derives actions from raw
   * leads, so without this the suppression that buildRelayQueue applies would
   * be silently bypassed. Same authority as the queue (§24).
   */
  suppressedLeadIds?: ReadonlySet<string>
  now?: number
}

/**
 * Canonical ranking layer over existing queue-engine and lead-state-machine.
 *
 * Input: the already-computed RelayQueue (from buildRelayQueue) plus raw lead data.
 * Output: a flat, priority-sorted list of NextBestAction items.
 *
 * No AI calls. No new state models. Pure ranking over stored intelligence.
 */
export function rankNextActions(input: NextBestActionInput): NextBestAction[] {
  const now = input.now ?? Date.now()
  const actions: NextBestAction[] = []
  const seenLeads = new Set<string>()
  const progressionByLead = buildProgressionMap(input, now)

  // 1. Tasks already ranked by buildRelayQueue — trust their priority order
  for (const task of input.queue.tasks) {
    if (task.entityType === 'lead' && task.entityId) {
      if (seenLeads.has(task.entityId)) continue
      seenLeads.add(task.entityId)

      const action = taskToAction(task, input, now)
      const progressed = applyProgression(action, progressionByLead.get(task.entityId))
      if (progressed) actions.push(progressed)
    } else if (task.entityType === 'job' && task.entityId) {
      actions.push(jobTaskToAction(task, now))
    }
  }

  // 2. Catch any leads not in the queue but needing action
  for (const lead of input.leads) {
    if (seenLeads.has(lead.id)) continue
    if (input.suppressedLeadIds?.has(lead.id)) continue
    if (isTerminalLead(lead)) continue

    // Build minimal LeadDetail from Lead + messages for deriveNextLeadAction
    const messages = input.messagesByLead.get(lead.id) ?? []
    const leadDetail: LeadDetail = {
      ...lead,
      messages,
      outcomes: [],
      followupCount: (lead as any).followupCount ?? 0,
    }
    const leadAction = deriveNextLeadAction(leadDetail, now)
    if (!leadAction.requiresAction) continue

    const channel: NextBestActionChannel = lead.direction === 'inbound' ? 'INBOUND' : 'LINKEDIN'
    const nbaAction = leadActionToNba(leadAction, leadDetail, channel, now)
    const progressed = applyProgression(nbaAction, progressionByLead.get(lead.id))
    if (progressed) actions.push(progressed)
  }

  // 3. Sort: reply first, then follow-ups ahead of fresh research, then priority
  actions.sort((a, b) => {
    // Incoming replies always win
    if (a.action === 'REPLY_NOW' && b.action !== 'REPLY_NOW') return -1
    if (b.action === 'REPLY_NOW' && a.action !== 'REPLY_NOW') return 1
    // A due follow-up on a live conversation outranks fresh prospecting.
    // Collection is the only work that can wait; a thread already in motion
    // cannot. This is the product contract, not a priority tweak.
    const isResearch = (action: NextBestActionType) => action === 'RESEARCH' || action === 'WAIT'
    if (a.action === 'SEND_FOLLOWUP' && isResearch(b.action)) return -1
    if (b.action === 'SEND_FOLLOWUP' && isResearch(a.action)) return 1
    // Commercial progression outranks collection: a meeting request or a
    // disclosed problem is the live opportunity, research can wait.
    const isProgression = (action: NextBestActionType) =>
      action === 'MEETING_COORDINATION' || action === 'OPPORTUNITY_ASSESSMENT'
    if (isProgression(a.action) && isResearch(b.action)) return -1
    if (isProgression(b.action) && isResearch(a.action)) return 1
    // Then by priority score
    if (b.priority !== a.priority) return b.priority - a.priority
    // Then by due date (sooner first)
    if (a.dueAt && b.dueAt) return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime()
    if (a.dueAt) return -1
    if (b.dueAt) return 1
    return 0
  })

  return actions
}

function taskToAction(task: RelayTask, input: NextBestActionInput, _now: number): NextBestAction | null {
  const lead = input.leads.find((l) => l.id === task.entityId)
  const channel: NextBestActionChannel =
    task.kind === 'inbound_opportunity' ? 'INBOUND'
      : task.kind === 'job_worth_apply' ? 'UPWORK'
      : 'LINKEDIN'

  let action: NextBestActionType
  switch (task.kind) {
    case 'reply_needed':
    case 'inbound_opportunity':
      action = 'REPLY_NOW'
      break
    case 'meeting_coordination':
      action = 'MEETING_COORDINATION'
      break
    case 'opportunity_assessment':
      action = 'OPPORTUNITY_ASSESSMENT'
      break
    case 'followup_due':
      action = 'SEND_FOLLOWUP'
      break
    case 'connection_dm_due':
      action = 'SEND_FIRST_DM'
      break
    case 'high_fit_lead':
      action = 'RESEARCH'
      break
    case 'new_opportunity':
      action = 'RESEARCH'
      break
    case 'admin_review':
      action = 'WAIT'
      break
    case 'lead_going_cold':
      action = 'RESEARCH'
      break
    default:
      action = 'WAIT'
  }

  return {
    leadId: task.entityId,
    jobId: null,
    channel,
    action,
    priority: task.priorityScore,
    reason: task.whyItMatters,
    dueAt: task.createdAt ?? null,
    senderProfile: lead?.senderProfileId ?? null,
    confidence: task.recommendation.confidence,
    title: task.title,
    subtitle: task.subtitle,
  }
}

function jobTaskToAction(task: RelayTask, now: number): NextBestAction {
  const action: NextBestActionType =
    task.kind === 'proposal_ready' ? 'RESUME_DRAFT'
      : task.kind === 'job_worth_apply' ? 'APPLY_UPWORK'
      : 'WAIT'

  return {
    leadId: null,
    jobId: task.entityId,
    channel: 'UPWORK',
    action,
    priority: task.priorityScore,
    reason: task.whyItMatters,
    dueAt: task.createdAt ?? null,
    senderProfile: null,
    confidence: 0.5,
    title: task.title,
    subtitle: task.subtitle,
  }
}

function leadActionToNba(
  leadAction: ReturnType<typeof deriveNextLeadAction>,
  lead: LeadDetail,
  channel: NextBestActionChannel,
  now: number,
): NextBestAction | null {
  let action: NextBestActionType
  let priority: number

  switch (leadAction.action) {
    case 'SEND_REPLY':
      action = 'REPLY_NOW'
      priority = 100
      break
    case 'SEND_CONNECTION':
      action = 'SEND_CONNECTION'
      priority = 80
      break
    case 'SEND_DM':
      action = 'SEND_FIRST_DM'
      priority = 75
      break
    case 'SEND_FOLLOWUP':
      action = 'SEND_FOLLOWUP'
      priority = 70
      break
    case 'REVIEW':
      action = 'RESEARCH'
      priority = 50
      break
    default:
      return null
  }

  return {
    leadId: lead.id,
    jobId: null,
    channel,
    action,
    priority,
    reason: leadAction.reason,
    dueAt: leadAction.followupDue ? new Date(now).toISOString() : null,
    senderProfile: lead.senderProfileId ?? null,
    confidence: 0.5,
    title: lead.company,
    subtitle: lead.contactName ?? leadAction.primaryLabel,
  }
}

/**
 * One deterministic read of each lead's latest inbound message. A meeting
 * request or a disclosed problem is commercial progression and outranks the
 * ordinary queue task; a decline/deferral/opt-out suppresses outreach.
 */
function buildProgressionMap(
  input: NextBestActionInput,
  now: number,
): Map<string, CommercialProgressionSignal> {
  const map = new Map<string, CommercialProgressionSignal>()
  for (const [leadId, messages] of input.messagesByLead) {
    const inbound = messages
      .filter((m) => m.direction === 'inbound' && (m.sentText ?? m.draftText ?? '').trim())
      .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))
    if (inbound.length === 0) continue
    const texts = inbound.map((m) => (m.sentText ?? m.draftText ?? '').trim())
    const intent = resolveConversationIntent(texts)
    const latest = inbound[inbound.length - 1]
    const signal = detectMeetingCoordination({
      text: texts[texts.length - 1] ?? '',
      sentAt: latest.sentAt ?? latest.createdAt,
      now,
      declined: intent.declined,
      deferred: intent.deferred,
    })
    if (signal.action !== null || signal.requestedChannel) map.set(leadId, signal)
  }

  // Inbound-first leads keep their opening message on the lead, not in the
  // thread map. A meeting request there is still a request.
  for (const lead of input.leads) {
    const opening = lead.inboundMessage?.trim()
    if (!opening || map.has(lead.id)) continue
    const intent = resolveConversationIntent([opening])
    const signal = detectMeetingCoordination({
      text: opening,
      sentAt: lead.createdAt,
      now,
      declined: intent.declined,
      deferred: intent.deferred,
    })
    if (signal.action !== null || signal.requestedChannel) map.set(lead.id, signal)
  }
  return map
}

function applyProgression(
  action: NextBestAction | null,
  signal: CommercialProgressionSignal | undefined,
): NextBestAction | null {
  if (!action) return null
  if (!signal) return action
  if (signal.action === 'NO_ACTION') return null
  const channel: NextBestActionChannel = signal.requestedChannel === 'EMAIL' ? 'EMAIL' : action.channel
  if (!signal.action) return { ...action, channel }
  return {
    ...action,
    action: signal.action,
    priority: signal.priority,
    reason: signal.reason,
    channel,
    proposedTime: signal.proposedTime,
  }
}

function isTerminalLead(lead: Lead): boolean {
  return lead.status === 'won' || lead.status === 'lost' || lead.status === 'dead' || lead.status === 'no'
}

/**
 * Get the single highest-priority action for a rep.
 * Returns null if nothing needs attention.
 */
export function getNextBestAction(input: NextBestActionInput): NextBestAction | null {
  const ranked = rankNextActions(input)
  return ranked[0] ?? null
}

/**
 * Get top N actions for the rep home view.
 */
export function getTopActions(input: NextBestActionInput, n = 8): NextBestAction[] {
  return rankNextActions(input).slice(0, n)
}
