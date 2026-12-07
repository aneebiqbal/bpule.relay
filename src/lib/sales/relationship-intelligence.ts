/**
 * Relationship intelligence — the layer between "the client said no" and
 * "what may we do about it".
 *
 * Four independent concepts live here and must never be collapsed into one:
 *   1. Sales opportunity state (canonical lead status — owned elsewhere).
 *   2. Recipient response intent (what their message actually means).
 *   3. Potential relationship relevance (a separate, evidence-supported angle).
 *   4. Communication permission (whether outreach is allowed at all).
 *
 * A decline of the service offer is not a lost lead, and a possible
 * collaboration angle never overrides an opt-out. Every relevance claim is
 * backed by an actual field on the lead/conversation; nothing is invented.
 */

import type { ConversationIntent } from '@/lib/conversation/intent'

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
  | 'product_feedback'
  | 'technical_collaboration'
  | 'partnership'
  | 'referral_potential'
  | 'future_timing'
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
  product_feedback: 'Product feedback',
  technical_collaboration: 'Technical collaboration',
  partnership: 'Partnership',
  referral_potential: 'Referral potential',
  future_timing: 'Future timing relevance',
  none_supported: 'No supported alternative opportunity',
}

export const PERMISSION_LABEL: Record<CommunicationPermission, string> = {
  permitted: 'Permitted',
  requires_review: 'Requires review',
  opted_out: 'Explicitly opted out',
  blocked: 'Blocked',
  unknown: 'Unknown',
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
  relevance: RelationshipRelevance[]
  confidence: 'high' | 'medium' | 'low'
  /** Only statements grounded in a stored field or the client's own words. */
  evidence: string[]
  /** Explicitly not established — shown as gaps, never as fact. */
  assumptions: string[]
  summary: string
  recommendedApproach: RecommendedApproach
  actions: DispositionAction[]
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

/**
 * Derive the relationship assessment from stored signals only. Deliberately
 * conservative: when the evidence does not support an alternative angle, the
 * answer is "no supported alternative opportunity", not a guess.
 */
export function assessRelationship(input: RelationshipInput): RelationshipAssessment {
  const text = (input.decidingText ?? '').trim()
  const base = {
    relevance: [] as RelationshipRelevance[],
    evidence: [] as string[],
    assumptions: [] as string[],
    confidence: 'low' as const,
  }

  if (input.suppressed) {
    return {
      ...base,
      responseIntent: input.intent.declined ? 'not_interested_in_service' : 'unclear',
      communicationPermission: 'opted_out',
      confidence: 'high',
      evidence: ['This lead has an active suppression record.'],
      summary: 'Outreach is suppressed for this lead. No further contact, including alternative angles.',
      recommendedApproach: 'no_contact',
      actions: [noFurtherContactAction()],
    }
  }

  // An explicit no-contact request blocks every future pitch, whatever the
  // relationship might otherwise allow.
  if (isOptOut(input.intent)) {
    return {
      ...base,
      responseIntent: 'no_contact_request',
      communicationPermission: 'opted_out',
      confidence: 'high',
      evidence: [`The client asked not to be contacted: "${clip(text)}"`],
      summary: 'They asked not to be contacted. This blocks all outreach, including alternative pitches.',
      recommendedApproach: 'no_contact',
      actions: [noFurtherContactAction()],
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
      evidence: [`They asked to talk later: "${clip(text)}"`],
      assumptions: ['No buying interest is established.'],
      summary: `They declined the current offer but left the door open on timing. No pitching before they reopen it.`,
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
    }
  }

  if (!input.intent.declined) {
    // No decline to interpret. The conversation layer owns interest/questions.
    return {
      ...base,
      responseIntent: input.intent.class === 'POSITIVE' || input.intent.class === 'QUESTION'
        ? input.intent.class === 'QUESTION' ? 'asking_question' : 'interested'
        : 'unclear',
      communicationPermission: 'permitted',
      confidence: 'medium',
      assumptions: ['No refusal to interpret.'],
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
    }
  }

  // A decline. Distinguish "already with a provider" from a plain refusal.
  const provider = alreadyWithProvider(text)
  const relevance: RelationshipRelevance[] = []
  const evidence: string[] = [`They declined the current offer: "${clip(text)}"`]

  // Ground any alternative angle in the recipient's stored role/company only.
  // We do not claim interests, needs or connections that are not recorded.
  const roleLine = [input.contactTitle, input.company].filter(Boolean).join(' at ')
  if (roleLine) {
    evidence.push(`Recipient context on file: ${roleLine}.`)
    // A technical/adjacent role is a *possible* collaboration surface, not a
    // reason to pitch. It is surfaced as low-confidence and requires research.
    if (input.contactTitle && /engineer|developer|cto|technical|product|founder|owner|manager/i.test(input.contactTitle)) {
      relevance.push('technical_collaboration')
      base.assumptions.push('Their role suggests a possible technical conversation; no interest has been expressed.')
    }
  }

  const responseIntent: ResponseIntent = provider
    ? 'already_with_provider'
    : 'not_interested_in_service'

  const supportedAlternative = relevance.length > 0
  return {
    ...base,
    relevance: supportedAlternative ? relevance : ['none_supported'],
    responseIntent,
    // A plain decline permits one cautious, human-reviewed step at most. Never
    // an automatic follow-up sequence.
    communicationPermission: 'requires_review',
    confidence: supportedAlternative ? 'medium' : 'high',
    evidence,
    assumptions: supportedAlternative
      ? [...base.assumptions, 'A collaboration angle is only worth researching if the recipient background supports it.']
      : ['No stored evidence supports an alternative opportunity for this contact.'],
    summary: supportedAlternative
      ? `They declined the current service offer. Their recorded role (${roleLine}) leaves room for a separate professional conversation, but no buying interest is established and none should be assumed.`
      : `They declined the current service offer and no stored evidence supports a separate opportunity. The original sales opportunity is closed; the relationship itself is not lost.`,
    recommendedApproach: supportedAlternative ? 'technical_connection' : 'polite_close',
    actions: [
      {
        id: 'acknowledge_close',
        label: 'Acknowledge and close',
        description: 'Send one short, respectful acknowledgement. No follow-up sequence.',
        permitted: true,
      },
      { ...markDeclinedAction(), permitted: true },
      supportedAlternative
        ? {
            id: 'research_collaboration',
            label: 'Research a possible collaboration',
            description: 'Check their public background before drafting anything. Never assume interest.',
            permitted: true,
          }
        : {
            id: 'research_collaboration',
            label: 'Research a possible collaboration',
            description: 'No supported angle was found, so this stays disabled.',
            permitted: false,
            reason: 'No stored evidence supports an alternative opportunity.',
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
  }
}

function clip(text: string, max = 160): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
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
