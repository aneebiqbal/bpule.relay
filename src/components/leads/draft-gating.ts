/**
 * Draft gating — one pure policy for "may a message be drafted or sent here".
 *
 * Every warning the workspace shows comes from here, and every warning carries
 * an action or an explicit reason: a dead-end warning is worse than none,
 * because the rep stops trusting the surface. The module also owns the trusted
 * AI context (which inbound turns may be handed to generation) and the reply
 * draftability decision, so the composer, the tests and the eventual server
 * enforcement read one rule.
 *
 * Pure on purpose: no store, no fetch, deterministic.
 */
import type { LeadDetail } from '@/lib/store/types'
import type { Message } from '@/lib/domain/types'
import { SCORING_VERSION } from '@/lib/intelligence-v3/versions'
import { classifyClientMessage, resolveConversationIntent } from '@/lib/conversation/intent'
import { isExplicitOptOut } from '@/lib/sales/relationship-intelligence'

export type GenerationBlockKind =
  | 'stale_score'
  | 'research_missing'
  | 'identity_unresolved'
  | 'permission_sending'

/**
 * Minimal local mirror of the scoring agent's `generationBlock` contract.
 * Consumed when the server attaches it to the lead; the workspace still works
 * (and tests stay deterministic) when it is absent.
 */
export interface ScoringGenerationBlock {
  kind: string
  reason?: string | null
}

export interface BlockAction {
  kind: 'rescore' | 'research' | 'review_identity'
  label: string
  href?: string
}

export interface ResolvedGenerationBlock {
  kind: GenerationBlockKind
  title: string
  reason: string
  tone: 'warning' | 'danger'
  /** Null only for a hard permission block, which carries the exact reason. */
  action: BlockAction | null
}

const BLOCK_TITLE: Record<GenerationBlockKind, string> = {
  stale_score: 'Score is stale',
  research_missing: 'Research is missing',
  identity_unresolved: 'Sender identity unresolved',
  permission_sending: 'Contact is blocked',
}

const KIND_ALIASES: Record<string, GenerationBlockKind> = {
  stale_score: 'stale_score',
  score_stale: 'stale_score',
  stale: 'stale_score',
  research_missing: 'research_missing',
  missing_research: 'research_missing',
  research: 'research_missing',
  identity_unresolved: 'identity_unresolved',
  identity: 'identity_unresolved',
  sender_unverified: 'identity_unresolved',
  sender_review: 'identity_unresolved',
  permission_sending: 'permission_sending',
  permission_blocked: 'permission_sending',
  sending_blocked: 'permission_sending',
  permission: 'permission_sending',
  suppressed: 'permission_sending',
  opted_out: 'permission_sending',
}

function normalizeKind(kind: string): GenerationBlockKind | null {
  return KIND_ALIASES[kind.trim().toLowerCase()] ?? null
}

const BLOCK_ORDER: GenerationBlockKind[] = [
  'permission_sending',
  'identity_unresolved',
  'stale_score',
  'research_missing',
]

function clip(text: string | null | undefined, max = 120): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

export interface GenerationGate {
  blocks: ResolvedGenerationBlock[]
  /** True when contact is hard-blocked (suppression / opt-out / do-not-contact). */
  hardBlocked: boolean
}

/**
 * Resolve every warning this lead needs, each with its action. The scoring
 * agent's blocks win on wording; local derivation fills any kind it omitted so
 * a missing contract never silently drops a warning.
 */
export function resolveGenerationBlocks(input: {
  lead: LeadDetail
  scoringBlocks?: readonly ScoringGenerationBlock[] | null
  senderReviewHref?: string | null
}): GenerationGate {
  const { lead } = input
  const byKind = new Map<GenerationBlockKind, ResolvedGenerationBlock>()

  for (const raw of input.scoringBlocks ?? []) {
    const kind = normalizeKind(raw.kind)
    if (!kind) continue
    byKind.set(kind, {
      kind,
      title: BLOCK_TITLE[kind],
      reason: clip(raw.reason) || fallbackReason(kind, lead),
      tone: kind === 'permission_sending' ? 'danger' : 'warning',
      action: defaultAction(kind, lead, input.senderReviewHref),
    })
  }

  for (const block of locallyDerivedBlocks(lead, input.senderReviewHref)) {
    if (!byKind.has(block.kind)) byKind.set(block.kind, block)
  }

  const blocks = BLOCK_ORDER.map((kind) => byKind.get(kind)).filter((b): b is ResolvedGenerationBlock => Boolean(b))
  return { blocks, hardBlocked: blocks.some((b) => b.kind === 'permission_sending') }
}

function defaultAction(kind: GenerationBlockKind, lead: LeadDetail, senderReviewHref?: string | null): BlockAction | null {
  switch (kind) {
    case 'stale_score':
      return { kind: 'rescore', label: 'Rescore' }
    case 'research_missing':
      return { kind: 'research', label: 'Refresh signals' }
    case 'identity_unresolved':
      return {
        kind: 'review_identity',
        label: 'Review thread identity',
        href: senderReviewHref?.trim() || `/leads/${lead.id}?tab=conversation`,
      }
    case 'permission_sending':
      return null
  }
}

function fallbackReason(kind: GenerationBlockKind, lead: LeadDetail): string {
  switch (kind) {
    case 'stale_score':
      return staleReason(lead) ?? 'Stored score was computed by an older intelligence version.'
    case 'research_missing':
      return 'No stored signal evidence to build a message from.'
    case 'identity_unresolved':
      return 'An inbound message has no verified sender.'
    case 'permission_sending':
      return contactPermission(lead).reason ?? 'Outreach is blocked for this lead.'
  }
}

function locallyDerivedBlocks(lead: LeadDetail, senderReviewHref?: string | null): ResolvedGenerationBlock[] {
  const blocks: ResolvedGenerationBlock[] = []
  const permission = contactPermission(lead)
  if (!permission.allowed) {
    blocks.push({
      kind: 'permission_sending',
      title: BLOCK_TITLE.permission_sending,
      reason: permission.reason ?? 'Outreach is blocked for this lead.',
      tone: 'danger',
      action: null,
    })
  }

  // An inbound-first opening lives on the lead, not a message row, and has no
  // sender record either — it counts toward the same unresolved-identity block.
  const inboundFirstUnverified = lead.direction === 'inbound' && Boolean(lead.inboundMessage?.trim())
  const unverified = unverifiedInboundMessages(lead.messages ?? []).length + (inboundFirstUnverified ? 1 : 0)
  if (unverified > 0) {
    blocks.push({
      kind: 'identity_unresolved',
      title: BLOCK_TITLE.identity_unresolved,
      reason: `${unverified} inbound ${unverified === 1 ? 'message has' : 'messages have'} no verified sender. Confirm the identity before treating this as conversation history.`,
      tone: 'warning',
      action: defaultAction('identity_unresolved', lead, senderReviewHref),
    })
  }

  const stale = staleReason(lead)
  if (stale) {
    blocks.push({
      kind: 'stale_score',
      title: BLOCK_TITLE.stale_score,
      reason: stale,
      tone: 'warning',
      action: defaultAction('stale_score', lead, senderReviewHref),
    })
  }

  if (researchMissing(lead)) {
    blocks.push({
      kind: 'research_missing',
      title: BLOCK_TITLE.research_missing,
      reason: lead.verdict === 'research_more'
        ? 'Relay is watching this lead until a buyer need appears. Refresh the signals when there is new evidence.'
        : 'No stored signal evidence, tags or source text to build a message from.',
      tone: 'warning',
      action: defaultAction('research_missing', lead, senderReviewHref),
    })
  }

  return blocks
}

function staleReason(lead: LeadDetail): string | null {
  const version = lead.scoreVersion ?? null
  if (version != null && version !== SCORING_VERSION) {
    return `Stored score ${version} was computed by an older intelligence version (current ${SCORING_VERSION}).`
  }
  if (lead.canonicalScore == null && version == null) {
    return 'This lead has no canonical score yet.'
  }
  return null
}

function researchMissing(lead: LeadDetail): boolean {
  if (lead.verdict === 'research_more') return true
  const hasMaterial = Boolean(
    lead.signalEvidence?.trim()
    || lead.rawInput?.trim()
    || lead.inboundMessage?.trim()
    || (lead.tags ?? []).length > 0,
  )
  return !hasMaterial && lead.canonicalIntelligence == null
}

// ─── Contact permission ──────────────────────────────────────────────────────

export interface ContactPermission {
  allowed: boolean
  /** Exact reason shown verbatim; null when contact is allowed. */
  reason: string | null
}

/**
 * Whether this lead may be contacted at all. Suppression, an explicit opt-out
 * and a do-not-contact status are authorities with no surface bypass.
 */
export function contactPermission(lead: LeadDetail): ContactPermission {
  if ((lead as { suppressed?: boolean | null }).suppressed === true) {
    return { allowed: false, reason: 'This lead has an active suppression record. Outreach and sending are blocked.' }
  }
  if (lead.status === 'dead') {
    return { allowed: false, reason: 'This lead is marked do-not-contact. Outreach and sending are blocked.' }
  }
  if (lead.status === 'no') {
    return { allowed: false, reason: 'This lead is closed as not interested. Outreach and sending are blocked.' }
  }

  const clientTexts = clientMessageTexts(lead)
  const intent = resolveConversationIntent(clientTexts)
  if (intent.class === 'NEGATIVE' && isExplicitOptOut(intent.decidingText)) {
    return {
      allowed: false,
      reason: `They asked not to be contacted ("${clip(intent.decidingText)}"). All outreach is blocked.`,
    }
  }
  return { allowed: true, reason: null }
}

// ─── Trusted AI context ──────────────────────────────────────────────────────

export interface ExcludedMessage {
  message: Message
  reason: string
}

export interface TrustedContext {
  /** Messages that may be handed to generation. */
  trusted: Message[]
  /** Inbound rows excluded from generation context, oldest first. */
  excluded: ExcludedMessage[]
  /** The lead-level opening message (inbound-first leads) is unverified. */
  inboundFirstExcluded: boolean
}

/**
 * An inbound turn is trusted only with a VERIFIED thread record. Unverified
 * and dismissed rows are not conversation history and must never steer a
 * draft. Outbound rows are ours and always trusted.
 */
export function partitionTrustedMessages(
  messages: readonly Message[],
  opts: { inboundFirst?: string | null } = {},
): TrustedContext {
  const trusted: Message[] = []
  const excluded: ExcludedMessage[] = []
  for (const m of messages) {
    if (m.direction !== 'inbound') {
      trusted.push(m)
      continue
    }
    if (m.threadStatus === 'VERIFIED') {
      trusted.push(m)
      continue
    }
    excluded.push({
      message: m,
      reason: m.threadStatus === 'DISMISSED'
        ? 'Thread dismissed — not part of the active conversation.'
        : 'No verified sender for this reply.',
    })
  }
  const inboundFirstExcluded = Boolean(opts.inboundFirst?.trim())
  return { trusted, excluded, inboundFirstExcluded }
}

/** Visible note for the composer: what was kept out of the AI context and why. */
export function excludedContextNote(count: number): string {
  if (count <= 0) return ''
  return `${count} inbound ${count === 1 ? 'message' : 'messages'} excluded from AI context: no verified sender.`
}

// ─── Reply draftability ──────────────────────────────────────────────────────

export interface ReplyDraftDecision {
  draftable: boolean
  /** The latest inbound cannot be trusted as conversation history. */
  untrusted: boolean
  reason: string | null
}

/**
 * Whether an outreach reply may be drafted from the latest inbound turn.
 * Declines, opt-outs, referrals and unverified senders are not conversations
 * to pitch into; questions, objections and genuine collaboration are.
 */
export function replyDraftDecision(lead: LeadDetail): ReplyDraftDecision {
  const rows = (lead.messages ?? [])
    .filter((m) => m.direction === 'inbound' && m.sentText?.trim())
    .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))
  const inboundFirst = lead.direction === 'inbound' && lead.inboundMessage?.trim()
    ? { text: lead.inboundMessage.trim(), at: lead.createdAt ?? '' }
    : null
  const texts = [
    ...(inboundFirst ? [inboundFirst.text] : []),
    ...rows.map((m) => m.sentText?.trim() ?? ''),
  ].filter(Boolean)

  if (texts.length === 0) {
    return { draftable: false, untrusted: false, reason: 'No inbound message to reply to.' }
  }

  const latestRow = rows.at(-1) ?? null
  if (!latestRow && inboundFirst) {
    return {
      draftable: false,
      untrusted: true,
      reason: 'The opening message has no verified sender. Confirm the identity before drafting from it.',
    }
  }
  if (latestRow && latestRow.threadStatus !== 'VERIFIED') {
    return {
      draftable: false,
      untrusted: true,
      reason: 'The latest inbound message has no verified sender. Confirm the identity before drafting from it.',
    }
  }

  const intent = resolveConversationIntent(texts)
  if (intent.declined) {
    return {
      draftable: false,
      untrusted: false,
      reason: `They declined (${intent.reason}). No outreach reply is offered.`,
    }
  }

  const latest = texts.at(-1) ?? ''
  if (classifyClientMessage(latest).intent === 'referral') {
    return {
      draftable: false,
      untrusted: false,
      reason: 'This was a referral, not a conversation. No outreach reply is offered; log it manually.',
    }
  }

  return { draftable: true, untrusted: false, reason: null }
}

function clientMessageTexts(lead: LeadDetail): string[] {
  const inboundFirst = lead.direction === 'inbound' && lead.inboundMessage?.trim()
    ? lead.inboundMessage.trim()
    : ''
  return [
    ...(inboundFirst ? [inboundFirst] : []),
    ...(lead.messages ?? [])
      .filter((m) => m.direction === 'inbound' && m.sentText?.trim())
      .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))
      .map((m) => m.sentText?.trim() ?? ''),
  ].filter(Boolean)
}

export function unverifiedInboundMessages(messages: readonly Message[]): Message[] {
  return messages.filter((m) => m.direction === 'inbound' && m.threadStatus !== 'VERIFIED')
}
