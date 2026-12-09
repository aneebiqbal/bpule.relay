/**
 * Communication brief — the canonical, deterministic summary assembled before
 * generation.
 *
 * The writer used to receive large, scattered lead/signal blocks. This compiles
 * the same stored data into ONE compact, ordered block: who is being written to,
 * who is writing, where the conversation stands, whether contact is allowed, the
 * objective, the approved proof, the best move and the claims that must never be
 * invented. Pure and total: no AI calls, no raw profile text, same input → same
 * brief.
 */
import type { DraftInput } from '@/lib/ai/draft'
import { resolveRecipientIdentity } from '@/lib/identity/contract'
import { resolveConversationIntent, type IntentClass } from '@/lib/conversation/intent'
import {
  COMMERCIAL_OBJECTIVE_LABEL,
  isExplicitOptOut,
  isSilentObjective,
  recommendCommunicationMode,
  recommendedActionForObjective,
  type CommercialObjective,
  type CommunicationModeRecommendation,
  type CommunicationPermission,
} from '@/lib/sales/relationship-intelligence'
import {
  deriveObjectiveFromStrategy,
  selectEvidenceForObjective,
} from '@/lib/relay/routing-context'
import { partitionTrustedMessages } from '@/components/leads/draft-gating'

/** The resolved communication brief, in the order the writer reads it. */
export interface CommunicationBrief {
  recipient: { name: string | null; role: string | null; company: string | null }
  sender: { profile: string | null; operator: string | null }
  intent: {
    class: IntentClass
    reason: string
    deferralHorizon: string | null
    recommendSilence: boolean
  }
  history: string[]
  interest: string | null
  permission: CommunicationPermission
  permissionReason: string | null
  sharedInterests: string[]
  objective: CommercialObjective
  objectiveLabel: string
  mode: CommunicationModeRecommendation['mode']
  modeRationale: string
  expertise: string[]
  evidence: string[]
  move: string
  messageNeeded: boolean
  messageReason: string | null
  neverClaim: string[]
}

const HISTORY_TURNS = 4
const HISTORY_CHARS = 140
const EVIDENCE_LIMIT = 2
const EXPERTISE_LIMIT = 2
const SHARED_LIMIT = 3
const NEVER_CLAIM_LIMIT = 4

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

function clientMessages(input: DraftInput): string[] {
  return (input.history ?? [])
    .filter((m) => m.direction === 'inbound' && (m.sentText ?? '').trim())
    .map((m) => (m.sentText ?? '').trim())
}

/**
 * Communication permission, from the same stored facts the generation gate reads
 * (lead status, remote eligibility, the client's own intent). Shared so the
 * brief and the gate can never disagree.
 */
export function resolveCommunicationPermission(
  input: DraftInput,
  clientMsgs: string[],
): { permission: CommunicationPermission; reason: string | null } {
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
  const intent = resolveConversationIntent(clientMsgs)
  if (intent.class === 'NEGATIVE' && isExplicitOptOut(intent.decidingText)) {
    return {
      permission: 'opted_out',
      reason: `They asked not to be contacted ("${intent.decidingText}"). All outreach is blocked.`,
    }
  }
  if (intent.class === 'NEGATIVE') {
    return {
      permission: 'requires_review',
      reason: `They declined ("${intent.decidingText ?? 'not interested'}"). Review before any further outreach.`,
    }
  }
  if (intent.class === 'CLOSED') {
    return { permission: 'requires_review', reason: 'This conversation is closed. Review before drafting anything further.' }
  }
  return { permission: 'permitted', reason: null }
}

/** Terms the objective evidence should speak to — mirrors the writer's selector. */
function threadTerms(input: DraftInput): string[] {
  const terms: string[] = []
  const latestInbound = (input.history ?? [])
    .filter((m) => m.direction === 'inbound' && (m.sentText ?? '').trim())
    .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))[0]?.sentText
  if (latestInbound) terms.push(clip(latestInbound, 400))
  if (input.conversationContext) terms.push(clip(input.conversationContext, 400))
  if (input.extracted?.signalEvidence) terms.push(clip(input.extracted.signalEvidence, 200))
  if (input.strategy?.allowedNow?.length) terms.push(...input.strategy.allowedNow.slice(0, 2))
  return terms
}

function trustedHistory(input: DraftInput): string[] {
  return partitionTrustedMessages(input.history ?? [])
    .trusted.filter((m) => (m.sentText ?? '').trim())
    .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))
    .slice(-HISTORY_TURNS)
    .map((m) => `- ${m.direction === 'inbound' ? 'Client' : 'Me'}: ${clip(m.sentText ?? '', HISTORY_CHARS)}`)
}

function establishedInterest(input: DraftInput, intent: ReturnType<typeof resolveConversationIntent>): string | null {
  if (intent.class === 'POSITIVE' || intent.class === 'QUESTION') {
    return `Engaged — ${clip(intent.reason, 120)}`
  }
  const need = input.strategy?.probableNeed?.trim()
  if (need) return clip(need, 140)
  const signal = (input.extracted?.signalEvidence ?? input.lead?.signalEvidence ?? '').trim()
  if (signal) return clip(signal, 140)
  const level = input.strategy?.assessment?.intent
  if (level && level !== 'UNKNOWN') return `Assessed ${level.toLowerCase()} buyer intent`
  return null
}

/** Generic words that cannot make two lists "share an interest". */
const SHARED_STOP = new Set([
  'hiring', 'build', 'built', 'building', 'work', 'working', 'project', 'projects',
  'team', 'teams', 'company', 'companies', 'product', 'products', 'platform',
  'platforms', 'system', 'systems', 'service', 'services', 'solution', 'solutions',
  'business', 'client', 'clients', 'customer', 'customers', 'user', 'users', 'data',
  'software', 'development', 'engineer', 'engineering', 'manager', 'management',
  'senior', 'junior', 'lead', 'leading', 'experience', 'years', 'time', 'remote',
  'contract', 'full', 'stack', 'part', 'people', 'person', 'organization',
  'department', 'office', 'staff', 'member', 'members', 'across', 'within',
  'between', 'around', 'market', 'markets', 'industry', 'industries', 'online',
  'digital', 'mobile', 'cloud', 'technical', 'technology', 'technologies',
  'internal', 'external', 'enterprise', 'consumer', 'website', 'store', 'shop',
  'marketplace', 'dashboard', 'tool', 'tools', 'similar', 'multiple', 'several',
  'various',
])

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9+#\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length >= 4),
  )
}

function sharedInterests(input: DraftInput): string[] {
  const canonical = input.generationContext?.profile ?? null
  const senderText = [
    ...(canonical
      ? [...canonical.skills, ...canonical.technologies, ...canonical.industries, ...canonical.serviceCapabilities]
      : []),
    ...(input.profile
      ? [
          ...(input.profile.primarySkills ?? []),
          ...(input.profile.secondarySkills ?? []),
          ...(input.profile.technologies ?? []),
          ...(input.profile.industries ?? []),
          ...(input.profile.serviceCapabilities ?? []),
        ]
      : []),
  ].join(' ')
  const recipientText = [
    ...(input.lead?.tags ?? []),
    ...(input.extracted?.tags ?? []),
    input.extracted?.signalEvidence ?? '',
  ].join(' ')
  const senderTokens = tokens(senderText)
  const shared = [...tokens(recipientText)].filter((t) => senderTokens.has(t) && !SHARED_STOP.has(t))
  return [...new Set(shared)].slice(0, SHARED_LIMIT)
}

function senderExpertise(input: DraftInput): string[] {
  const cards = (input.matchedProofCards ?? [])
    .slice(0, EXPERTISE_LIMIT)
    .map((card) => card.safeClaim?.trim() || card.proofCard?.capability?.trim() || '')
    .filter(Boolean)
  if (cards.length > 0) return cards.map((claim) => clip(claim, 140))
  if (input.matchedProof?.projectSummary?.trim()) {
    return [clip(input.matchedProof.projectSummary, 140)]
  }
  return (input.generationContext?.rankedProof ?? [])
    .slice(0, EXPERTISE_LIMIT)
    .map((proof) => clip(proof.title, 140))
    .filter(Boolean)
}

function objectiveEvidence(input: DraftInput, objective: CommercialObjective): string[] {
  return selectEvidenceForObjective(
    input.lead?.canonicalIntelligence ?? null,
    objective,
    { terms: threadTerms(input) },
    EVIDENCE_LIMIT,
  ).map((item) => clip(item.text, 160))
}

function neverClaim(input: DraftInput): string[] {
  const canonical = input.lead?.canonicalIntelligence as Record<string, unknown> | null | undefined
  const outreach = canonical?.outreachContext as { thingsNotToClaim?: unknown } | null | undefined
  const fromCanonical = Array.isArray(outreach?.thingsNotToClaim)
    ? outreach.thingsNotToClaim.map((value) => String(value)).filter(Boolean)
    : []
  const forbidden = (input.generationContext?.evidence?.proofCards ?? [])
    .flatMap((card) => card.forbiddenClaims ?? [])
    .filter(Boolean)
  return [...new Set([...(input.strategy?.neverClaim ?? []), ...fromCanonical, ...forbidden]
    .map((claim) => claim.trim())
    .filter(Boolean))]
    .slice(0, NEVER_CLAIM_LIMIT)
    .map((claim) => clip(claim, 80))
}

function messageDecision(
  input: DraftInput,
  intent: ReturnType<typeof resolveConversationIntent>,
  objective: CommercialObjective,
  mode: CommunicationModeRecommendation,
): { needed: boolean; reason: string | null } {
  const contact = input.strategy?.contact
  if (contact?.messageRecommended === false) {
    return { needed: false, reason: contact.noMessageReason?.trim() || 'Strategy recommends no message.' }
  }
  if (intent.recommendSilence) return { needed: false, reason: intent.reason }
  if (isSilentObjective(objective)) {
    return { needed: false, reason: `${COMMERCIAL_OBJECTIVE_LABEL[objective]} — no pitch.` }
  }
  if (!mode.outreachAllowed) return { needed: false, reason: mode.rationale }
  return { needed: true, reason: null }
}

/** Compile the structured brief. Exported for tests and callers that need the parts. */
export function compileCommunicationBrief(input: DraftInput): CommunicationBrief {
  const recipient = resolveRecipientIdentity({
    extractedName: input.extracted?.name,
    contactName: input.lead?.contactName,
    extractedTitle: input.extracted?.title,
    contactTitle: input.lead?.contactTitle,
    extractedCompany: input.extracted?.company,
    company: input.lead?.company,
  })
  const canonicalSender = input.generationContext?.profile ?? null
  const senderProfile =
    canonicalSender?.displayName
    ?? input.profile?.displayName
    ?? input.profile?.fullName
    ?? input.profile?.label
    ?? null
  const operator = input.lead?.ownerRepId ?? input.profile?.repId ?? null

  const messages = clientMessages(input)
  const intent = resolveConversationIntent(messages)
  const permission = resolveCommunicationPermission(input, messages)
  const objective = deriveObjectiveFromStrategy(input.strategy ?? null)
  const mode = recommendCommunicationMode({
    objective,
    intent,
    communicationPermission: permission.permission,
  })
  const decision = messageDecision(input, intent, objective, mode)

  return {
    recipient: { name: recipient.fullName, role: recipient.role, company: recipient.company },
    sender: { profile: senderProfile, operator },
    intent: {
      class: intent.class,
      reason: intent.reason,
      deferralHorizon: intent.deferralHorizon,
      recommendSilence: intent.recommendSilence,
    },
    history: trustedHistory(input),
    interest: establishedInterest(input, intent),
    permission: permission.permission,
    permissionReason: permission.reason,
    sharedInterests: sharedInterests(input),
    objective,
    objectiveLabel: COMMERCIAL_OBJECTIVE_LABEL[objective],
    mode: mode.mode,
    modeRationale: mode.rationale,
    expertise: senderExpertise(input),
    evidence: objectiveEvidence(input, objective),
    move: recommendedActionForObjective(objective),
    messageNeeded: decision.needed,
    messageReason: decision.reason,
    neverClaim: neverClaim(input),
  }
}

/** The compact, ordered block injected into the writer prompt. */
export function buildCommunicationBrief(input: DraftInput): string {
  return formatCommunicationBrief(compileCommunicationBrief(input))
}

export function formatCommunicationBrief(brief: CommunicationBrief): string {
  const lines: string[] = ['## COMMUNICATION BRIEF']
  const recipient = [brief.recipient.name ?? 'Unknown recipient', brief.recipient.role ? `(${brief.recipient.role})` : '']
    .filter(Boolean)
    .join(' ')
  lines.push(`Recipient: ${recipient}`)
  if (brief.recipient.company) lines.push(`Company: ${brief.recipient.company}`)
  const sender = [brief.sender.profile, brief.sender.operator ? `operator ${brief.sender.operator}` : '']
    .filter(Boolean)
    .join(' — ')
  lines.push(`Sender: ${sender || 'unknown'}`)
  const intent = [`${brief.intent.class}`, clip(brief.intent.reason, 120)]
  if (brief.intent.deferralHorizon) intent.push(`defer: ${brief.intent.deferralHorizon}`)
  lines.push(`Intent: ${intent.join(' — ')}`)
  if (brief.history.length > 0) {
    lines.push(`Trusted history (last ${brief.history.length}, oldest first):`)
    lines.push(...brief.history)
  }
  if (brief.interest) lines.push(`Interest: ${brief.interest}`)
  lines.push(`Permission: ${brief.permission}${brief.permissionReason ? ` — ${clip(brief.permissionReason, 100)}` : ''}`)
  if (brief.sharedInterests.length > 0) lines.push(`Shared: ${brief.sharedInterests.join(', ')}`)
  lines.push(`Objective: ${brief.objectiveLabel} (${brief.mode} mode)`)
  if (brief.expertise.length > 0) lines.push(`Sender expertise: ${brief.expertise.join('; ')}`)
  if (brief.evidence.length > 0) lines.push(`Evidence points: ${brief.evidence.join(' | ')}`)
  lines.push(`Move: ${brief.move}`)
  lines.push(brief.messageNeeded
    ? 'Message: needed'
    : `Message: NONE — ${clip(brief.messageReason ?? 'no outreach', 100)}`)
  if (brief.neverClaim.length > 0) lines.push(`Never claim: ${brief.neverClaim.join('; ')}`)
  return lines.join('\n')
}
