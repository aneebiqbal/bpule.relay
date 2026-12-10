/**
 * Opportunity recovery — canonical projection of real inbound signals.
 *
 * Pure and deterministic: it reads stored leads + messages (no AI, no DB) and
 * classifies the inbound signals a rep can act on. Protection is the existing
 * authority — terminal status, the client's own decline
 * (`resolveConversationIntent`, the same rule `leadClosedForOutreach` applies)
 * and the active suppression set (`email_suppressions`). A protected lead never
 * receives an action; it receives a review entry only.
 *
 * The projection is intentionally separate from the cold queue: it only looks
 * at threads that already exist, so it can never invent work or reopen a closed
 * lead.
 */
import {
  classifyClientMessage,
  resolveConversationIntent,
  stripSignature,
  type MessageIntent,
} from '@/lib/conversation/intent'
import {
  isExplicitOptOut,
  type CommunicationPermission,
} from '@/lib/sales/relationship-intelligence'

export type RecoverySignal =
  | 'MEETING_REQUEST'
  | 'BUYING_INTEREST'
  | 'STATED_PROBLEM'
  | 'PROPOSAL_REQUEST'
  | 'BUDGET_DISCUSSION'
  | 'TECHNICAL_REQUIREMENT'
  | 'REFERRAL_OFFER'
  | 'PARTNERSHIP_INTEREST'
  | 'CHANNEL_PREFERENCE'
  | 'UNANSWERED_QUESTION'
  | 'PROMISED_ACTION'
  | 'OVERDUE_COMMITMENT'

export type RecoveryRelevance = 'CURRENT' | 'AGING' | 'STALE'
export type RecoveryUrgency = 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW'
export type RecoveryReview = 'EXPIRED' | 'DO_NOT_REOPEN'

export type RecoveryRecommendedAction =
  | 'COORDINATE_MEETING'
  | 'REPLY_COMMERCIAL'
  | 'PREPARE_ASSESSMENT'
  | 'SEND_PROPOSAL'
  | 'SEND_PRICING'
  | 'REPLY_TECHNICAL'
  | 'MAKE_INTRO'
  | 'EXPLORE_PARTNERSHIP'
  | 'REPLY_ON_PREFERRED_CHANNEL'
  | 'REPLY'
  | 'COMPLETE_PROMISED_ACTION'
  | 'FOLLOW_UP_OVERDUE'
  | 'REVIEW_ONLY'

export interface RecoveryLead {
  id: string
  ownerRepId: string | null
  status: string
  company: string
  contactName?: string | null
  direction?: 'inbound' | 'outbound' | null
  archived?: boolean | null
}

export interface RecoveryMessage {
  id: string
  leadId: string
  /** Legacy/outbound rows may omit it; anything not `inbound` is outbound. */
  direction?: 'inbound' | 'outbound' | null
  sentText: string | null
  sentAt: string | null
  createdAt?: string | null
}

export interface RecoveryInput {
  leads: RecoveryLead[]
  messages: RecoveryMessage[]
  /** Leads carrying an active `email_suppressions` row — one authority, no bypass. */
  suppressedLeadIds?: ReadonlySet<string>
  /** Reference instant for age/expiry. Defaults to now. */
  now?: string
  /** How long a meeting request stays actionable before it is only a review. */
  meetingExpiryMs?: number
}

export interface RecoveryEvidence {
  messageId: string
  quote: string
}

export interface RecoveryOpportunity {
  leadId: string
  signal: RecoverySignal | null
  evidence: RecoveryEvidence | null
  originalEventAt: string | null
  currentRelevance: RecoveryRelevance
  recommendedAction: RecoveryRecommendedAction
  /** Owner rep — the BD who can act on it. */
  assignedBd: string | null
  communicationPermission: CommunicationPermission
  urgency: RecoveryUrgency
  mayBeExpired: boolean
  /** Channel the client asked to use, when the signal is a channel preference. */
  channel: string | null
  /** Set on a protected/expired lead: the entry is a review, never an action. */
  review: RecoveryReview | null
}

/** Signal precedence — explicit meetings and direct commercial needs first. */
const SIGNAL_RANK: Record<RecoverySignal, number> = {
  MEETING_REQUEST: 1,
  CHANNEL_PREFERENCE: 2,
  BUYING_INTEREST: 3,
  BUDGET_DISCUSSION: 4,
  PROPOSAL_REQUEST: 5,
  STATED_PROBLEM: 6,
  TECHNICAL_REQUIREMENT: 7,
  UNANSWERED_QUESTION: 8,
  REFERRAL_OFFER: 9,
  PARTNERSHIP_INTEREST: 10,
  PROMISED_ACTION: 11,
  OVERDUE_COMMITMENT: 12,
}

const URGENCY_RANK: Record<RecoveryUrgency, number> = {
  URGENT: 0,
  HIGH: 1,
  NORMAL: 2,
  LOW: 3,
}

const DEFAULT_MEETING_EXPIRY_MS = 48 * 60 * 60 * 1000
const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000

const TERMINAL_STATUSES = new Set(['won', 'lost', 'dead', 'no'])

/**
 * A decline phrasing the intent classifier does not yet catch. Only applied
 * when the classifier did not already find engagement in the same message, so
 * "not interested, but can we meet?" stays a meeting request.
 */
const DECLINE_GUARD =
  /\b(?:not\s+(?:currently\s+|really\s+|that\s+|very\s+|too\s+|actually\s+|at\s+all\s+)?(?:interested|looking|in\s+the\s+market|need(?:ing)?|hiring|open\s+to)|no\s+(?:thanks|thank\s+you|need)|don'?t\s+(?:need|want|see\s+a\s+need)|do\s+not\s+(?:need|want)|not\s+in\s+need|all\s+handled|handled\s+internally|not\s+the\s+right\s+(?:person|fit|time)|position\s+(?:is\s+)?filled|not\s+my\s+(?:startup|company|area))\b/i

const CHANNEL_PATTERN =
  /\b(?:don'?t|do not|never|stop)\b[^.!?]{0,50}\b(?:linkedin|whatsapp|e-?mail|telegram|dm)\b|\b(?:prefer|use|reply|respond|reach me|contact me|send)\b[^.!?]{0,40}\b(?:whatsapp|whatts ?app|personal e-?mail|e-?mail|telegram|signal|phone|text)\b/i

const CHANNEL_NAMES: Array<[RegExp, string]> = [
  [/whatts ?app|whatsapp/i, 'whatsapp'],
  [/personal e-?mail|e-?mail|email/i, 'email'],
  [/telegram/i, 'telegram'],
  [/signal/i, 'signal'],
  [/phone|text/i, 'phone'],
  [/linkedin/i, 'linkedin'],
]

const MEETING_PATTERN =
  /\b(?:let'?s meet|lets meet|meet(?:ing)?\s+(?:tomorrow|today|tonight|at|on|next|this)|book|schedule|calendly|call\s+(?:at|tomorrow|next|this|me)|can you meet|do you wanna have a meeting|available\s+(?:at|on|tomorrow|next|this))\b/i

/** A meeting request that named a near-term time and is now past it. */
const MEETING_TIMED_PATTERN =
  /\b(?:tomorrow|today|tonight|this\s+(?:morning|afternoon|evening)|at\s+\d|noon|midday)\b/i

const BUDGET_PATTERN =
  /\b(?:rate|rates|salary|price|pricing|cost|budget|how much|quote|estimate|per month|monthly|\$\s?\d|\d\s?k\b)\b/i

const PROPOSAL_PATTERN =
  /\b(?:send\s+(?:me|us|over|across)\s+(?:your|the|a|an)?\s*(?:full\s+)?(?:proposal|quote|estimate|statement of work|sow|deck)|i'?d like\s+(?:a|your)\s+(?:proposal|quote|estimate)|formal\s+(?:proposal|quote)|request for\s+(?:proposal|quote))\b/i

const PROMISED_PATTERN =
  /\b(?:send\s+(?:me|us|over|across)\s+(?:your|the|a|an)?\s*(?:full\s+)?(?:details|cv|resume|portfolio|references|case stud(?:y|ies)|capabilities|rates|pricing|deck))\b/i

const PROBLEM_PATTERN =
  /\b(?:biggest challenge|main challenge|challenge is|problem is|struggling with|pain ?point|bottleneck|keeping\s+[^.!?]{0,40}(?:cost|costs)\s+(?:down|under|low)|costs?\s+(?:are|is|keep|piling|adding)[^.!?]{0,30}(?:high|up|much|quick)|too expensive|too slow)\b/i

const TECHNICAL_PATTERN =
  /\b(?:need|require|looking for|trying to|want to)\b[^.!?]{0,60}\b(?:integration|integrate|api|migration|migrate|developer|engineer|kubernetes|aws|react native|typescript)\b|\b(?:integration|integrate|api|migration)\b[^.!?]{0,60}\b(?:need|require|build|connect|set up)\b/i

const REFERRAL_PATTERN =
  /\b(?:swap intros|introduce you to|refer you to|intro(?:duce)?\s+(?:you|us)\s+to|connect\s+(?:you|us)\s+with|pass\s+(?:this|it)\s+(?:along|on)|loop in|my co-?founder|my partner|the person who handles)\b/i

const PARTNERSHIP_PATTERN =
  /\b(?:partner(?:ship)?|distribut(?:or|ion|ors)|resell|white[- ]?label|affiliate|channel partner|integrator|referral program|strategic alliance|collaborat(?:e|ion|ions))\b/i

const ACKNOWLEDGEMENT_PATTERN =
  /\b(?:i'?ve got it|i have got it|got it|received|keep it on file|will (?:review|keep)|thanks? (?:for|i'?ve got|so much))\b/i

/** A commitment the client made that has had time to lapse. */
const OVERDUE_COMMITMENT_PATTERN =
  /\b(?:i'?ll send|i will send|i'?ll (?:get back|be in touch|follow up|review it)|i will (?:review|send)|let me check)\b/i

function clip(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function at(message: RecoveryMessage): string {
  return message.sentAt ?? message.createdAt ?? ''
}

function isTerminal(lead: RecoveryLead): boolean {
  return TERMINAL_STATUSES.has(lead.status)
}

function permissionFor(
  lead: RecoveryLead,
  declined: boolean,
  decidingText: string | null,
  suppressed: boolean,
): CommunicationPermission {
  if (suppressed) return 'opted_out'
  if (declined && isExplicitOptOut(decidingText)) return 'opted_out'
  if (isTerminal(lead)) return 'blocked'
  if (declined) return 'requires_review'
  return 'permitted'
}

function relevanceFor(ageMs: number): RecoveryRelevance {
  if (ageMs < 24 * 60 * 60 * 1000) return 'CURRENT'
  if (ageMs < 72 * 60 * 60 * 1000) return 'AGING'
  return 'STALE'
}

function lowerUrgency(urgency: RecoveryUrgency): RecoveryUrgency {
  switch (urgency) {
    case 'URGENT': return 'HIGH'
    case 'HIGH': return 'NORMAL'
    case 'NORMAL': return 'LOW'
    case 'LOW': return 'LOW'
  }
}

/**
 * A reply does not retire the signals that stay actionable afterwards: a
 * meeting still needs coordinating, a stated problem still needs an assessment,
 * a channel preference still needs honouring. Everything else cools one step.
 */
function urgencyAfterReply(signal: RecoverySignal, urgency: RecoveryUrgency): RecoveryUrgency {
  if (signal === 'MEETING_REQUEST' || signal === 'STATED_PROBLEM' || signal === 'CHANNEL_PREFERENCE') {
    return urgency
  }
  return lowerUrgency(urgency)
}

interface DetectedSignal {
  signal: RecoverySignal
  recommendedAction: RecoveryRecommendedAction
  urgency: RecoveryUrgency
  channel: string | null
}

/**
 * Detect the one signal a single inbound message carries. Order matters: a
 * channel preference outranks a commercial question in the same thread because
 * a reply sent the wrong way never lands.
 */
function detectSignal(text: string, intent: MessageIntent): DetectedSignal | null {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!flat) return null
  if (intent.class !== 'POSITIVE' && intent.class !== 'QUESTION' && DECLINE_GUARD.test(flat)) {
    return null
  }

  if (CHANNEL_PATTERN.test(flat)) {
    const channel = CHANNEL_NAMES.find(([pattern]) => pattern.test(flat))?.[1] ?? null
    return {
      signal: 'CHANNEL_PREFERENCE',
      recommendedAction: 'REPLY_ON_PREFERRED_CHANNEL',
      urgency: 'HIGH',
      channel,
    }
  }

  if (intent.intent === 'meeting_request' || MEETING_PATTERN.test(flat)) {
    return {
      signal: 'MEETING_REQUEST',
      recommendedAction: 'COORDINATE_MEETING',
      urgency: 'URGENT',
      channel: null,
    }
  }

  if (PROPOSAL_PATTERN.test(flat)) {
    return {
      signal: 'PROPOSAL_REQUEST',
      recommendedAction: 'SEND_PROPOSAL',
      urgency: 'HIGH',
      channel: null,
    }
  }

  // A stated problem outranks a bare cost/rate word: "keeping the AI usage
  // cost down" is a problem to assess, not a pricing conversation.
  if (PROBLEM_PATTERN.test(flat)) {
    return {
      signal: 'STATED_PROBLEM',
      recommendedAction: 'PREPARE_ASSESSMENT',
      urgency: 'NORMAL',
      channel: null,
    }
  }

  if (intent.intent === 'pricing' || BUDGET_PATTERN.test(flat)) {
    return {
      signal: 'BUDGET_DISCUSSION',
      recommendedAction: 'SEND_PRICING',
      urgency: 'HIGH',
      channel: null,
    }
  }

  if (intent.intent === 'interested' || /\bopen to new work\b/i.test(flat)) {
    return {
      signal: 'BUYING_INTEREST',
      recommendedAction: 'REPLY_COMMERCIAL',
      urgency: 'HIGH',
      channel: null,
    }
  }

  if (TECHNICAL_PATTERN.test(flat)) {
    return {
      signal: 'TECHNICAL_REQUIREMENT',
      recommendedAction: 'REPLY_TECHNICAL',
      urgency: 'NORMAL',
      channel: null,
    }
  }

  if (REFERRAL_PATTERN.test(flat)) {
    return {
      signal: 'REFERRAL_OFFER',
      recommendedAction: 'MAKE_INTRO',
      urgency: 'NORMAL',
      channel: null,
    }
  }

  if (PARTNERSHIP_PATTERN.test(flat)) {
    return {
      signal: 'PARTNERSHIP_INTEREST',
      recommendedAction: 'EXPLORE_PARTNERSHIP',
      urgency: 'NORMAL',
      channel: null,
    }
  }

  if (PROMISED_PATTERN.test(flat)) {
    return {
      signal: 'PROMISED_ACTION',
      recommendedAction: 'COMPLETE_PROMISED_ACTION',
      urgency: 'HIGH',
      channel: null,
    }
  }

  return null
}

/** A short direct answer or bare question that is still waiting on us. */
function isUnansweredAnswer(text: string, outboundBefore: RecoveryMessage[]): boolean {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!flat) return false
  if (flat.includes('?')) return true
  const words = flat.split(' ').filter(Boolean).length
  const previous = outboundBefore.at(-1)
  const previousAsked = previous ? (previous.sentText ?? '').includes('?') : false
  return words <= 4 && previousAsked
}

/**
 * Build the canonical recovery queue. Pure: same input, same output.
 */
export function buildRecoveryQueue(input: RecoveryInput): RecoveryOpportunity[] {
  const nowMs = input.now ? new Date(input.now).getTime() : Date.now()
  const meetingExpiryMs = input.meetingExpiryMs ?? DEFAULT_MEETING_EXPIRY_MS
  const suppressed = input.suppressedLeadIds ?? new Set<string>()

  const messagesByLead = new Map<string, RecoveryMessage[]>()
  for (const message of input.messages) {
    const list = messagesByLead.get(message.leadId) ?? []
    list.push(message)
    messagesByLead.set(message.leadId, list)
  }
  for (const list of messagesByLead.values()) {
    list.sort((a, b) => at(a).localeCompare(at(b)))
  }

  const out: RecoveryOpportunity[] = []

  for (const lead of input.leads) {
    if (lead.archived) continue

    const thread = messagesByLead.get(lead.id) ?? []
    const inbound = thread.filter((m) => m.direction === 'inbound' && (m.sentText ?? '').trim())
    const outbound = thread.filter((m) => m.direction !== 'inbound' && (m.sentText ?? '').trim())

    const clientTexts = inbound.map((m) => m.sentText ?? '')
    const intent = resolveConversationIntent(clientTexts)
    const isSuppressed = suppressed.has(lead.id)
    const protectedLead = isSuppressed || isTerminal(lead) || intent.declined

    if (protectedLead) {
      // Review entry only — never an action. The deciding message is the one
      // that declined; terminal/suppressed leads fall back to their last inbound.
      const deciding =
        inbound.find((m) => (m.sentText ?? '') === (intent.decidingText ?? '')) ??
        inbound.at(-1) ??
        null
      out.push(
        reviewEntry({
          lead,
          review: 'DO_NOT_REOPEN',
          evidence: deciding
            ? { messageId: deciding.id, quote: clip(stripSignature(deciding.sentText ?? '')) }
            : null,
          originalEventAt: deciding ? at(deciding) : null,
          permission: permissionFor(lead, intent.declined, intent.decidingText, isSuppressed),
        }),
      )
      continue
    }

    // Latest signal-bearing inbound wins; ties go to the most recent message.
    let best: {
      message: RecoveryMessage
      detected: DetectedSignal
      unanswered: boolean
      ageMs: number
    } | null = null

    for (const message of inbound) {
      const text = stripSignature(message.sentText ?? '')
      const detected = detectSignal(text, classifyClientMessage(text))
      if (!detected) continue
      const answered = outbound.some((m) => at(m) > at(message))
      const ageMs = nowMs - new Date(at(message)).getTime()
      if (
        !best ||
        SIGNAL_RANK[detected.signal] < SIGNAL_RANK[best.detected.signal] ||
        (SIGNAL_RANK[detected.signal] === SIGNAL_RANK[best.detected.signal] && at(message) > at(best.message))
      ) {
        best = { message, detected, unanswered: !answered, ageMs }
      }
    }

    // A promised action the client has already acknowledged is fulfilled.
    const candidate = best
    if (candidate && candidate.detected.signal === 'PROMISED_ACTION') {
      const acknowledged = inbound.some(
        (m) => at(m) > at(candidate.message) && ACKNOWLEDGEMENT_PATTERN.test(m.sentText ?? ''),
      )
      if (acknowledged) best = null
    }

    if (!best) {
      // No signal, but a short direct answer may still be waiting on us.
      const last = inbound.at(-1)
      if (!last) continue
      const outboundBefore = outbound.filter((m) => at(m) < at(last))
      const answered = outbound.some((m) => at(m) > at(last))
      if (answered) continue
      if (!isUnansweredAnswer(last.sentText ?? '', outboundBefore)) continue
      const ageMs = nowMs - new Date(at(last)).getTime()
      best = {
        message: last,
        detected: {
          signal: 'UNANSWERED_QUESTION',
          recommendedAction: 'REPLY',
          urgency: 'HIGH',
          channel: null,
        },
        unanswered: true,
        ageMs,
      }
    }

    // A commitment the client made and never followed through on, once it has
    // had time to lapse, is still worth a nudge.
    if (!best) {
      const last = inbound.at(-1)
      const ageMs = last ? nowMs - new Date(at(last)).getTime() : Number.POSITIVE_INFINITY
      const answered = last ? outbound.some((m) => at(m) > at(last)) : false
      if (last && !answered && ageMs > STALE_AFTER_MS && OVERDUE_COMMITMENT_PATTERN.test(last.sentText ?? '')) {
        best = {
          message: last,
          detected: {
            signal: 'OVERDUE_COMMITMENT',
            recommendedAction: 'FOLLOW_UP_OVERDUE',
            urgency: 'NORMAL',
            channel: null,
          },
          unanswered: true,
          ageMs,
        }
      }
    }

    if (!best) continue

    const { message, detected, unanswered, ageMs } = best
    const meetingExpired =
      detected.signal === 'MEETING_REQUEST' &&
      ageMs > meetingExpiryMs &&
      MEETING_TIMED_PATTERN.test(message.sentText ?? '')

    if (meetingExpired) {
      out.push(
        reviewEntry({
          lead,
          review: 'EXPIRED',
          evidence: { messageId: message.id, quote: clip(stripSignature(message.sentText ?? '')) },
          originalEventAt: at(message),
          permission: permissionFor(lead, intent.declined, intent.decidingText, isSuppressed),
        }),
      )
      continue
    }

    const urgency = unanswered
      ? detected.urgency
      : urgencyAfterReply(detected.signal, detected.urgency)

    out.push({
      leadId: lead.id,
      signal: detected.signal,
      evidence: { messageId: message.id, quote: clip(stripSignature(message.sentText ?? '')) },
      originalEventAt: at(message),
      currentRelevance: relevanceFor(ageMs),
      recommendedAction: detected.recommendedAction,
      assignedBd: lead.ownerRepId,
      communicationPermission: permissionFor(lead, intent.declined, intent.decidingText, isSuppressed),
      urgency,
      mayBeExpired: ageMs > STALE_AFTER_MS,
      channel: detected.channel,
      review: null,
    })
  }

  // Actions first (explicit meetings and direct commercial needs at the top),
  // then by urgency and recency. Review entries always last.
  return out.sort((a, b) => {
    const aReview = a.review ? 1 : 0
    const bReview = b.review ? 1 : 0
    if (aReview !== bReview) return aReview - bReview
    if (aReview && bReview) {
      return (b.originalEventAt ?? '').localeCompare(a.originalEventAt ?? '')
    }
    const aRank = a.signal ? SIGNAL_RANK[a.signal] : 99
    const bRank = b.signal ? SIGNAL_RANK[b.signal] : 99
    if (aRank !== bRank) return aRank - bRank
    if (URGENCY_RANK[a.urgency] !== URGENCY_RANK[b.urgency]) {
      return URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]
    }
    return (b.originalEventAt ?? '').localeCompare(a.originalEventAt ?? '')
  })
}

function reviewEntry(input: {
  lead: RecoveryLead
  review: RecoveryReview
  evidence: RecoveryEvidence | null
  originalEventAt: string | null
  permission: CommunicationPermission
}): RecoveryOpportunity {
  return {
    leadId: input.lead.id,
    signal: null,
    evidence: input.evidence,
    originalEventAt: input.originalEventAt,
    currentRelevance: 'STALE',
    recommendedAction: 'REVIEW_ONLY',
    assignedBd: input.lead.ownerRepId,
    communicationPermission: input.permission,
    urgency: 'LOW',
    mayBeExpired: true,
    channel: null,
    review: input.review,
  }
}
