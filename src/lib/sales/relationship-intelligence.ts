/**
 * Relationship intelligence — the layer between "the client said no" and
 * "what may we do about it".
 *
 * Four independent concepts live here and must never be collapsed into one:
 *   1. Sales opportunity state (canonical lead status — owned elsewhere).
 *   2. Recipient response intent (what their message actually means).
 *   3. Potential commercial objective (a separate, evidence-supported angle).
 *   4. Communication permission (whether outreach is allowed at all).
 *
 * A decline of the service offer is not a lost lead, and a possible
 * collaboration angle never overrides an opt-out. Every angle carries a basis:
 * EVIDENCE comes from the client's own words or a stored field; HYPOTHESIS is a
 * research lead and is labelled as such. A job title alone is never evidence of
 * commercial interest.
 */

import type { ConversationIntent } from '@/lib/conversation/intent'
import { COMPANY_CAPABILITIES, PRODUCT_ASSETS } from './company-knowledge'

export type ResponseIntent =
  | 'interested'
  | 'asking_question'
  | 'not_now'
  | 'not_interested_in_service'
  | 'already_with_provider'
  | 'no_contact_request'
  | 'unclear'
  | 'other'

export type RelationshipRelevance =
  | 'original_service_fit'
  | 'service_opportunity'
  | 'product_feedback'
  | 'technical_collaboration'
  | 'product_collaboration'
  | 'partnership'
  | 'sales_distribution_partnership'
  | 'referral_relationship'
  | 'referral_potential'
  | 'future_timing'
  | 'future_opportunity'
  | 'none_supported'

export type CommunicationPermission =
  | 'permitted'
  | 'requires_review'
  | 'opted_out'
  | 'blocked'
  | 'unknown'

export type RecommendedApproach =
  | 'respectful_ack'
  | 'technical_connection'
  | 'collaboration'
  | 'future_relationship'
  | 'polite_close'
  | 'no_contact'

/** The commercial objectives a relationship can be reopened or pursued under. */
export type CommercialObjective =
  | 'service_opportunity'
  | 'sales_distribution_partnership'
  | 'referral_relationship'
  | 'referral'
  | 'product_collaboration'
  | 'technical_exchange'
  | 'technical_collaboration'
  | 'peer_partnership'
  | 'product_feedback'
  | 'future_opportunity'
  | 'future_relationship'
  | 'respectful_closure'
  | 'no_action'

export type AngleBasis = 'EVIDENCE' | 'HYPOTHESIS'

export interface OpportunityAngle {
  objective: CommercialObjective
  label: string
  basis: AngleBasis
  /** Why this angle exists, in one sentence. */
  rationale: string
  /** The stored/client statements that support it. Empty for a hypothesis. */
  evidence: string[]
  /** Set only for product collaboration, where a specific product fits. */
  asset?: 'Relay' | 'Clipdesk'
}

export const COMMERCIAL_OBJECTIVE_LABEL: Record<CommercialObjective, string> = {
  service_opportunity: 'Service opportunity',
  sales_distribution_partnership: 'Sales / distribution partnership',
  referral_relationship: 'Referral relationship',
  referral: 'Referral',
  product_collaboration: 'Product collaboration',
  technical_exchange: 'Technical exchange',
  technical_collaboration: 'Technical collaboration',
  peer_partnership: 'Peer partnership',
  product_feedback: 'Product feedback',
  future_opportunity: 'Future opportunity',
  future_relationship: 'Future relationship',
  respectful_closure: 'Respectful closure',
  no_action: 'No action',
}

/**
 * Objectives that must produce silence. A decline/opt-out closes the thread;
 * a deferral keeps it for later without a pitch; no_action is an explicit
 * opt-out. `buildRevenueStrategy` maps these to a NO_ACTION/CLOSE decision.
 */
export const SILENT_COMMERCIAL_OBJECTIVES: ReadonlySet<CommercialObjective> = new Set([
  'no_action',
  'respectful_closure',
  'future_relationship',
])

/** Relationship angles that are worth one reply, but never a service pitch. */
export const RELATIONSHIP_COMMERCIAL_OBJECTIVES: ReadonlySet<CommercialObjective> = new Set([
  'peer_partnership',
  'technical_exchange',
  'referral',
  'product_collaboration',
])

export function isSilentObjective(objective: CommercialObjective | null | undefined): boolean {
  return objective != null && SILENT_COMMERCIAL_OBJECTIVES.has(objective)
}

export function isRelationshipObjective(objective: CommercialObjective | null | undefined): boolean {
  return objective != null && RELATIONSHIP_COMMERCIAL_OBJECTIVES.has(objective)
}

export type CommunicationMode = 'personal' | 'commercial' | 'auto'

export interface CommunicationModeInput {
  /** Requested mode; 'auto' resolves from the objective and relationship state. */
  mode?: CommunicationMode
  objective: CommercialObjective | null
  intent: ConversationIntent
  /** Active suppression row — a mode never overrides it. */
  suppressed?: boolean
  communicationPermission?: CommunicationPermission | null
}

export interface CommunicationModeRecommendation {
  /** Resolved mode; 'auto' never survives a resolution. */
  mode: Exclude<CommunicationMode, 'auto'>
  rationale: string
  /** False when suppression or an opt-out blocks outreach; mode never overrides it. */
  outreachAllowed: boolean
}

/**
 * Objectives that carry a predetermined commercial pitch. Everything else —
 * referral, technical/peer exchange, feedback, closure — stays personal.
 */
const COMMERCIAL_MODE_OBJECTIVES: ReadonlySet<CommercialObjective> = new Set([
  'service_opportunity',
  'sales_distribution_partnership',
  'product_collaboration',
])

function isCommercialModeObjective(objective: CommercialObjective | null): boolean {
  return objective != null && COMMERCIAL_MODE_OBJECTIVES.has(objective)
}

/**
 * Resolve how the next message should read. Personal means no predetermined
 * pitch; commercial means an explicit, approved objective. 'auto' resolves to
 * one of them. Suppression and opt-out always win: the result says so and never
 * authorises contact.
 */
export function recommendCommunicationMode(input: CommunicationModeInput): CommunicationModeRecommendation {
  const optedOut = input.communicationPermission === 'opted_out'
    || (input.intent.class === 'NEGATIVE' && isExplicitOptOut(input.intent.decidingText))
  const blocked = input.suppressed === true
    || optedOut
    || input.communicationPermission === 'blocked'

  if (blocked) {
    return {
      mode: 'personal',
      rationale: 'Suppression or an explicit opt-out forbids outreach; no mode overrides it.',
      outreachAllowed: false,
    }
  }

  // A refusal or deferral is handled personally, whatever objective is stored.
  if (input.intent.declined || input.intent.deferred) {
    return {
      mode: 'personal',
      rationale: 'They declined or deferred, so there is no pitch to make.',
      outreachAllowed: true,
    }
  }

  const objective = input.objective
  const label = objective ? COMMERCIAL_OBJECTIVE_LABEL[objective] : null
  const commercial = isCommercialModeObjective(objective)
  const requested = input.mode ?? 'auto'
  let mode: Exclude<CommunicationMode, 'auto'>
  let rationale: string

  if (requested === 'personal') {
    mode = 'personal'
    rationale = 'Personal mode requested — no predetermined pitch.'
  } else if (requested === 'commercial' && !commercial) {
    mode = 'personal'
    rationale = 'Commercial mode needs an approved commercial objective; none is established, so no pitch.'
  } else if (commercial) {
    mode = 'commercial'
    rationale = `${label} is an approved commercial objective.`
  } else if (label) {
    mode = 'personal'
    rationale = `${label} is relationship-only — no predetermined pitch.`
  } else {
    mode = 'personal'
    rationale = 'No commercial objective is established — personal, pitch-free communication only.'
  }

  return { mode, rationale, outreachAllowed: true }
}

export const RESPONSE_INTENT_LABEL: Record<ResponseIntent, string> = {
  interested: 'Interested',
  asking_question: 'Asking a question',
  not_now: 'Not now',
  not_interested_in_service: 'Not interested in this service',
  already_with_provider: 'Already working with another provider',
  no_contact_request: 'Asked not to be contacted',
  unclear: 'Unclear',
  other: 'Other',
}

export const RELEVANCE_LABEL: Record<RelationshipRelevance, string> = {
  original_service_fit: 'Original service fit',
  service_opportunity: 'Service opportunity',
  product_feedback: 'Product feedback',
  technical_collaboration: 'Technical collaboration',
  product_collaboration: 'Product collaboration',
  partnership: 'Partnership',
  sales_distribution_partnership: 'Sales / distribution partnership',
  referral_relationship: 'Referral relationship',
  referral_potential: 'Referral potential',
  future_timing: 'Future timing relevance',
  future_opportunity: 'Future opportunity',
  none_supported: 'No supported alternative opportunity',
}

export const PERMISSION_LABEL: Record<CommunicationPermission, string> = {
  permitted: 'Permitted',
  requires_review: 'Requires review',
  opted_out: 'Explicitly opted out',
  blocked: 'Blocked',
  unknown: 'Unknown',
}

/** Terminal opportunity statuses — no outbound message is permitted. */
export const TERMINAL_LEAD_STATUSES: ReadonlySet<string> = new Set(['won', 'lost', 'dead', 'no'])

/**
 * The one canonical communication permission for a lead. Shared by the composer,
 * the inbox rail and the relationship panel, so no surface invents its own rule.
 * Suppression and an explicit opt-out both read as opted_out; a plain decline
 * needs a human review; a terminal opportunity is blocked.
 */
export function communicationPermissionFor(input: {
  status: string | null | undefined
  declined: boolean
  decidingText: string | null | undefined
  suppressed: boolean
}): CommunicationPermission {
  if (input.suppressed) return 'opted_out'
  if (input.declined && isExplicitOptOut(input.decidingText)) return 'opted_out'
  if (input.status != null && TERMINAL_LEAD_STATUSES.has(input.status)) return 'blocked'
  if (input.declined) return 'requires_review'
  return 'permitted'
}

export interface DispositionAction {
  id: 'acknowledge_close' | 'keep_for_later' | 'mark_declined' | 'research_collaboration' | 'draft_response' | 'no_further_contact'
  label: string
  description: string
  /** False when the current permission/intent makes the action unavailable. */
  permitted: boolean
  reason?: string
}

export interface RelationshipAssessment {
  responseIntent: ResponseIntent
  communicationPermission: CommunicationPermission
  /** Supported objectives (EVIDENCE). `none_supported` when there are none. */
  relevance: RelationshipRelevance[]
  /** Every angle considered, including hypotheses. */
  angles: OpportunityAngle[]
  confidence: 'high' | 'medium' | 'low'
  /** Only statements grounded in a stored field or the client's own words. */
  evidence: string[]
  /** Hypotheses and gaps — shown as "not established", never as fact. */
  assumptions: string[]
  summary: string
  recommendedApproach: RecommendedApproach
  actions: DispositionAction[]
  /** One best next action, not a menu. */
  recommendedNextAction: string
}

export interface RelationshipInput {
  leadStatus: string | null
  /** Result of resolveConversationIntent over the client's messages. */
  intent: ConversationIntent
  /** The deciding client text, when there is one. */
  decidingText: string | null
  /** Active suppression row for the lead — one authority, no bypass. */
  suppressed?: boolean
  contactTitle?: string | null
  company?: string | null
  /** Canonical intelligence blob, used only to surface already-verified facts. */
  canonicalIntelligence?: Record<string, unknown> | null
  /** Stored qualification signal shown during prospecting. */
  signalEvidence?: string | null
  /** Deal facts extracted from the conversation, when available. */
  memory?: { need?: string | null; timeline?: string | null; budget?: string | null } | null
}

const REFERRAL_CUE = /\b(?:introduce you to|talk to my|reach out to my|speak to my|loop in|cc me|refer (?:you |)to|my colleague|my partner|the person who handles|better for)\b/i
const PARTNERSHIP_CUE = /\b(?:partner(?:ship)?|distribut(?:or|ion|ors)|resell|white[- ]?label|agency|referral program|affiliate|channel partner|integrator|referral partner)\b/i
const FEEDBACK_CUE = /\b(?:feedback|beta|early access|try (?:it|the product|relay|clipdesk)|test (?:it|the product)|would use|pay for|love to see|roadmap)\b/i
const TECHNICAL_CUE = /\b(?:architecture|api|integration|engineer(?:ing)?|platform|infrastructure|data pipeline|ai|machine learning|developer|code|technical|system)\b/i

function clip(text: string, max = 160): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

function intentText(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim()
}

function evidenceLine(text: string): string {
  return `"${clip(text)}"`
}

/**
 * Build the evidence-backed angles for a declined thread. Anything not stated by
 * the client or a stored field stays a hypothesis.
 */
export function assessDeclinedAngles(input: {
  text: string
  contactTitle: string | null | undefined
  company: string | null | undefined
  signalEvidence: string | null | undefined
  memoryNeed: string | null | undefined
}): OpportunityAngle[] {
  const angles: OpportunityAngle[] = []
  const t = input.text
  const roleLine = [input.contactTitle, input.company].filter(Boolean).join(' at ')
  const context = [roleLine, input.signalEvidence, input.memoryNeed].filter(Boolean).join('. ')

  if (REFERRAL_CUE.test(t)) {
    angles.push({
      objective: 'referral_relationship',
      label: COMMERCIAL_OBJECTIVE_LABEL.referral_relationship,
      basis: 'EVIDENCE',
      rationale: 'They pointed to another person or team.',
      evidence: [`Their message contains a referral cue: ${evidenceLine(t)}`],
    })
  }

  if (PARTNERSHIP_CUE.test(t)) {
    angles.push({
      objective: 'sales_distribution_partnership',
      label: COMMERCIAL_OBJECTIVE_LABEL.sales_distribution_partnership,
      basis: 'EVIDENCE',
      rationale: 'They raised a partnership, distribution or agency arrangement.',
      evidence: [`Their message mentions a partnership channel: ${evidenceLine(t)}`],
    })
  }

  if (FEEDBACK_CUE.test(t)) {
    angles.push({
      objective: 'product_feedback',
      label: COMMERCIAL_OBJECTIVE_LABEL.product_feedback,
      basis: 'EVIDENCE',
      rationale: 'They offered or asked for product feedback.',
      evidence: [`Their message mentions feedback or early access: ${evidenceLine(t)}`],
    })
  }

  // Technical collaboration needs their own technical words, not just a title.
  if (TECHNICAL_CUE.test(t) && context) {
    angles.push({
      objective: 'technical_collaboration',
      label: COMMERCIAL_OBJECTIVE_LABEL.technical_collaboration,
      basis: 'EVIDENCE',
      rationale: 'Their own message raises a technical topic that overlaps our work.',
      evidence: [`Technical cue in their message: ${evidenceLine(t)}`, ...(context ? [`Stored context: ${clip(context)}`] : [])],
    })
  } else if (TECHNICAL_CUE.test(context) && input.contactTitle) {
    // Title/context match only — a research lead, explicitly not evidence.
    angles.push({
      objective: 'technical_collaboration',
      label: COMMERCIAL_OBJECTIVE_LABEL.technical_collaboration,
      basis: 'HYPOTHESIS',
      rationale: `Their role (${clip(input.contactTitle)}) suggests a technical conversation; they have not raised one themselves.`,
      evidence: [],
    })
  }

  // Product collaboration: only where their stated context matches a real asset.
  const asset = PRODUCT_ASSETS.find((p) =>
    p.adjacentRoles.test(input.contactTitle ?? '') || p.adjacentRoles.test(input.memoryNeed ?? ''),
  )
  const assetCapability = asset
    ? COMPANY_CAPABILITIES.find((c) => c.id === (asset.name === 'Relay' ? 'product_operations' : 'creator_tooling'))
    : undefined
  if (asset && PARTNERSHIP_CUE.test(t)) {
    angles.push({
      objective: 'product_collaboration',
      label: COMMERCIAL_OBJECTIVE_LABEL.product_collaboration,
      basis: 'EVIDENCE',
      rationale: `${asset.name} may be relevant to the channel they described.`,
      evidence: [
        `Channel cue: ${evidenceLine(t)}`,
        `${asset.name}: ${asset.capability}`,
        ...(assetCapability ? [`Approved capability: ${assetCapability.description}`] : []),
      ],
      asset: asset.name,
    })
  } else if (asset) {
    angles.push({
      objective: 'product_collaboration',
      label: COMMERCIAL_OBJECTIVE_LABEL.product_collaboration,
      basis: 'HYPOTHESIS',
      rationale: `${asset.name} could be relevant to their role, but they have not asked about it.`,
      evidence: [],
      asset: asset.name,
    })
  }

  return angles
}

/** True when the client's own words ask us to stop contacting them. */
export function isExplicitOptOut(text: string | null | undefined): boolean {
  return /stop|unsubscribe|remove me|do not (contact|message|email)|don'?t (contact|message|email)|not interested in being contacted|please (?:do not|don'?t) (?:message|contact|email|write)/i.test(
    text ?? '',
  )
}

function isOptOut(intent: ConversationIntent): boolean {
  return intent.class === 'NEGATIVE' && isExplicitOptOut(intent.decidingText)
}

function alreadyWithProvider(text: string): boolean {
  return /\b(already (?:have|working with|using)|we have (?:a|our own) (?:team|vendor|agency)|went with (?:someone|another|different|other)|appointed|selected|chosen)\b/i.test(text)
}

function nextActionFor(input: {
  declined: boolean
  deferred: boolean
  optedOut: boolean
  angles: OpportunityAngle[]
  hasServiceInterest: boolean
}): string {
  if (input.optedOut) return 'Record no further contact. Do not send anything.'
  if (input.declined) {
    const best = input.angles.find((a) => a.basis === 'EVIDENCE') ?? input.angles[0]
    if (!best) return 'Acknowledge and close politely. Reopen only if a new objective appears.'
    switch (best.objective) {
      case 'referral_relationship':
        return 'Ask one respectful question about the person they suggested, then stop.'
      case 'sales_distribution_partnership':
        return 'Draft a short partnership note for human review; do not pitch services.'
      case 'product_feedback':
        return 'Send a short thank-you and offer one concrete way to share feedback.'
      case 'product_collaboration':
        return `Research whether ${best.asset ?? 'our products'} genuinely fits, then draft one low-pressure note.`
      case 'technical_collaboration':
        return 'Research their technical context, then draft one topic-specific question.'
      default:
        return 'Acknowledge and close politely. Keep the record for later if timing changes.'
    }
  }
  if (input.deferred) return 'Keep for later; re-check only when they reopen the conversation.'
  if (input.hasServiceInterest) return 'Reply with the answer or next step they asked for.'
  return 'Review the lead before any outreach.'
}

/**
 * Derive the relationship assessment from stored signals only. Deliberately
 * conservative: when the evidence does not support an alternative angle, the
 * answer is "no supported alternative opportunity", not a guess.
 */
export function assessRelationship(input: RelationshipInput): RelationshipAssessment {
  const text = intentText(input.decidingText)
  const base = {
    angles: [] as OpportunityAngle[],
    evidence: [] as string[],
    assumptions: [] as string[],
    confidence: 'low' as const,
  }

  if (input.suppressed) {
    return {
      ...base,
      responseIntent: input.intent.declined ? 'not_interested_in_service' : 'unclear',
      communicationPermission: 'opted_out',
      relevance: ['none_supported'],
      confidence: 'high',
      evidence: ['This lead has an active suppression record.'],
      summary: 'Outreach is suppressed for this lead. No further contact, including alternative angles.',
      recommendedApproach: 'no_contact',
      actions: [noFurtherContactAction()],
      recommendedNextAction: nextActionFor({ declined: false, deferred: false, optedOut: true, angles: [], hasServiceInterest: false }),
    }
  }

  if (isOptOut(input.intent)) {
    return {
      ...base,
      responseIntent: 'no_contact_request',
      communicationPermission: 'opted_out',
      relevance: ['none_supported'],
      confidence: 'high',
      evidence: [`The client asked not to be contacted: ${evidenceLine(text)}`],
      summary: 'They asked not to be contacted. This blocks all outreach, including alternative pitches.',
      recommendedApproach: 'no_contact',
      actions: [noFurtherContactAction()],
      recommendedNextAction: nextActionFor({ declined: true, deferred: false, optedOut: true, angles: [], hasServiceInterest: false }),
    }
  }

  if (input.intent.deferred) {
    const relevance: RelationshipRelevance[] = ['future_timing']
    return {
      ...base,
      responseIntent: 'not_now',
      communicationPermission: 'permitted',
      relevance,
      confidence: 'high',
      evidence: [`They asked to talk later: ${evidenceLine(text)}`],
      assumptions: ['No buying interest is established.'],
      summary: 'They declined the current offer but left the door open on timing. No pitching before they reopen it.',
      recommendedApproach: 'future_relationship',
      actions: [
        {
          id: 'keep_for_later',
          label: 'Keep for later',
          description: 'Preserve the conversation and re-check when they are ready.',
          permitted: true,
        },
        {
          id: 'acknowledge_close',
          label: 'Acknowledge and close',
          description: 'Send one short acknowledgement; do not schedule a follow-up sequence.',
          permitted: true,
        },
        { ...markDeclinedAction(), permitted: true },
      ],
      recommendedNextAction: nextActionFor({ declined: false, deferred: true, optedOut: false, angles: [], hasServiceInterest: false }),
    }
  }

  if (!input.intent.declined) {
    const hasServiceInterest = input.intent.class === 'POSITIVE' || input.intent.class === 'QUESTION'
    const serviceAngle: OpportunityAngle = {
      objective: 'service_opportunity',
      label: COMMERCIAL_OBJECTIVE_LABEL.service_opportunity,
      basis: 'EVIDENCE',
      rationale: 'They are engaged in the original service conversation.',
      evidence: [input.intent.reason, ...(input.signalEvidence ? [`Why this lead: ${clip(input.signalEvidence)}`] : [])].filter(Boolean),
    }
    return {
      ...base,
      angles: [serviceAngle],
      responseIntent: hasServiceInterest
        ? input.intent.class === 'QUESTION' ? 'asking_question' : 'interested'
        : 'unclear',
      communicationPermission: 'permitted',
      relevance: ['service_opportunity'],
      confidence: 'medium',
      evidence: [input.intent.reason],
      assumptions: [],
      summary: 'There is no refusal on this thread. Continue the normal sales workflow.',
      recommendedApproach: 'respectful_ack',
      actions: [
        {
          id: 'draft_response',
          label: 'Draft reply',
          description: 'Write the next reply with the conversation context.',
          permitted: true,
        },
      ],
      recommendedNextAction: nextActionFor({ declined: false, deferred: false, optedOut: false, angles: [serviceAngle], hasServiceInterest: hasServiceInterest }),
    }
  }

  // A decline. Distinguish "already with a provider" from a plain refusal, then
  // look for explicit, evidence-backed alternatives.
  const provider = alreadyWithProvider(text)
  const angles = assessDeclinedAngles({
    text,
    contactTitle: input.contactTitle,
    company: input.company,
    signalEvidence: input.signalEvidence,
    memoryNeed: input.memory?.need ?? null,
  })
  const supported = angles.filter((a) => a.basis === 'EVIDENCE')
  const hypotheses = angles.filter((a) => a.basis === 'HYPOTHESIS')

  const evidence: string[] = [`They declined the current offer: ${evidenceLine(text)}`]
  const roleLine = [input.contactTitle, input.company].filter(Boolean).join(' at ')
  if (roleLine) evidence.push(`Recipient context on file: ${roleLine}.`)

  const responseIntent: ResponseIntent = provider ? 'already_with_provider' : 'not_interested_in_service'
  const relevance: RelationshipRelevance[] = supported.length > 0
    ? supported.map((a) => objectiveToRelevance(a.objective))
    : ['none_supported']

  return {
    ...base,
    angles,
    responseIntent,
    // A plain decline permits one cautious, human-reviewed step at most. Never
    // an automatic follow-up sequence.
    communicationPermission: 'requires_review',
    relevance,
    confidence: supported.length > 0 ? 'medium' : 'high',
    evidence,
    assumptions: [
      ...hypotheses.map((h) => h.rationale),
      ...(supported.length > 0
        ? ['A collaboration angle is worth researching before anything is drafted.']
        : ['No stored evidence supports an alternative opportunity for this contact.']),
    ],
    summary: supported.length > 0
      ? `They declined the current service offer. Their own words leave room for a separate professional conversation (${supported.map((a) => a.label).join('; ')}), but no buying interest is established and none should be assumed.`
      : `They declined the current service offer and no stored evidence supports a separate opportunity. The original sales opportunity is closed; the relationship itself is not lost.`,
    recommendedApproach: supported.length > 0
      ? supported[0].objective === 'technical_collaboration' || supported[0].objective === 'product_collaboration'
        ? 'technical_connection'
        : 'collaboration'
      : 'polite_close',
    actions: [
      {
        id: 'acknowledge_close',
        label: 'Acknowledge and close',
        description: 'Send one short, respectful acknowledgement. No follow-up sequence.',
        permitted: true,
      },
      { ...markDeclinedAction(), permitted: true },
      {
        id: 'research_collaboration',
        label: 'Research a possible angle',
        description: supported.length > 0
          ? 'Check the public background and approved product knowledge before drafting anything.'
          : 'No supported angle was found, so this stays disabled.',
        permitted: supported.length > 0,
        reason: supported.length > 0 ? undefined : 'No stored evidence supports an alternative opportunity.',
      },
      {
        id: 'draft_response',
        label: 'Draft a respectful response',
        description: 'Grounded in what they actually said; you approve before anything is sent.',
        permitted: true,
      },
      {
        id: 'keep_for_later',
        label: 'Keep for later',
        description: 'Preserve the thread without scheduling outreach.',
        permitted: true,
      },
    ],
    recommendedNextAction: nextActionFor({ declined: true, deferred: false, optedOut: false, angles, hasServiceInterest: false }),
  }
}

export interface ReopenObjective {
  objective: CommercialObjective
  evidence: string[]
  ownerRepId: string | null
  nextAction: string
  reopenedAt: string
}

/**
 * Read a stored reopen objective from conversation_states.commercial_state.
 * A malformed/absent value is null — never invented.
 */
export function reopenObjectiveFrom(state: Record<string, unknown> | null | undefined): ReopenObjective | null {
  if (!state) return null
  const raw = state.reopen
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const objective = typeof r.objective === 'string' ? r.objective : ''
  if (!objective || !(objective in COMMERCIAL_OBJECTIVE_LABEL)) return null
  return {
    objective: objective as CommercialObjective,
    evidence: Array.isArray(r.evidence) ? r.evidence.map(String).filter(Boolean) : [],
    ownerRepId: typeof r.ownerRepId === 'string' ? r.ownerRepId : null,
    nextAction: typeof r.nextAction === 'string' ? r.nextAction : '',
    reopenedAt: typeof r.reopenedAt === 'string' ? r.reopenedAt : '',
  }
}

/** The single best next action for a reopened objective. */
export function recommendedActionForObjective(objective: CommercialObjective): string {
  switch (objective) {
    case 'service_opportunity': return 'Draft a reply that addresses the new service need.'
    case 'sales_distribution_partnership': return 'Draft a short partnership note for human review; do not pitch services.'
    case 'referral_relationship':
    case 'referral': return 'Ask one respectful question about the person they suggested, then stop.'
    case 'product_collaboration': return 'Research the product fit, then draft one low-pressure note.'
    case 'technical_exchange':
    case 'technical_collaboration': return 'Answer their technical point directly; no service pitch.'
    case 'peer_partnership': return 'Draft one peer-level note about a shared technical or product topic; no service pitch.'
    case 'product_feedback': return 'Send a short thank-you and offer one concrete way to share feedback.'
    case 'future_opportunity':
    case 'future_relationship': return 'Keep for later; re-check only when they reopen the conversation.'
    case 'respectful_closure': return 'Record the closure. Do not send anything further.'
    case 'no_action': return 'Do nothing. Silence is the correct result.'
  }
}

function objectiveToRelevance(objective: CommercialObjective): RelationshipRelevance {
  switch (objective) {
    case 'service_opportunity': return 'service_opportunity'
    case 'sales_distribution_partnership': return 'sales_distribution_partnership'
    case 'referral_relationship':
    case 'referral': return 'referral_relationship'
    case 'product_collaboration': return 'product_collaboration'
    case 'technical_exchange':
    case 'technical_collaboration': return 'technical_collaboration'
    case 'peer_partnership': return 'partnership'
    case 'product_feedback': return 'product_feedback'
    case 'future_opportunity':
    case 'future_relationship': return 'future_timing'
    case 'respectful_closure':
    case 'no_action': return 'none_supported'
  }
}

function markDeclinedAction(): DispositionAction {
  return {
    id: 'mark_declined',
    label: 'Mark original opportunity declined',
    description: 'Close the sales opportunity while preserving the conversation and history.',
    permitted: true,
  }
}

function noFurtherContactAction(): DispositionAction {
  return {
    id: 'no_further_contact',
    label: 'Record no further contact',
    description: 'Honour the opt-out. No message, follow-up or alternative pitch will be created.',
    permitted: true,
  }
}
