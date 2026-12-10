/**
 * Canonical communication brief.
 *
 * One deterministic block assembled before generation from stored data only.
 * It resolves who is being written to, who is writing, where the conversation
 * stands, what may be claimed, and whether a message is warranted — so the
 * writer prompt stops scattering those facts across unstructured lead/profile
 * lines. Pure and total: no AI call, no raw scraped text, never throws.
 */
import type { DraftInput } from '@/lib/ai/draft'
import { resolveRecipientIdentity } from '@/lib/identity/contract'
import { resolveConversationIntent, type ConversationIntent } from '@/lib/conversation/intent'
import {
  deriveObjectiveFromStrategy,
  findEvidenceContradictions,
  selectEvidenceForObjective,
  type EvidenceContradiction,
  type EvidenceThreadContext,
  type SelectedEvidence,
} from '@/lib/relay/routing-context'
import {
  COMMERCIAL_OBJECTIVE_LABEL,
  isExplicitOptOut,
  recommendCommunicationMode,
  recommendedActionForObjective,
  type CommercialObjective,
  type CommunicationMode,
  type CommunicationPermission,
} from '@/lib/sales/relationship-intelligence'
import { approvedClaimsFromSender } from '@/lib/relay/message-forge'
import { productRevisionKey } from '@/lib/relay/product-marketing'
import type { GenerationPermission } from '@/lib/relay/draft-generation-state'
import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'
import {
  LEARNED_PREFERENCE_CHARS,
  PREFERENCE_MAX_CHARS,
  retrieveCommunicationPreferences,
  type LearningCategory,
} from '@/lib/relay/learning'

/**
 * Type-only contract: the draft route may preload advisory preferences onto
 * the generation input (same pattern as transcript-context.ts). The writer
 * prompt reads the field through `buildCommunicationBrief`; no shared file
 * changes are needed to carry it.
 */
declare module '@/lib/ai/draft' {
  interface DraftInput {
    /** Advisory preferences preloaded by the route; never a gate override. */
    learnedPreferences?: ReadonlyArray<{ category: LearningCategory; preference: string }>
  }
}

export type CommunicationBriefInput = Partial<DraftInput> & {
  /** Already-loaded research findings; the selector never re-analyzes them. */
  researchFindings?: EvidenceThreadContext['researchFindings']
  /**
   * Advisory writing guidance from approved feedback, already retrieved and
   * bounded. Never a permission, suppression, grounding or identity override.
   */
  learnedPreferences?: ReadonlyArray<{ category: LearningCategory; preference: string }>
}

/** Approximate token ceiling for the rendered brief. */
export const BRIEF_TOKEN_BUDGET = 400

const HISTORY_TURNS = 4
const HISTORY_CHARS = 110
const EVIDENCE_LIMIT = 2
const EVIDENCE_CHARS = 130
const EXPERTISE_LIMIT = 3
const SHARED_LIMIT = 3
const NEVER_CLAIM_LIMIT = 3

export interface CommunicationBriefRecipient {
  name: string | null
  role: string | null
  company: string | null
}

export interface CommunicationBrief {
  recipient: CommunicationBriefRecipient
  sender: { profile: string; platform: string | null; operator: string | null }
  intent: ConversationIntent
  history: string[]
  interest: string
  permission: CommunicationPermission
  permissionReason: string | null
  sharedInterests: string[]
  objective: CommercialObjective
  mode: CommunicationMode
  outreachAllowed: boolean
  expertise: string[]
  evidence: SelectedEvidence[]
  /** Evidence backed by a verbatim source; safe to state as fact. */
  facts: SelectedEvidence[]
  /** Evidence without a verbatim source; commercial hypothesis, never fact. */
  hypotheses: SelectedEvidence[]
  /** Approved items that cannot both be true. */
  contradictions: EvidenceContradiction[]
  bestMove: string
  messageNeeded: boolean
  messageReason: string | null
  neverClaim: string[]
  /**
   * The approved product to mention, only when commercial mode + a commercial
   * objective. `revision` is the selection's revision stamp: it changes when
   * the product is revised, so a cached prompt/keyed draft cannot outlive it.
   */
  product: { name: string; description: string; approvedClaims: string[]; revision: string } | null
  /** Bounded advisory preferences; empty when none apply. Never a gate override. */
  learnedPreferences: Array<{ category: LearningCategory; preference: string }>
}

/** Objectives where naming an approved product is a legitimate commercial move. */
const PRODUCT_OBJECTIVES: ReadonlySet<CommercialObjective> = new Set<CommercialObjective>([
  'service_opportunity', 'product_collaboration', 'sales_distribution_partnership',
])

function clip(text: string, max: number): string {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/**
 * Defense-in-depth bound on advisory preferences. Retrieval already bounds
 * count and rendered chars; this keeps a directly-supplied field from flooding
 * the prompt. Advisory only — it never touches permission or grounding.
 */
function normalizeLearnedPreferences(
  prefs: ReadonlyArray<{ category: LearningCategory; preference: string }> | undefined,
): Array<{ category: LearningCategory; preference: string }> {
  const out: Array<{ category: LearningCategory; preference: string }> = []
  let rendered = ''
  for (const item of prefs ?? []) {
    const preference = clip(String(item?.preference ?? ''), PREFERENCE_MAX_CHARS)
    if (!preference) continue
    const piece = `${item.category}: ${preference}`
    const next = out.length === 0 ? piece : `${rendered}; ${piece}`
    if (next.length > LEARNED_PREFERENCE_CHARS) break
    rendered = next
    out.push({ category: item.category, preference })
  }
  return out
}

function tokens(text: string): string[] {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9+#\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 3)
}

/** One evidence point with its provenance: ref, exact excerpt, authority, freshness. */
function formatEvidencePoint(item: SelectedEvidence): string {
  const age = item.ageDays !== null ? ` ${item.ageDays}d` : ''
  return `${item.ref} ${clip(item.excerpt, EVIDENCE_CHARS)} [${item.authority}/${item.freshness}${age}]`
}

/**
 * The one permission authority shared by the brief and the generation gate.
 * Kept byte-for-byte compatible with the draft path's original derivation so
 * the gate's behavior does not change.
 */
export function resolveCommunicationPermission(
  input: CommunicationBriefInput,
  inboundTexts: string[],
): { permission: GenerationPermission; reason: string | null } {
  if (input.lead?.status === 'dead') {
    return { permission: 'blocked', reason: 'This lead is marked do-not-contact. Outreach and sending are blocked.' }
  }
  if (input.lead?.status === 'no') {
    return { permission: 'blocked', reason: 'This lead is closed as not interested. Outreach and sending are blocked.' }
  }
  const remote = input.lead?.remoteEligibility as { eligibility?: string; reason?: string } | null | undefined
  if (remote?.eligibility === 'INELIGIBLE') {
    return { permission: 'blocked', reason: `Remote barrier: ${remote.reason ?? 'not compatible with remote work'}.` }
  }
  const intent = resolveConversationIntent(inboundTexts)
  if (intent.class === 'NEGATIVE' && isExplicitOptOut(intent.decidingText)) {
    return {
      permission: 'opted_out',
      reason: `They asked not to be contacted ("${intent.decidingText}"). All outreach is blocked.`,
    }
  }
  // A decline or a closed thread is not a sendable conversation. It is not an
  // opt-out (the relationship layer keeps it reviewable), but no draft may be
  // presented as ready: the quality gate turns this into a review state.
  if (intent.class === 'NEGATIVE') {
    return {
      permission: 'requires_review',
      reason: `They declined ("${intent.decidingText ?? 'not interested'}"). Review before any further outreach.`,
    }
  }
  if (intent.class === 'CLOSED') {
    return {
      permission: 'requires_review',
      reason: 'This conversation is closed. Review before drafting anything further.',
    }
  }
  return { permission: 'permitted', reason: null }
}

/** Only identity-verified inbound turns are trusted history. */
function trustedInbound(input: CommunicationBriefInput): string[] {
  return (input.history ?? [])
    .filter((m) => m.direction === 'inbound' && (m.sentText ?? '').trim() && m.threadStatus === 'VERIFIED')
    .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))
    .map((m) => (m.sentText ?? '').trim())
}

function allInbound(input: CommunicationBriefInput): string[] {
  return (input.history ?? [])
    .filter((m) => m.direction === 'inbound' && (m.sentText ?? '').trim())
    .map((m) => (m.sentText ?? '').trim())
}

function interestFrom(intent: ConversationIntent, safeTrigger: string | null | undefined): string {
  const base =
    intent.class === 'POSITIVE' || intent.class === 'QUESTION'
      ? `established — ${intent.reason}`
      : intent.class === 'NEGATIVE'
        ? 'none — they declined'
        : intent.class === 'DEFERRED'
          ? `deferred — ${intent.reason}`
          : intent.class === 'CLOSED'
            ? 'none — conversation closed'
            : 'not established from the client conversation'
  const signal = safeTrigger?.trim()
  return signal ? `${base} · signal: ${clip(signal, 90)}` : base
}

function sharedInterestsFrom(
  lead: CommunicationBriefInput['lead'],
  extracted: CommunicationBriefInput['extracted'],
  profile: CommunicationBriefInput['profile'],
  generationContext: CommunicationBriefInput['generationContext'],
): string[] {
  const recipientTerms = new Set<string>()
  for (const tag of [...(lead?.tags ?? []), ...(extracted?.tags ?? [])]) {
    for (const token of tokens(tag)) recipientTerms.add(token)
  }
  for (const token of tokens(`${extracted?.signalEvidence ?? ''} ${lead?.signalEvidence ?? ''}`)) {
    recipientTerms.add(token)
  }
  if (recipientTerms.size === 0) return []

  const senderTerms = new Set<string>()
  const addSender = (values: Array<string | null | undefined>) => {
    for (const value of values) for (const token of tokens(value ?? '')) senderTerms.add(token)
  }
  if (profile) {
    addSender([
      ...(profile.primarySkills ?? []),
      ...(profile.secondarySkills ?? []),
      ...(profile.technologies ?? []),
      ...(profile.industries ?? []),
      ...(profile.serviceCapabilities ?? []),
    ])
  } else if (generationContext) {
    addSender([
      ...generationContext.profile.skills,
      ...generationContext.profile.technologies,
      ...generationContext.profile.industries,
      ...generationContext.profile.serviceCapabilities,
    ])
  }
  return [...recipientTerms].filter((term) => senderTerms.has(term)).slice(0, SHARED_LIMIT)
}

function threadTermsFrom(input: CommunicationBriefInput): string[] {
  const terms: string[] = []
  const latestInbound = (input.history ?? [])
    .filter((m) => m.direction === 'inbound' && (m.sentText ?? '').trim())
    .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))[0]?.sentText
  if (latestInbound) terms.push(clip(latestInbound, 300))
  if (input.conversationContext) terms.push(clip(input.conversationContext, 300))
  if (input.extracted?.signalEvidence) terms.push(clip(input.extracted.signalEvidence, 160))
  if (input.strategy?.allowedNow?.length) terms.push(...input.strategy.allowedNow.slice(0, 2))
  return terms
}

function messageNecessity(
  input: CommunicationBriefInput,
  intent: ConversationIntent,
  permission: CommunicationPermission,
  outreachAllowed: boolean,
): { needed: boolean; reason: string | null } {
  const contact = input.strategy?.contact
  if (contact?.messageRecommended === false) {
    return { needed: false, reason: contact.noMessageReason ?? 'Strategy recommends no message.' }
  }
  if (permission === 'opted_out' || permission === 'blocked') {
    return { needed: false, reason: 'Outreach is blocked for this lead.' }
  }
  if (intent.recommendSilence) {
    return { needed: false, reason: intent.reason }
  }
  if (!outreachAllowed) {
    return { needed: false, reason: 'Communication mode forbids outreach here.' }
  }
  return { needed: true, reason: null }
}

/** Resolve the canonical brief. Deterministic and total on partial input. */
export function compileCommunicationBrief(input: CommunicationBriefInput): CommunicationBrief {
  const lead = input.lead
  const extracted = input.extracted
  const profile = input.profile ?? null
  const generationContext = input.generationContext ?? null
  const strategy = input.strategy ?? null

  const recipientIdentity = resolveRecipientIdentity({
    extractedName: extracted?.name,
    contactName: lead?.contactName,
    company: lead?.company ?? extracted?.company,
    contactTitle: extracted?.title ?? lead?.contactTitle,
  })
  const recipient: CommunicationBriefRecipient = {
    name: recipientIdentity.fullName,
    role: recipientIdentity.role,
    company: recipientIdentity.company,
  }

  const sender = {
    profile:
      profile?.displayName ?? profile?.fullName ?? profile?.label
      ?? generationContext?.profile.displayName ?? 'Unspecified sender',
    platform: profile?.platform ?? generationContext?.profile.platform ?? null,
    operator: lead?.ownerRepId ?? profile?.repId ?? null,
  }

  const trusted = trustedInbound(input)
  const intent = resolveConversationIntent(trusted.length > 0 ? trusted : allInbound(input))

  const history = (input.history ?? [])
    .filter((m) => {
      if (!(m.sentText ?? '').trim() || !m.sentAt) return false
      if (m.direction === 'inbound') return m.threadStatus === 'VERIFIED'
      return true
    })
    .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))
    .slice(-HISTORY_TURNS)
    .map((m) => `- ${m.direction === 'inbound' ? 'Client' : 'Me'}: ${clip(m.sentText ?? '', HISTORY_CHARS)}`)

  const permissionState = resolveCommunicationPermission(input, allInbound(input))
  const objective = intent.recommendedObjective ?? deriveObjectiveFromStrategy(strategy)
  const modeRecommendation = recommendCommunicationMode({
    objective,
    intent,
    communicationPermission: permissionState.permission,
  })
  // The rep's explicit mode wins over the derived one; Automatic keeps the
  // derived recommendation. Suppression/outreachAllowed still applies below.
  const requestedMode: CommunicationMode | null =
    input.communicationMode === 'personal' || input.communicationMode === 'commercial'
      ? input.communicationMode
      : null
  const mode = requestedMode ?? modeRecommendation.mode

  // The matched proof card's safeClaim is the approved expertise; the raw
  // proof item is only a fallback when no card was ranked.
  const expertise = (
    (input.matchedProofCards ?? []).length > 0
      ? (input.matchedProofCards ?? []).map((card) => card.safeClaim)
      : approvedClaimsFromSender({ proof: input.matchedProof ?? null, profile })
  )
    .filter((claim) => claim.trim())
    .slice(0, EXPERTISE_LIMIT)
    .map((claim) => clip(claim, 120))

  const evidence = selectEvidenceForObjective(
    lead?.canonicalIntelligence,
    objective,
    { terms: threadTermsFrom(input), researchFindings: input.researchFindings },
    EVIDENCE_LIMIT,
  )
  // Facts are source-backed; everything else is a commercial hypothesis the
  // writer may explore but never state as fact.
  const facts = evidence.filter((item) => item.verification === 'verified')
  const hypotheses = evidence.filter((item) => item.verification !== 'verified')
  const contradictions = findEvidenceContradictions(evidence)

  // thingsNotToClaim from the canonical blob and the proof cards' prohibited
  // claims are approved too — the brief must surface every stored prohibition.
  const canonical = lead?.canonicalIntelligence as Record<string, unknown> | null | undefined
  const outreach = canonical?.outreachContext as { thingsNotToClaim?: unknown } | null | undefined
  const fromCanonical = Array.isArray(outreach?.thingsNotToClaim)
    ? outreach.thingsNotToClaim.map((value) => String(value))
    : []
  const forbidden = (generationContext?.evidence?.proofCards ?? [])
    .flatMap((card) => card.forbiddenClaims ?? [])
    .filter(Boolean)
  const neverClaim = [...new Set([...(strategy?.neverClaim ?? []), ...fromCanonical, ...forbidden])]
    .map((claim) => claim.trim())
    .filter(Boolean)
    .slice(0, NEVER_CLAIM_LIMIT)
    .map((claim) => clip(claim, 80))

  // A product is mentioned only in commercial mode with a commercial objective.
  // Personal/auto mode, a silent objective, or a suppression never names it.
  const selected = input.selectedProduct ?? null
  const productRelevant = Boolean(
    selected
    && mode === 'commercial'
    && PRODUCT_OBJECTIVES.has(objective)
    && messageNecessity(input, intent, permissionState.permission, modeRecommendation.outreachAllowed).needed,
  )
  const product = productRelevant && selected
    ? {
        name: selected.name,
        description: clip(selected.description, 160),
        approvedClaims: selected.approvedClaims.slice(0, 3).map((c) => clip(c, 100)),
        revision: productRevisionKey({ id: selected.id }),
      }
    : null
  if (product && selected) {
    for (const claim of selected.prohibitedClaims) {
      const trimmed = claim.trim()
      if (trimmed) neverClaim.push(clip(trimmed, 80))
    }
  }

  const message = messageNecessity(input, intent, permissionState.permission, modeRecommendation.outreachAllowed)

  return {
    recipient,
    sender,
    intent,
    history,
    interest: interestFrom(intent, strategy?.safeTrigger ?? extracted?.signalEvidence ?? lead?.signalEvidence),
    permission: permissionState.permission,
    permissionReason: permissionState.reason,
    sharedInterests: sharedInterestsFrom(lead, extracted, profile, generationContext),
    objective,
    // Report the mode actually used for the product gate, not the derived
    // recommendation: an explicit commercial request must not be labelled
    // "(personal mode)" while a product is attached.
    mode,
    outreachAllowed: modeRecommendation.outreachAllowed,
    expertise,
    evidence,
    facts,
    hypotheses,
    contradictions,
    bestMove: recommendedActionForObjective(objective),
    messageNeeded: message.needed,
    messageReason: message.reason,
    neverClaim,
    product,
    learnedPreferences: normalizeLearnedPreferences(input.learnedPreferences),
  }
}

/** Render the canonical brief as the compact block injected into the writer prompt. */
export function buildCommunicationBrief(input: CommunicationBriefInput): string {
  const brief = compileCommunicationBrief(input)
  const lines = [
    '## COMMUNICATION BRIEF',
    `Recipient: ${brief.recipient.name ?? 'Unknown recipient'}${brief.recipient.role ? ` — ${brief.recipient.role}` : ''}`,
    brief.recipient.company ? `Company: ${brief.recipient.company}` : '',
    `Sender: ${brief.sender.profile}${brief.sender.platform ? ` (${brief.sender.platform})` : ''}${brief.sender.operator ? ` · operator ${brief.sender.operator}` : ''}`,
    `Intent: ${brief.intent.class}${brief.intent.reason ? ` — ${brief.intent.reason}` : ''}`,
    brief.history.length > 0 ? 'Trusted history:' : '',
    ...brief.history,
    `Interest: ${brief.interest}`,
    `Permission: ${brief.permission}${brief.permissionReason ? ` — ${brief.permissionReason}` : ''}`,
    brief.sharedInterests.length > 0 ? `Shared: ${brief.sharedInterests.join(', ')}` : '',
    `Objective: ${COMMERCIAL_OBJECTIVE_LABEL[brief.objective]} (${brief.mode} mode)`,
    brief.expertise.length > 0 ? `Sender facts (your profile, NOT an approved overlap): ${brief.expertise.join('; ')}` : '',
    brief.sharedInterests.length === 0
      ? 'Overlap: none approved — name their specific artifact; do NOT claim experience you cannot support.'
      : '',
    brief.evidence.length > 0
      ? `Evidence points: ${brief.evidence.map((item) => clip(item.text, EVIDENCE_CHARS)).join(' · ')}`
      : '',
    brief.facts.length > 0
      ? `Source-backed facts: ${brief.facts.map(formatEvidencePoint).join(' · ')}`
      : '',
    brief.hypotheses.length > 0
      ? `Commercial hypotheses (no source): ${brief.hypotheses.map(formatEvidencePoint).join(' · ')}`
      : '',
    brief.contradictions.length > 0
      ? `Contradictions: ${brief.contradictions.map((c) => `${c.a} vs ${c.b} on "${c.subject}"`).join('; ')}`
      : '',
    `Move: ${brief.bestMove}`,
    brief.learnedPreferences.length > 0
      ? `Learned preferences: ${brief.learnedPreferences.map((p) => `${p.category}: ${p.preference}`).join('; ')}`
      : '',
    brief.product
      ? `Product: ${brief.product.name} — ${brief.product.description}${brief.product.approvedClaims.length ? ` · Approved claims: ${brief.product.approvedClaims.join('; ')}` : ''} · revision ${brief.product.revision} · mention only if it genuinely fits their need`
      : '',
    `Message: ${brief.messageNeeded ? 'needed' : `NONE${brief.messageReason ? ` — ${brief.messageReason}` : ''}`}`,
    `Never claim: ${[...brief.neverClaim, 'a rate, a call, a calendar slot, a client name, an unapproved number'].join('; ')}`,
  ]
  return lines.filter(Boolean).join('\n')
}

/** Rough token estimate (4 chars/token) so the ceiling is testable without a tokenizer. */
export function estimateBriefTokens(brief: string): number {
  return Math.ceil(brief.length / 4)
}

/** Draft kinds are LinkedIn-first; Upwork is its own channel. */
function draftChannel(type: CommunicationBriefInput['type']): string | null {
  if (type === 'upwork') return 'upwork'
  return type ? 'linkedin' : null
}

/**
 * Retrieve the org's advisory preferences for this brief's profile/channel/
 * objective and render the brief with them. Scoped by the most specific match;
 * REVOKED rows never come back. Preferences are advisory writing guidance
 * only: the permission, suppression, grounding and identity gates are still
 * compiled from their own authorities and still run.
 */
export async function buildCommunicationBriefWithLearning(
  input: CommunicationBriefInput,
  client: DbClient,
  auth: AuthContext,
): Promise<string> {
  const brief = compileCommunicationBrief(input)
  const preferences = await retrieveCommunicationPreferences(client, auth, {
    profileId: input.profile?.id ?? input.generationContext?.profile.id ?? null,
    channel: draftChannel(input.type),
    objective: brief.objective,
  })
  return buildCommunicationBrief({ ...input, learnedPreferences: preferences })
}
