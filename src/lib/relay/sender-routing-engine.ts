/**
 * Unified Sender Routing Engine — ONE canonical rankSendersForLead().
 *
 * Consolidates the scattered sender-matching logic from:
 * - relay/sender-suggestion.ts (keyword match)
 * - relay/opportunity-routing.ts (wrapper)
 * - profile-match.ts (capability overlap)
 *
 * Deterministic from structured sender profiles + proof. No AI calls.
 * Same input → same output (stable across rerenders).
 *
 * Routing version invalidates cached rankings when the algorithm changes.
 */

import type { RevenueIdentityChannel } from '@/lib/domain/types'
import { buildRequirementFromCapabilities } from '@/lib/professional-suitability/requirements'
import { evaluateProfessionalSuitability } from '@/lib/professional-suitability/suitability'

export interface SenderProfile {
  id: string
  name: string | null
  role: string | null
  /** Legacy single-platform metadata. Never use for eligibility. */
  platform: string | null
  /** Active channel identities. The eligibility authority. */
  channels: RevenueIdentityChannel[]
  skills: string[]
  industries: string[]
  /** Approved dossier positioning for the channel, when one is installed. */
  positioning?: Record<string, unknown> | null
  proof: SenderProof[]
  holders: Array<{ repId: string; name: string }>
  accessibleToRep: boolean
  /** False when the person has no skills and no proof — the score is not trustworthy. */
  knowledgeReady: boolean
  historicalOutcomes?: {
    leadsContacted: number
    replies: number
    meetings: number
  }
}

export interface SenderProof {
  text: string
  tags: string[]
  strong: boolean
  verified: boolean
  clientName?: string
  technologies?: string[]
}

export interface RoutingLeadContext {
  capabilities: string[]       // from V3 episodes requestedCapabilities
  industries: string[]
  buyerRequestProbability: number
  fitLevel: string
  rawTerms: string[]           // extracted lead terms (title, company, signals)
  /** Channel the opportunity is being worked on; resolved from its revenue identity. */
  channel?: RevenueIdentityChannel | null
  /** Optional role/title text used to resolve ambiguous requirement terms. */
  roleHint?: string | null
  /** Optional full source text for the same purpose. */
  sourceText?: string | null
  yearsExperience?: number | null
  experienceLevel?: 'entry' | 'intermediate' | 'expert' | string | null
}

export interface SenderRanking {
  senderId: string
  name: string | null
  role: string | null
  /** Legacy metadata only. */
  platform: string | null
  channels: RevenueIdentityChannel[]
  /** Relative ranking score for this candidate set (0–100). */
  profileMatch: number
  /** Absolute suitability for this role (0–100), independent of candidate count. */
  suitability: number
  /** False when a mandatory requirement is not evidenced. */
  eligible: boolean
  confidence: number           // 0-1
  reasons: string[]
  risks: string[]
  accessibleToRep: boolean
  holders: string[]
  /** Rep ids who hold this sender — lets the UI address a help request. */
  holderRepIds: string[]
  primaryProof: string | null
  /** False when the person has no knowledge on any channel row. */
  knowledgeReady: boolean
}

export interface RoutingResult {
  rankings: SenderRanking[]
  routingVersion: string
  bestSenderId: string | null
  currentSenderId: string | null
  currentSenderRank: number | null   // 1-based index in rankings
  currentSenderMatch: number | null
  bestSenderMatch: number | null
  mismatchDelta: number | null       // best - current
  generatedAt: string
  /**
   * False when fewer than two candidates carry any skills or proof. The match
   * score is then an unbounded point total against missing competitors, so a
   * single knowledgeable profile can read as a flat 100%. Surfaces must say the
   * comparison is incomplete rather than presenting the number as meaningful.
   */
  comparisonReady: boolean
}

/** Bumped when ranking algorithm changes. Cached results with older versions are stale. */
export const ROUTING_VERSION = 'routing_v1'

/**
 * The one channel-eligibility authority for sender profiles. A profile works a
 * channel when it has an active identity on it; the legacy `profiles.platform`
 * column is display metadata and must never decide eligibility.
 */
export function filterSendersByChannel(
  senders: SenderProfile[],
  channel: RevenueIdentityChannel,
): SenderProfile[] {
  return senders.filter((sender) => (sender.channels ?? []).includes(channel))
}

const norm = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}.+#\s]/gu, ' ').replace(/\s+/g, ' ').trim()

/**
 * Canonical single entry point. Ranks all eligible senders for a lead.
 */
export function rankSendersForLead(
  lead: RoutingLeadContext,
  senders: SenderProfile[],
  currentSenderId?: string | null,
): RoutingResult {
  const eligible = lead.channel
    ? senders.filter((s) => (s.channels ?? []).includes(lead.channel!))
    : senders

  const rankings: SenderRanking[] = eligible.map((sender) => {
    const result = scoreSenderAgainstLead(sender, lead)
    return {
      senderId: sender.id,
      name: sender.name,
      role: sender.role,
      platform: sender.platform,
      channels: sender.channels,
      profileMatch: result.matchScore,
      suitability: result.suitability,
      eligible: result.eligible,
      confidence: result.confidence,
      reasons: result.reasons,
      risks: result.risks,
      accessibleToRep: sender.accessibleToRep,
      holders: sender.holders.map((h) => h.name),
      holderRepIds: sender.holders.map((h) => h.repId).filter((id): id is string => Boolean(id)),
      primaryProof: result.primaryProof,
      knowledgeReady: sender.knowledgeReady,
    }
  })

  rankings.sort((a, b) => b.profileMatch - a.profileMatch || b.confidence - a.confidence)

  const best = rankings[0] ?? null
  const current = currentSenderId
    ? rankings.find((r) => r.senderId === currentSenderId) ?? null
    : null

  const currentRank = current
    ? rankings.findIndex((r) => r.senderId === currentSenderId) + 1
    : null

  return {
    rankings,
    routingVersion: ROUTING_VERSION,
    bestSenderId: best?.senderId ?? null,
    currentSenderId: currentSenderId ?? null,
    currentSenderRank: currentRank,
    currentSenderMatch: current?.profileMatch ?? null,
    bestSenderMatch: best?.profileMatch ?? null,
    mismatchDelta: current && best ? best.profileMatch - current.profileMatch : null,
    generatedAt: new Date().toISOString(),
    comparisonReady: rankings.filter((ranking) => ranking.knowledgeReady).length >= 2,
  }
}

interface SenderScoreResult {
  matchScore: number
  /** Absolute suitability for this specific role, 0–100. Independent of how many candidates exist. */
  suitability: number
  /** False when a mandatory requirement is absent. Never rescued by generic keyword overlap. */
  eligible: boolean
  confidence: number
  reasons: string[]
  risks: string[]
  primaryProof: string | null
}

function scoreSenderAgainstLead(
  sender: SenderProfile,
  lead: RoutingLeadContext,
): SenderScoreResult {
  const requirement = buildRequirementFromCapabilities({
    capabilities: lead.capabilities,
    industries: lead.industries,
    roleHint: lead.roleHint ?? null,
    sourceText: lead.sourceText ?? null,
    yearsExperience: lead.yearsExperience ?? null,
    experienceLevel: lead.experienceLevel ?? null,
  })
  const outcome = evaluateProfessionalSuitability(sender, requirement)
  const eligible = requirement.mandatoryCapabilities.length === 0 || outcome.matchedCapabilities.length > 0

  // Comparative ranking: suitability dominates; verified proof, domain fit and
  // historical outcomes only break ties. The displayed number is `suitability`,
  // identical to every other surface for the same profile revision + opportunity.
  let comparative = outcome.suitability
  if (eligible) {
    const relevantVerified = sender.proof.filter((p) => p.verified && outcome.matchedCapabilities.some((cap) =>
      `${p.text} ${(p.tags ?? p.technologies ?? []).join(' ')}`.toLowerCase().includes(cap.toLowerCase()))).length
    comparative += Math.min(6, relevantVerified * 3)
    comparative += Math.min(4, lead.industries.filter((ind) =>
      sender.industries.some((si) => norm(si) === norm(ind))).length * 4)
    if (sender.historicalOutcomes && sender.historicalOutcomes.leadsContacted >= 5) {
      const replyRate = sender.historicalOutcomes.replies / sender.historicalOutcomes.leadsContacted
      if (replyRate >= 0.3) comparative += Math.min(5, Math.round(replyRate * 10))
    }
  }
  const matchScore = eligible ? Math.min(100, comparative) : 0

  const reasons = [...outcome.reasons]
  const risks = [...outcome.risks]
  if (!eligible) {
    risks.push(`No evidenced required capability (${requirement.mandatoryCapabilities.slice(0, 3).join(', ')})`)
    if (matchScore === 0) risks.push('No matching skills, proof, or industries')
  }
  if (!sender.accessibleToRep && sender.holders.length > 0) {
    risks.push(`Not accessible — held by ${sender.holders.map((h) => (typeof h === 'string' ? h : h.name)).join(', ')}`)
  }

  const bestProof = [...sender.proof].sort((a, b) =>
    ((b.verified ? 1 : 0) - (a.verified ? 1 : 0)) || ((b.strong ? 1 : 0) - (a.strong ? 1 : 0)))[0]
  if (bestProof) {
    reasons.unshift(bestProof.verified
      ? 'Verified proof directly relevant to lead needs'
      : 'Relevant proof directly relevant to lead needs (not independently verified)')
  }

  return {
    matchScore,
    suitability: eligible ? outcome.suitability : Math.min(outcome.suitability, 20),
    eligible,
    confidence: outcome.confidence,
    reasons: reasons.slice(0, 4),
    risks: risks.slice(0, 3),
    primaryProof: bestProof?.text ?? null,
  }
}
