import { classifyClientMessage, extractDeferralHorizon, extractImplicitQuestions, resolveConversationIntent, type ConversationIntent, type ReplyIntent } from '@/lib/conversation/intent'
import type { ConversationStage, Message, OutreachStrategy } from '@/lib/domain/types'
import {
  COMMERCIAL_OBJECTIVE_LABEL,
  isExplicitOptOut,
  isSilentObjective,
  type CommercialObjective,
} from '@/lib/sales/relationship-intelligence'
import {
  emptyConversationKnowledge,
  type CommercialField,
  type ConversationKnowledge,
  type ConversationMove,
  type MessageJob,
} from '@/lib/relay/revenue-strategy'
import { detectDisclosedProblem } from '@/lib/relay/meeting-coordination'

/**
 * Conversation Engine
 *
 * Manages conversation state transitions, reply drafting, and context tracking.
 * This cannot end after the first DM — Relay must handle the full lifecycle.
 */

export interface ReplyContext {
  leadId: string
  leadCompany: string
  contactName: string | null
  replyText: string
  priorMessages: Message[]
  conversationStage: ConversationStage
  senderProfileId: string | null
  /** The commercial objective selected for this thread, when one is known. */
  objective?: CommercialObjective | null
}

/** Coarse legacy intent kept for existing surfaces; `intents` is the taxonomy. */
export type LegacyReplyIntent =
  | 'interested' | 'objection' | 'question' | 'pricing'
  | 'not_interested' | 'meeting_request' | 'referral' | 'unclear'

export interface ReplyAnalysis {
  /** Rich, context-aware meaning taxonomy; the primary meaning is first. */
  intents: ReplyIntent[]
  /** Coarse intent for surfaces that predate the rich taxonomy. */
  intent: LegacyReplyIntent
  sentiment: 'positive' | 'neutral' | 'negative'
  questions: string[]
  objections: string[]
  buyingSignal: boolean
  requestedInformation: string[]
  nextBestAction: string
  /** The one commercial objective selected from this reply in context. */
  objective: CommercialObjective
  /** Named timing attached to a deferral ("next quarter"). */
  deferralHorizon: string | null
  knowledge: ConversationKnowledge
}

/**
 * Explicit buying confirmation — a confirmed/approved budget or an unambiguous
 * "let's proceed". These outrank a bare pricing keyword: "confirmed the £85k
 * budget and let's set up a call" is interest, not a price question (QA RQA-013).
 */
const BUYING_CONFIRMATION =
  /\b(?:budget\s+(?:is\s+)?(?:confirmed|approved|allocated|set)|(?:confirmed|approved|allocated|set)\s+(?:the\s+)?(?:budget|£?\d[\d,.]*\s*[km]?)|we(?:'|’)?re\s+(?:good|ready|happy|all\s+set)\s+to\s+(?:proceed|move\s+forward|move\s+ahead|go\s+ahead|go)|let(?:'|’)?s\s+(?:proceed|move\s+forward|move\s+ahead|go\s+ahead)|we(?:'|’)?d\s+like\s+to\s+(?:proceed|move\s+forward|move\s+ahead|go\s+ahead)|go\s+ahead|ready\s+to\s+(?:sign|start|proceed|move\s+forward)|next\s+steps)\b/i

/** A request for a call/meeting, including "discovery call" (QA RQA-013). */
const MEETING_REQUEST =
  /\b(?:book(?:\s+(?:a|an|us))?\s+(?:call|meeting|demo|slot)|schedule\s+(?:a|an)?\s*(?:call|meeting|demo)|discovery\s+call|set\s+up\s+(?:a|an)?\s*(?:call|meeting|demo)|call(?:\s+me|\s+next|\s+this|\s+tomorrow|\s+about)?|zoom|meet\s+(?:up|next|this|tomorrow|for|on)|let(?:'|’)?s\s+(?:talk|meet|chat)|talk\s+(?:this|next|on|tomorrow|about)|chat\s+(?:this|next|on|tomorrow|about)|available\s+(?:on|this|next|tomorrow|for\s+a\s+call))\b/i

/** Explicit opt-out — never read as a deferral or a decline with a door open. */
const OPT_OUT =
  /\b(?:stop\s+(?:messaging|contacting|emailing|sending|reaching\s+out|writing)|please\s+stop|unsubscribe|remove\s+me|take\s+me\s+off|leave\s+me\s+alone|do\s+not\s+(?:contact|message|email|dm|write\s+to|follow\s+up)|don'?t\s+(?:contact|message|email|dm|follow\s+up)|no\s+(?:more\s+|further\s+)?follow[- ]?ups?|block(?:ing)?\s+you|report(?:ing)?\s+you)\b/i

/** They already have the capability inside the company — not a buyer. */
const IN_HOUSE_CAPABILITY =
  /\b(?:in[- ]house|internally|on\s+our\s+own|by\s+ourselves|we\s+do\s+it\s+ourselves|our\s+own\s+team|(?:i|we)\s+have\s+(?:an?\s+)?(?:army|legion|horde|fleet|squad|stable|bunch|team)\s+of|army\s+of\s+claude|legion\s+of\s+claude)\b/i

/** They already pay someone else — a provider objection, not in-house work. */
const EXISTING_PROVIDER =
  /\b(?:already\s+(?:working\s+with|have|using|engaged)|we\s+have\s+(?:a|our\s+own)\s+(?:vendor|agency|partner|provider)|went\s+with\s+(?:someone|another|different|other)|appointed|selected|chosen|current\s+provider|existing\s+provider)\b/i

/** Exaggeration/laughter that makes a message tongue-in-cheek. */
const HUMOR =
  /\b(?:army\s+of|legion\s+of|horde\s+of|fleet\s+of|squad\s+of|bubble\s+of|sea\s+of|lol|lmao|haha|just\s+kidding|nice\s+try|dream\s+on)\b|😂|🙂/i

/** A technical topic under discussion — distinct from asking for a price. */
const TECHNICAL_DISCUSSION =
  /\b(?:architecture|apis?|integration|integrations|infra(?:structure)?|pipeline|codebase|refactor|migrations?|database|llm|agents?|models?|technical|engineering)\b/i

/**
 * A first-person statement of a problem or need. This is first-party
 * commercial evidence — the client told us what is not working — so the reply
 * may lead with a relevant, evidence-backed value instead of a discovery
 * question or a bare acknowledgement. Deliberately narrow: a question about us
 * ("what is your biggest challenge?") is not their stated need.
 */
const STATED_NEED =
  /\b(?:(?:my|our)\s+(?:biggest|main|largest|hardest)\s+(?:challenge|problem|pain(?:\s?point)?|bottleneck)|(?:we(?:'re| are)|i(?:'m| am)|we|i)\s+(?:struggling|struggle|having trouble|finding it hard|finding it difficult)\s+(?:to|with|getting)|(?:we|i)\s+(?:need|want)\s+to\s+(?:cut|reduce|lower|fix|improve|speed\s?up|scale|automate|simplify)|(?:the\s+)?(?:biggest|main|largest)\s+(?:challenge|problem|pain(?:\s?point)?|bottleneck)\s+is|(?:bottleneck|pain\s?point)\s+is|(?:it'?s|they'?re|this\s+is)\s+(?:too\s+(?:expensive|slow|manual|fragile|complicated)|very\s+slow|breaking|falling\s+behind)|(?:costing|driving\s+up)\s+(?:us\s+)?(?:a\s+lot\s+of\s+)?(?:money|costs?)|(?:keep|keeping|drive|driving|cut|cutting|reduce|reducing|lower|lowering)\b[^.!?]{0,40}\b(?:cost|spend|expense|burn)\b|(?:wasting|waste)\s+(?:a\s+lot\s+of\s+)?(?:time|money|tokens?)|manual(?:ly)?\s+(?:process|work|spreadsheet|reconcil(?:iation|ing))|(?:inefficien\w*|unreliable|fragile)\s+(?:process|pipeline|workflow|system))\b/i

/** A channel/partner motion, not a service purchase. */
const PARTNERSHIP =
  /\b(?:partnership|distribut(?:or|ion|ors)|resell|white[- ]?label|affiliate|channel\s+partner|integrator|referral\s+program)\b/i

/** Pointing at another person who should hear this. */
const REFERRAL =
  /\b(?:refer(?:ral)?|introduce\s+you\s+to|talk\s+to\s+my|reach\s+out\s+to\s+my|speak\s+to\s+my|loop\s+in|my\s+colleague|the\s+person\s+who\s+handles|better\s+for)\b/i

const OBJECTION =
  /\b(?:concern|worried|not\s+sure|skeptical|how\s+do\s+I\s+know|too\s+expensive|out\s+of\s+budget|can'?t\s+afford|not\s+the\s+right\s+time|too\s+busy|need\s+to\s+think|let\s+me\s+get\s+back)\b/i

function priorInboundTexts(messages: Message[]): string[] {
  return messages
    .filter((m) => m.direction === 'inbound' && m.sentText?.trim())
    .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))
    .map((m) => (m.sentText ?? '').trim())
}

function lastOutboundMessage(messages: Message[]): Message | null {
  return messages
    .filter((m) => m.direction !== 'inbound' && m.sentText?.trim() && m.sentAt)
    .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))[0] ?? null
}

function uniqueIntents(intents: ReplyIntent[]): ReplyIntent[] {
  return [...new Set(intents)]
}

/**
 * Map the primary rich meaning to the coarse legacy intent the older surfaces
 * still read. Mirrors the historical precedence: buying > meeting > pricing >
 * positive > question, then the decline/deferral family.
 */
function legacyIntentOf(primary: ReplyIntent, replyText: string): LegacyReplyIntent {
  if (!replyText.trim()) return 'unclear'
  if (BUYING_CONFIRMATION.test(replyText)) return 'interested'
  if (MEETING_REQUEST.test(replyText)) return 'meeting_request'
  switch (primary) {
    case 'service_decline':
    case 'opt_out':
    case 'existing_provider':
    case 'in_house_capability':
      return 'not_interested'
    case 'deferral': return 'unclear'
    case 'referral': return 'referral'
    case 'partnership':
    case 'interest': return 'interested'
    case 'objection': return 'objection'
    case 'discovery_question':
      return /\b(how much|pricing|cost|rate|budget|what is your)\b/i.test(replyText) ? 'pricing' : 'question'
    default: return 'unclear'
  }
}

export function buildDeterministicConversationSummary(context: ReplyContext): string {
  const prior = [...context.priorMessages]
    .filter((m) => m.sentText)
    .sort((a, b) => (a.sentAt ?? a.createdAt).localeCompare(b.sentAt ?? b.createdAt))
  const lastOutbound = prior.at(-1)?.sentText?.trim() ?? ''
  const questions = (context.replyText.match(/[^?\n]+\?/g) ?? [])
    .map((q) => q.trim())
    .filter((q) => q.length > 4)
    .slice(0, 3)
  const establishedFacts = Array.from(
    new Set(
      prior
        .flatMap((m) => splitSentences(m.sentText ?? ''))
        .filter((s) => /\b(i|we)\b/i.test(s))
        .filter((s) => /\b(experience|years|worked|built|shipped|portfolio|project)\b/i.test(s))
        .map((s) => clipSentence(s, 140)),
    ),
  ).slice(0, 3)

  const lines = [
    `- Stage now: ${context.conversationStage}`,
    `- Prior outbound count: ${prior.length}`,
    `- Direct questions in latest message: ${questions.length}`,
  ]

  if (lastOutbound) {
    lines.push(`- Last outbound message: ${clipSentence(lastOutbound, 160)}`)
  }
  if (questions.length > 0) {
    lines.push(`- Questions to answer first: ${questions.join(' | ')}`)
  }
  if (establishedFacts.length > 0) {
    lines.push(`- Already shared bio/proof facts: ${establishedFacts.join(' | ')}`)
  }

  return lines.join('\n')
}

/**
 * Analyze an incoming reply from a prospect in the context of the trusted
 * thread. The primary meaning drives the commercial objective; keyword
 * matches alone never decide a decline or a buying signal.
 */
export function analyzeReply(replyText: string, context: ReplyContext): ReplyAnalysis {
  const lower = replyText.toLowerCase()
  const analysis: ReplyAnalysis = {
    intents: [],
    intent: 'unclear',
    sentiment: 'neutral',
    questions: [],
    objections: [],
    buyingSignal: false,
    requestedInformation: [],
    nextBestAction: 'clarify',
    objective: 'service_opportunity',
    deferralHorizon: null,
    knowledge: emptyConversationKnowledge(),
  }

  analysis.questions = [
    ...new Set([
      ...(replyText.match(/[^.!?]+\?/g) ?? []).map((q) => q.trim()),
      ...extractImplicitQuestions(replyText),
    ]),
  ]

  const canonical = classifyClientMessage(replyText)
  const thread = resolveConversationIntent(priorInboundTexts(context.priorMessages))
  const optOut = OPT_OUT.test(replyText)
  const buyers = BUYING_CONFIRMATION.test(replyText)
  const meeting = MEETING_REQUEST.test(replyText)
  // A question only reopens a closed thread when it is an explicit buying cue;
  // otherwise the decline/deferral stands and a human decides.
  const questionReopens =
    canonical.class === 'QUESTION' && (canonical.explicit || (!thread.declined && !thread.deferred))
  const reopen = canonical.class === 'POSITIVE' || questionReopens

  const inHouse = IN_HOUSE_CAPABILITY.test(replyText)
  const humor = HUMOR.test(replyText)
  const existingProvider = EXISTING_PROVIDER.test(replyText)
  const referral = REFERRAL.test(replyText)
  const partnership = PARTNERSHIP.test(replyText)
  const objection = OBJECTION.test(replyText)
  const technical = TECHNICAL_DISCUSSION.test(replyText)

  // A short, non-question reply to a direct outbound question is an ANSWER,
  // not a fresh topic. "Integration" answers "Do you integrate with X?".
  const lastOutbound = lastOutboundMessage(context.priorMessages)?.sentText ?? ''
  const shortAnswer = !buyers && !meeting && !optOut && !objection
    && analysis.questions.length === 0
    && !replyText.includes('?')
    && replyText.trim().split(/\s+/).filter(Boolean).length <= 8
    && lastOutbound.includes('?')

  let primary: ReplyIntent
  if (optOut) {
    primary = 'opt_out'
  } else if (buyers || meeting) {
    // A confirmed budget / explicit proceed / meeting ask outranks a bare
    // short answer: "Integration is exactly what we need, let's proceed".
    primary = 'interest'
  } else if (thread.declined && !reopen) {
    primary = canonical.class === 'CLOSED' ? 'closure' : 'service_decline'
  } else if (thread.deferred && !reopen) {
    primary = 'deferral'
  } else if (canonical.class === 'NEGATIVE') {
    primary = 'service_decline'
  } else if (canonical.class === 'DEFERRED') {
    primary = 'deferral'
  } else if (canonical.class === 'CLOSED') {
    primary = 'closure'
  } else if (inHouse) {
    primary = 'in_house_capability'
  } else if (existingProvider) {
    primary = 'existing_provider'
  } else if (referral) {
    primary = 'referral'
  } else if (partnership) {
    primary = 'partnership'
  } else if (objection) {
    primary = 'objection'
  } else if (shortAnswer) {
    primary = 'short_answer'
  } else if (humor) {
    primary = 'humor'
  } else if (technical) {
    primary = 'technical_discussion'
  } else if (/\b(interested|let'?s do it|move forward|sounds good|works for me|tell me more|more info)\b/i.test(lower)) {
    primary = 'interest'
  } else if (analysis.questions.length > 0) {
    primary = 'discovery_question'
  } else {
    primary = 'neutral'
  }

  const secondary: ReplyIntent[] = []
  if (primary !== 'in_house_capability' && inHouse) secondary.push('in_house_capability')
  if (primary !== 'humor' && humor) secondary.push('humor')
  if (primary !== 'technical_discussion' && technical) secondary.push('technical_discussion')
  if (primary !== 'existing_provider' && existingProvider) secondary.push('existing_provider')
  if (primary !== 'referral' && referral) secondary.push('referral')
  if (primary !== 'partnership' && partnership) secondary.push('partnership')
  if (primary !== 'objection' && objection) secondary.push('objection')
  analysis.intents = uniqueIntents([primary, ...secondary])

  analysis.buyingSignal = primary === 'interest'
    && canonical.class !== 'NEGATIVE' && canonical.class !== 'DEFERRED' && canonical.class !== 'CLOSED'

  analysis.sentiment = ['service_decline', 'opt_out', 'objection', 'existing_provider', 'in_house_capability'].includes(primary)
    ? 'negative'
    : primary === 'interest' || primary === 'partnership' || primary === 'referral' || primary === 'humor'
      ? 'positive'
      : 'neutral'

  analysis.nextBestAction = NEXT_BEST_ACTION[primary]
  analysis.deferralHorizon = extractDeferralHorizon(replyText)
    ?? (primary === 'deferral' && thread.deferred ? thread.deferralHorizon : null)
  analysis.objective = selectReplyObjective(primary)
  analysis.intent = legacyIntentOf(primary, replyText)

  // A client-stated problem is first-party commercial evidence. It outranks a
  // scrape-derived technical reading: the reply should address the need, not
  // treat the message as a peer chat.
  if (statedNeedValue(replyText) && primary !== null && NEEDABLE_INTENTS.has(primary)) {
    analysis.objective = 'service_opportunity'
  }

  const objectionPatterns = [
    { pattern: /\b(too expensive|out of budget|can't afford)\b/i, objection: 'pricing' },
    { pattern: /\b(not the right time|timing|too busy)\b/i, objection: 'timing' },
    { pattern: /\b(already have|already working with)\b/i, objection: 'existing_solution' },
    { pattern: /\b(need to think|let me get back)\b/i, objection: 'hesitation' },
  ]
  for (const { pattern, objection } of objectionPatterns) {
    if (pattern.test(lower)) analysis.objections.push(objection)
  }
  analysis.objections = [...new Set(analysis.objections)]

  analysis.knowledge = extractConversationFacts(replyText, analysis)
  if (analysis.knowledge.fields.problem.status === 'known') {
    analysis.nextBestAction = 'assess_opportunity'
  }
  return analysis
}

/**
 * Select ONE commercial objective from the trusted thread, for paths that are
 * not answering a specific reply (follow-ups, re-opened leads). Null means "no
 * decisive thread state — use the deterministic scrape-based selection".
 */
export function objectiveFromThread(intent: ConversationIntent): CommercialObjective | null {
  if (intent.deferred) return 'future_relationship'
  if (!intent.declined) return null
  return isExplicitOptOut(intent.decidingText) ? 'no_action' : 'respectful_closure'
}

const NEXT_BEST_ACTION: Record<ReplyIntent, string> = {
  interest: 'provide_more_detail',
  discovery_question: 'answer_question',
  short_answer: 'answer_question',
  humor: 'acknowledge_and_hold',
  technical_discussion: 'answer_question',
  objection: 'address_objection',
  existing_provider: 'graceful_close',
  in_house_capability: 'graceful_close',
  deferral: 'acknowledge_and_hold',
  service_decline: 'graceful_close',
  closure: 'acknowledge_and_hold',
  referral: 'ask_referral_question',
  partnership: 'explore_partnership',
  opt_out: 'record_no_contact',
  neutral: 'acknowledge_and_hold',
}

/**
 * Select ONE commercial objective from the primary reply meaning. This is the
 * value handed to buildRevenueStrategy; silence objectives never pitch.
 */
export function selectReplyObjective(primary: ReplyIntent): CommercialObjective {
  switch (primary) {
    case 'opt_out': return 'no_action'
    case 'service_decline':
    case 'closure': return 'respectful_closure'
    case 'deferral':
    case 'in_house_capability':
    case 'existing_provider': return 'future_relationship'
    case 'technical_discussion': return 'technical_exchange'
    case 'partnership': return 'peer_partnership'
    case 'referral': return 'referral'
    case 'objection':
    case 'interest':
    case 'discovery_question':
    case 'short_answer':
    case 'humor':
    case 'neutral': return 'service_opportunity'
  }
}

/**
 * First-party facts from a reply. Updates known/unknown without turning
 * Relay into a BANT interrogation bot — only fields the reply actually touched.
 */
export function extractConversationFacts(
  replyText: string,
  analysis: Pick<ReplyAnalysis, 'intent' | 'questions' | 'objections' | 'buyingSignal' | 'requestedInformation'>
    & Partial<Pick<ReplyAnalysis, 'intents' | 'objective' | 'deferralHorizon'>>,
  prior?: ConversationKnowledge | null,
): ConversationKnowledge {
  const knowledge = prior ? cloneKnowledge(prior) : emptyConversationKnowledge()
  const lower = replyText.toLowerCase()
  const newFacts: string[] = []
  const primary = analysis.intents?.[0] ?? null

  const set = (field: CommercialField, value: string, status: 'known' | 'inferred' = 'known') => {
    knowledge.fields[field] = { value, status }
    newFacts.push(value)
  }

  const declined = primary === 'service_decline' || primary === 'opt_out' || primary === 'closure'
    || analysis.intent === 'not_interested'
  if (declined) {
    set('need', 'They are not interested right now')
    set('objection', analysis.objections[0] ?? 'not interested')
    set('nextCommitment', 'none')
  }

  if (primary === 'in_house_capability' || primary === 'existing_provider') {
    set('currentSolution', primary === 'in_house_capability' ? 'They have the capability in-house' : 'They already work with a provider')
    set('need', 'No outside need right now')
    set('nextCommitment', 'none')
  }

  const statedNeed = statedNeedValue(replyText)
  if (statedNeed && !declined && primary !== null && NEEDABLE_INTENTS.has(primary) && knowledge.fields.need.status === 'unknown') {
    set('need', statedNeed)
  }

  if (/\b(already hired|we hired|we('ve| have) (filled|hired)|role is filled|found someone)\b/i.test(lower)) {
    set('need', 'Already hired / role filled')
    set('timeline', 'closed')
    set('nextCommitment', 'none')
  }

  if (/\b(next quarter|later this year|not this (month|quarter)|maybe later|in a few months)\b/i.test(lower)) {
    set('timeline', clipMatch(replyText, /\b(next quarter|later this year|not this \w+|maybe later|in a few months)\b/i) ?? 'later')
    set('urgency', 'low / future')
  }

  if (primary === 'deferral') {
    const horizon = analysis.deferralHorizon
      ?? (knowledge.fields.timeline.status === 'known' ? knowledge.fields.timeline.value : null)
    if (horizon) set('timeline', horizon)
    set('urgency', 'low / future')
  }

  if (analysis.intent === 'pricing') {
    knowledge.fields.budget = { value: null, status: 'unknown' }
    set('proofNeeded', 'They asked for rate or commercial context')
  }

  if (/\b(example|examples|case stud|portfolio|proof|have you (done|built|shipped))\b/i.test(lower)) {
    set('proofNeeded', 'They asked for examples or proof')
  }

  if (analysis.intent === 'interested' || analysis.buyingSignal || primary === 'short_answer') {
    set('deliveryOpenness', 'Open to continuing the conversation', 'inferred')
  }

  if (analysis.intent === 'meeting_request') {
    set('nextCommitment', 'They asked to talk')
  }

  // A problem the client disclosed themselves is first-party evidence. Record
  // it so the strategy assesses the opportunity instead of asking a generic
  // discovery question.
  const disclosedProblem = detectDisclosedProblem(replyText)
  if (disclosedProblem) {
    set('problem', disclosedProblem)
  }

  if (primary === 'referral') {
    set('nextCommitment', 'They pointed to another person')
  }

  if (analysis.questions.length > 0) {
    knowledge.fields.scopeMaturity = knowledge.fields.scopeMaturity.status === 'unknown'
      ? { value: 'They have unanswered questions', status: 'inferred' }
      : knowledge.fields.scopeMaturity
  }

  knowledge.objective = analysis.objective ?? prior?.objective ?? null
  knowledge.newFacts = unique(newFacts)
  knowledge.mostValuableUncertainty = pickMostValuableUncertainty(knowledge)
  const move = chooseConversationMove(analysis, knowledge)
  knowledge.nextMove = move.move
  knowledge.messageJob = move.job
  return knowledge
}

export function chooseConversationMove(
  analysis: Pick<ReplyAnalysis, 'intent' | 'questions' | 'objections' | 'buyingSignal'>
    & Partial<Pick<ReplyAnalysis, 'intents'>>,
  knowledge: ConversationKnowledge,
): { move: ConversationMove; job: MessageJob } {
  const primary = analysis.intents?.[0] ?? null
  const closes = ['service_decline', 'closure', 'opt_out', 'in_house_capability', 'existing_provider']
  if (closes.includes(primary ?? '') || analysis.intent === 'not_interested' || knowledge.fields.need.value?.toLowerCase().includes('already hired')) {
    return { move: 'CLOSE', job: 'CLOSE_LOOP' }
  }
  if (analysis.intent === 'meeting_request'
    || /talk|call|meet/i.test(knowledge.fields.nextCommitment.value ?? '')) {
    return { move: 'CALL', job: 'MOVE_TO_CALL' }
  }
  if (knowledge.fields.problem.status === 'known') {
    return { move: 'PROVIDE_VALUE', job: 'ASSESS_OPPORTUNITY' }
  }
  if (knowledge.fields.proofNeeded.status === 'known' || analysis.intent === 'pricing') {
    return { move: 'PROVIDE_PROOF', job: 'PROVIDE_PROOF' }
  }
  // A direct question is the actual conversational need: answer it before an
  // objection keyword or a lower-priority reading steals the reply.
  if (analysis.questions.length > 0) {
    return { move: 'ANSWER', job: 'CLARIFY_NEXT_STEP' }
  }
  // A client-stated problem earns evidence-backed value, not a discovery
  // question or a bare acknowledgement.
  if (statedNeedFrom(knowledge)) {
    return { move: 'PROVIDE_VALUE', job: 'PROVIDE_PROOF' }
  }
  if (analysis.intent === 'objection' || primary === 'objection') {
    return { move: 'CLARIFY', job: 'RESOLVE_OBJECTION' }
  }
  if (knowledge.fields.timeline.status === 'known' && /later|quarter|future/i.test(knowledge.fields.timeline.value ?? '')) {
    return { move: 'CLARIFY', job: 'UNDERSTAND_TIMELINE' }
  }
  if (primary === 'short_answer' || primary === 'technical_discussion' || primary === 'discovery_question') {
    return { move: 'ANSWER', job: 'CLARIFY_NEXT_STEP' }
  }
  if (primary === 'referral') {
    return { move: 'ANSWER', job: 'CLARIFY_NEXT_STEP' }
  }
  if (primary === 'partnership') {
    return { move: 'ASK', job: 'CLARIFY_NEXT_STEP' }
  }
  if (primary === 'deferral' || primary === 'humor' || primary === 'neutral') {
    return { move: 'WAIT', job: 'ACKNOWLEDGE_AND_HOLD' }
  }
  if (analysis.intent === 'interested') {
    const unknown = knowledge.mostValuableUncertainty
    if (unknown === 'scope') return { move: 'ASK', job: 'UNDERSTAND_SCOPE' }
    if (unknown === 'timeline') return { move: 'ASK', job: 'UNDERSTAND_TIMELINE' }
    return { move: 'ASK', job: 'DISCOVER_NEED' }
  }
  return { move: 'CLARIFY', job: 'DISCOVER_NEED' }
}

function pickMostValuableUncertainty(knowledge: ConversationKnowledge): string | null {
  const order: CommercialField[] = ['need', 'proofNeeded', 'scope', 'timeline', 'authority', 'currentSolution', 'budget']
  for (const field of order) {
    if (knowledge.fields[field].status === 'unknown') return field
  }
  return null
}

function cloneKnowledge(prior: ConversationKnowledge): ConversationKnowledge {
  return {
    fields: { ...emptyConversationKnowledge().fields, ...Object.fromEntries(
      Object.entries(prior.fields).map(([k, v]) => [k, { ...v }]),
    ) } as ConversationKnowledge['fields'],
    newFacts: [],
    mostValuableUncertainty: prior.mostValuableUncertainty,
    nextMove: prior.nextMove,
    messageJob: prior.messageJob,
    objective: prior.objective ?? null,
  }
}

function clipMatch(text: string, pattern: RegExp): string | null {
  const match = text.match(pattern)
  return match?.[0] ?? null
}

function unique(items: string[]): string[] {
  return [...new Set(items)]
}

/**
 * Get the next conversation stage based on reply analysis.
 */
export function getNextStage(
  currentStage: ConversationStage,
  analysis: ReplyAnalysis,
): ConversationStage {
  const primary = analysis.intents[0]
  if (primary === 'service_decline' || primary === 'opt_out' || primary === 'closure') return 'lost'
  if (analysis.intent === 'not_interested') return 'lost'
  if (analysis.intent === 'meeting_request') return 'meeting'
  if (analysis.buyingSignal && currentStage === 'replied') return 'qualifying'
  if (analysis.buyingSignal && currentStage === 'qualifying') return 'interested'
  if (analysis.intent === 'interested') return 'qualifying'
  return currentStage
}

function lastOutboundQuestion(messages: Message[]): string | null {
  const outbound = lastOutboundMessage(messages)?.sentText ?? ''
  const match = outbound.match(/[^?\n]+\?/g)
  return match?.[match.length - 1]?.trim() ?? null
}

/**
 * Build a reply strategy from the analysis, the trusted thread and the prior
 * strategy/objective. The prior strategy is read, never ignored: a silence
 * decision (decline, closure, opt-out, deferral) is never re-opened by a pitch.
 */
export function buildReplyStrategy(
  analysis: ReplyAnalysis,
  context: ReplyContext,
  strategy: OutreachStrategy | null,
): {
  goal: string
  approach: string
  tone: string
  ctaStrategy: string
  messageJob: MessageJob
  nextMove: ConversationMove
  objective: CommercialObjective
} {
  const job = analysis.knowledge.messageJob
  const move = analysis.knowledge.nextMove
  const primary = analysis.intents[0] ?? 'neutral'

  // A clear positive/question/answer reopens a thread even after a prior
  // silence decision; anything else stays closed.
  const reopened = analysis.buyingSignal
    || ['interest', 'discovery_question', 'short_answer', 'referral', 'partnership', 'technical_discussion'].includes(primary)
  const priorSilent = !reopened && Boolean(
    strategy && (
      strategy.contact?.messageRecommended === false
      || strategy.messageJob === 'CLOSE_LOOP'
      || strategy.contact?.action === 'NO_ACTION'
      || strategy.contact?.action === 'CLOSE'
    ),
  )
  const objective = reopened ? analysis.objective : (context.objective ?? analysis.objective)
  const label = COMMERCIAL_OBJECTIVE_LABEL[objective]
  const silent = priorSilent || (!reopened && isSilentObjective(objective))

  if (silent || primary === 'service_decline' || primary === 'closure' || primary === 'opt_out') {
    const optedOut = primary === 'opt_out'
    return {
      goal: optedOut ? 'Record no further contact — send nothing' : 'Close the loop gracefully — do not pitch',
      approach: optedOut
        ? 'They asked not to be contacted. Send nothing further; record the opt-out.'
        : `They declined (${label}). Acknowledge briefly or not at all. No follow-up, no alternative offer, no future-pitch paragraph.`,
      tone: 'gracious, brief',
      ctaStrategy: 'None',
      messageJob: 'CLOSE_LOOP',
      nextMove: 'CLOSE',
      objective,
    }
  }

  // A disclosed business problem is first-party evidence. Lead with one
  // relevant, evidence-backed thing and assess it against their own words —
  // not another generic discovery question and not a service pitch.
  const statedNeed = statedNeedFrom(analysis.knowledge)
  if (job === 'ASSESS_OPPORTUNITY' || statedNeed) {
    const evidence = statedNeed ? clipSentence(statedNeed, 140) : 'the problem they disclosed'
    return {
      goal: 'Answer their stated problem with one relevant, evidence-backed fact',
      approach: `They told you the problem: "${evidence}". Lead with one relevant, evidence-backed thing you have actually done or a concrete angle that addresses it, then ask one question that scopes its impact. Do not ask a discovery question first and do not pitch services. Objective: ${label}.`,
      tone: 'peer-level, concrete, no pressure',
      ctaStrategy: 'One question about the impact or constraints of the problem they named. No meeting ask unless they requested one.',
      messageJob: job,
      nextMove: move,
      objective,
    }
  }

  switch (primary) {
    case 'in_house_capability':
    case 'existing_provider':
      return {
        goal: 'Recognise their capability and leave the door open — no service pitch',
        approach: `They ${primary === 'in_house_capability' ? 'have this capability in-house' : 'already work with a provider'}. Acknowledge it directly, never pitch around it, and stop. Objective: ${label}. New facts: ${analysis.knowledge.newFacts.join('; ') || 'none'}.`,
        tone: 'warm, respectful',
        ctaStrategy: 'None',
        messageJob: 'ACKNOWLEDGE_AND_HOLD',
        nextMove: 'WAIT',
        objective,
      }

    case 'deferral': {
      const horizon = analysis.deferralHorizon
        ? ` (${analysis.deferralHorizon})`
        : ''
      return {
        goal: 'Acknowledge the timing and hold — no pitch',
        approach: `They asked to talk later${horizon}. One short acknowledgement at most; do not schedule a follow-up sequence or ask a qualifying question. Objective: ${label}.`,
        tone: 'warm, brief',
        ctaStrategy: 'None',
        messageJob: 'ACKNOWLEDGE_AND_HOLD',
        nextMove: 'WAIT',
        objective,
      }
    }

    case 'humor':
      return {
        goal: 'Acknowledge the joke warmly — do NOT pitch',
        approach: `Their message is tongue-in-cheek${analysis.intents.includes('in_house_capability') ? ' about having the capability in-house' : ''}. Match the warmth in one line, then stop. No probe, no pitch. Objective: ${label}.`,
        tone: 'warm, light, brief',
        ctaStrategy: 'None',
        messageJob: 'ACKNOWLEDGE_AND_HOLD',
        nextMove: 'WAIT',
        objective,
      }

    case 'short_answer': {
      const question = lastOutboundQuestion(context.priorMessages)
      return {
        goal: 'Accept their direct answer — then stop, or ask only the most valuable unknown',
        approach: `They answered your question${question ? ` ("${clipSentence(question, 140)}")` : ''} directly. Do not restart the pitch. One follow-up only if it is the most valuable unknown. Objective: ${label}.`,
        tone: 'warm, direct, no pressure',
        ctaStrategy: 'One question maximum, and only if it is the most valuable unknown.',
        messageJob: job,
        nextMove: move,
        objective,
      }
    }

    case 'technical_discussion':
      return {
        goal: 'Continue the technical exchange peer-to-peer — no service pitch',
        approach: `Their message is a technical discussion (${label}). Answer or explore the specific point with evidence you actually have; do not turn it into a service offer. One focused question at most.`,
        tone: 'peer-level, specific, no fluff',
        ctaStrategy: 'None beyond the technical topic. No meeting or proposal ask.',
        messageJob: job,
        nextMove: move,
        objective,
      }

    case 'partnership':
      return {
        goal: 'Explore the partnership angle once — no service pitch',
        approach: `They raised a partnership/distribution motion (${label}). One concrete, low-commitment exchange of value, grounded in what they said. If there is no real overlap, fall back to a polite close.`,
        tone: 'peer-level, concrete, no pressure',
        ctaStrategy: 'One low-commitment question about the channel they described.',
        messageJob: job,
        nextMove: move,
        objective,
      }

    case 'referral':
      return {
        goal: 'Follow the referral they offered — one respectful question, then stop',
        approach: `They pointed to another person (${label}). Thank them and ask one practical question about that person/introduction. Do not pitch the referrer.`,
        tone: 'warm, respectful, brief',
        ctaStrategy: 'One question about the referred person. No service ask.',
        messageJob: job,
        nextMove: move,
        objective,
      }

    case 'objection':
      return {
        goal: 'Address the objection honestly',
        approach: `Acknowledge their concern. ${analysis.objections.includes('pricing') ? 'Share how pricing is scoped — never invent a number.' : analysis.objections.includes('timing') ? 'Make it easy to pause and resume later.' : 'Provide specific evidence that addresses their concern.'}`,
        tone: 'empathetic, honest, not pushy',
        ctaStrategy: 'No hard CTA — earn trust first',
        messageJob: job,
        nextMove: move,
        objective,
      }

    case 'discovery_question': {
      const pricing = /\b(how much|pricing|cost|rate|budget|what do you charge)\b/i.test(context.replyText)
      return {
        goal: pricing
          ? 'Answer the commercial question without inventing a price'
          : 'Answer their questions directly — before anything else',
        approach: pricing
          ? 'If an approved rate or range exists in facts, share it. Otherwise explain that price follows scope and ask the one question needed to scope. Never invent a number.'
          : 'Lead with the answer. Do not restart the sales pitch. If they asked for examples, share one relevant proof. If they asked about rate, do not invent a number.',
        tone: pricing ? 'transparent, professional' : 'helpful, specific, direct',
        ctaStrategy: pricing ? 'Answer first. One scoping question only if required.' : 'Answer first. At most one follow-up question.',
        messageJob: job,
        nextMove: move,
        objective,
      }
    }

    case 'interest':
      return analysis.intent === 'meeting_request'
        ? {
            goal: 'Confirm the call because they asked — a sync is now more efficient',
            approach: 'They requested a conversation. Confirm. Do not re-pitch.',
            tone: 'professional, prepared',
            ctaStrategy: 'Confirm logistics. One expectation for the call.',
            messageJob: job,
            nextMove: move,
            objective,
          }
        : {
          goal: job === 'PROVIDE_PROOF'
            ? 'Answer the proof or rate question with one relevant fact'
            : 'Use their reply as first-party intelligence and ask only the most valuable unknown',
          approach: `Their words now outrank the original scrape. ${analysis.questions.length > 0 ? 'Answer their questions first.' : 'Do not restart a pitch.'} New facts: ${analysis.knowledge.newFacts.join('; ') || 'none extracted'}. Next uncertainty: ${analysis.knowledge.mostValuableUncertainty ?? 'none'}. Objective: ${label}.`,
          tone: 'warm, direct, no pressure',
          ctaStrategy: 'One question maximum, and only if it is the most valuable unknown. No meeting pitch unless they asked.',
          messageJob: job,
          nextMove: move,
          objective,
        }

    default:
      return {
        // BUG-09: unclear replies (polite deflects, brief acknowledgments) must
        // NOT trigger a fresh pitch. Acknowledge their message briefly and leave
        // the door open — never "came across your work" or "one practical idea".
        goal: 'Acknowledge their message briefly and leave the door open — do NOT pitch',
        approach: `Their message is unclear or polite deflection. Acknowledge it in 1 sentence, offer value if appropriate, do not ask a probing question, do not restart the pitch. Keep it short and warm. Objective: ${label}.`,
        tone: 'warm, brief, no pressure',
        ctaStrategy: 'None — just acknowledge',
        messageJob: 'ACKNOWLEDGE_AND_HOLD',
        nextMove: 'WAIT',
        objective,
      }
  }
}

/**
 * Build the full conversation context for the message generator.
 */
export function buildConversationContext(
  context: ReplyContext,
  analysis: ReplyAnalysis,
): string {
  const parts: string[] = []

  parts.push(`## Deterministic conversation summary (pre-generation)`)
  parts.push(buildDeterministicConversationSummary(context))
  parts.push(``)

  parts.push(`## Conversation Context`)
  parts.push(`Company: ${context.leadCompany}`)
  if (context.contactName) parts.push(`Contact: ${context.contactName}`)
  parts.push(`Stage: ${context.conversationStage}`)
  parts.push(`Their reply meanings: ${analysis.intents.join(', ')}`)
  parts.push(`Their reply intent: ${analysis.intent}`)
  parts.push(`Commercial objective: ${analysis.objective} (${COMMERCIAL_OBJECTIVE_LABEL[analysis.objective]})`)
  if (analysis.deferralHorizon) parts.push(`Deferral horizon: ${analysis.deferralHorizon}`)
  parts.push(`Sentiment: ${analysis.sentiment}`)

  if (context.priorMessages.length > 0) {
    parts.push(``)
    parts.push(`### What was already said:`)
    for (const msg of context.priorMessages.filter((m) => m.sentText).slice(-5)) {
      parts.push(`- [${msg.type}] ${msg.sentText}`)
    }
  }

  if (context.replyText) {
    parts.push(``)
    parts.push(`### Their latest message:`)
    parts.push(context.replyText)
  }

  if (analysis.questions.length > 0) {
    parts.push(``)
    parts.push(`### Questions to answer:`)
    for (const q of analysis.questions) {
      parts.push(`- ${q}`)
    }
  }

  if (analysis.objections.length > 0) {
    parts.push(``)
    parts.push(`### Objections to address:`)
    for (const o of analysis.objections) {
      parts.push(`- ${o}`)
    }
  }

  parts.push(``)
  parts.push(`### First-party state (updated from their reply):`)
  parts.push(`- Job: ${analysis.knowledge.messageJob}`)
  parts.push(`- Next move: ${analysis.knowledge.nextMove}`)
  if (analysis.knowledge.newFacts.length > 0) {
    parts.push(`- New facts: ${analysis.knowledge.newFacts.join('; ')}`)
  }
  if (analysis.knowledge.mostValuableUncertainty) {
    parts.push(`- Most valuable unknown: ${analysis.knowledge.mostValuableUncertainty}`)
  }
  parts.push(`- Do not restart the original pitch. Do not invent rate, scope, or proof.`)

  return parts.join('\n')
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

function clipSentence(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return `${text.slice(0, maxLen - 1).trim()}...`
}

/** The first-party problem/need clause, when the client stated one. */
function statedNeedValue(replyText: string): string | null {
  const match = STATED_NEED.exec(replyText)
  return match ? clipSentence(match[0], 160) : null
}

/** The client-stated need from conversation knowledge, if it is actionable. */
function statedNeedFrom(knowledge: ConversationKnowledge): string | null {
  const value = knowledge.fields.need.value?.trim() ?? ''
  if (!value) return null
  if (/not interested|no outside need|already hired|role is filled/i.test(value)) return null
  return value
}

/** Intents where a stated need can legitimately drive the reply. */
const NEEDABLE_INTENTS: ReadonlySet<ReplyIntent> = new Set<ReplyIntent>([
  'neutral',
  'technical_discussion',
  'interest',
  'discovery_question',
  'short_answer',
])
