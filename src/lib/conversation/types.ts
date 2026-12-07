/**
 * Conversation layer — one thread per lead, read by every message writer.
 *
 * The thread is the ordered list of turns (Me / Client). Memory is the
 * compact, persisted understanding of the deal so far: a rolling summary of
 * turns that fell out of the verbatim window, plus structured deal facts.
 * Keeping the old turns as a summary (updated only when the window moves) is
 * what keeps every draft call small.
 */

export type TurnRole = 'me' | 'client'

export type TurnKind = 'connection' | 'dm' | 'followup' | 'reply' | 'email' | 'upwork' | 'inbound_first'

export interface ConversationTurn {
  id: string
  role: TurnRole
  kind: TurnKind
  text: string
  at: string | null
  /**
   * Who actually sent this turn, through which identity, and how well that is
   * evidenced. Null only when no provenance was resolved (legacy callers).
   */
  sender?: import('@/lib/sales/sender-provenance').MessageProvenance | null
}

/** Where the deal is. Each stage has one job for the next message. */
export type DealStage =
  | 'not_connected'
  | 'connected'
  | 'opened'
  | 'engaged'
  | 'qualifying'
  | 'call_proposed'
  | 'call_booked'
  | 'proposal'
  | 'negotiation'
  | 'won'
  | 'lost'

export interface DealFacts {
  need: string | null
  timeline: string | null
  budget: string | null
  decisionMaker: string | null
  /** Questions the client asked that we have not answered yet. */
  openQuestions: string[]
  objections: string[]
  /** Things we already told them — never repeat. */
  alreadyShared: string[]
  buyingSignals: string[]
  /** What the client said about meeting/calls, availability, preferred channel. */
  nextStepNotes: string | null
}

export interface ClientTurnAnalysis {
  intent: 'interested' | 'question' | 'objection' | 'not_now' | 'not_interested' | 'referral' | 'meeting_request' | 'pricing' | 'neutral' | 'auto_reply'
  sentiment: 'positive' | 'neutral' | 'negative'
  questions: string[]
  buyingSignals: string[]
  summary: string
}

export interface ConversationMemory {
  version: 1
  /** Summary of turns older than the verbatim window. */
  rollingSummary: string
  /** Id of the newest turn folded into rollingSummary. */
  summarizedThroughId: string | null
  facts: DealFacts
  stage: DealStage
  /** Analysis of the latest client turn, keyed by its id. */
  lastClientAnalysis: (ClientTurnAnalysis & { turnId: string }) | null
  updatedAt: string
}

export type ComposeIntent = 'connection' | 'dm' | 'followup' | 'reply' | 'custom'

/**
 * How to handle a client who declined. These change the shape of the reply,
 * never the facts: every strategy is still bounded by "What I can claim".
 */
export type ReplyStrategy =
  | 'respectful_ack'
  | 'technical_connection'
  | 'collaboration'
  | 'future_relationship'

export const REPLY_STRATEGY_META: Record<ReplyStrategy, { label: string; instruction: string }> = {
  respectful_ack: {
    label: 'Respectful acknowledgement',
    instruction: 'Accept their decision gracefully in one short message. No ask, no pitch, no follow-up sequence. Close politely.',
  },
  technical_connection: {
    label: 'Genuine technical connection',
    instruction: 'Acknowledge their decision first, then mention ONE mutually relevant technical topic grounded in their actual role or company. Do not sell another service. End without pressure.',
  },
  collaboration: {
    label: 'Collaboration idea',
    instruction: 'Acknowledge their decision first, then propose one concrete, low-commitment exchange of insight that both sides have an evidence-backed reason to want. If no such reason exists, fall back to a polite close.',
  },
  future_relationship: {
    label: 'Future relationship',
    instruction: 'Leave the door open without creating any follow-up obligation. One short message, no call to action beyond staying in touch.',
  },
}

export interface ComposeRationale {
  goal: string
  stage: DealStage
  answers: string[]
  nextStep: string
  /** Why this message, in one line, for the rep. */
  why: string
}

/** The rep's working draft for a lead, persisted so it survives reloads. */
export interface ComposerDraft {
  intent: ComposeIntent
  text: string
  /** The AI's original text, kept so edits can be learned from on send. */
  originalText: string | null
  rationale: ComposeRationale | null
  updatedAt: string
}

export function emptyDealFacts(): DealFacts {
  return {
    need: null,
    timeline: null,
    budget: null,
    decisionMaker: null,
    openQuestions: [],
    objections: [],
    alreadyShared: [],
    buyingSignals: [],
    nextStepNotes: null,
  }
}

export function emptyMemory(): ConversationMemory {
  return {
    version: 1,
    rollingSummary: '',
    summarizedThroughId: null,
    facts: emptyDealFacts(),
    stage: 'not_connected',
    lastClientAnalysis: null,
    updatedAt: new Date(0).toISOString(),
  }
}
