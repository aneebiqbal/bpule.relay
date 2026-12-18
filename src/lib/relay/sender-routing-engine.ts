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

import type { Lead, RevenueIdentityChannel } from '@/lib/domain/types'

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

/**
 * Terms that carry no discriminating capability signal. They appear in almost
 * every post ("and", "business", "communication", "experience") and must not
 * produce skill overlap, proof relevance or a 100% single-candidate score.
 */
const NON_DISCRIMINATING_TERMS = new Set([
  'and', 'the', 'for', 'with', 'from', 'that', 'this', 'into', 'onto', 'over',
  'under', 'about', 'through', 'during', 'within', 'across', 'around',
  'business', 'professional', 'team', 'communication', 'communications',
  'experience', 'experienced', 'working', 'work', 'company', 'companies',
  'client', 'clients', 'customer', 'customers', 'services', 'service',
  'solutions', 'solution', 'management', 'managing', 'requirements',
  'requirement', 'responsibilities', 'responsibility', 'skills', 'skill',
  'role', 'position', 'job', 'looking', 'help', 'needed', 'ability', 'able',
  'strong', 'proven', 'solid', 'plus', 'years', 'year', 'using', 'related',
  'relevant', 'etc', 'own', 'build', 'built', 'building', 'develop', 'developed',
  'developing', 'design', 'designed', 'designing', 'lead', 'leading', 'led',
])

function scoreSenderAgainstLead(
  sender: SenderProfile,
  lead: RoutingLeadContext,
): SenderScoreResult {
  const reasons: string[] = []
  const risks: string[] = []
  let score = 0

  // A term is a technology or capability token, never a sentence fragment or a
  // generic business word.
  const isSkillToken = (t: string) =>
    t.length >= 2
    && t.split(' ').length <= 4
    && !NON_DISCRIMINATING_TERMS.has(t)
    && !/^(?:i|we|you|my|our)\b|\b(?:am|are|is|with|looking|currently|have|has|had|will|would|should|could)\b/.test(t)
  const leadTerms = [...new Set(lead.rawTerms.map(norm).filter(isSkillToken))]
  const capabilityTerms = [...new Set(lead.capabilities.map(norm).filter(isSkillToken))]
  const allTerms = [...leadTerms, ...capabilityTerms]
  const matched = new Set<string>()

  const skillSet = new Set(sender.skills.map(norm))
  const wordIn = (needle: string, hay: string) => new RegExp(`(^|[^a-z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(hay)
  const skillMatches = (skill: string, term: string) => {
    if (skill === term) return true
    if (skill.length <= 2 || term.length <= 2) return false
    if (skill.length > term.length) return wordIn(term, skill)
    return wordIn(skill, term) && skill.split(' ').length === term.split(' ').length
  }
  const matchesTerm = (term: string) =>
    skillSet.has(term) || [...skillSet].some((s) => skillMatches(s, term))
    || sender.proof.some((p) => {
      const hay = norm(`${p.text} ${p.tags.join(' ')}`)
      return new RegExp(`(^|\\s)${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(hay)
    })

  let skillHits = 0
  for (const t of allTerms) {
    if (matchesTerm(t)) {
      score += 4
      matched.add(t)
      skillHits++
    }
  }
  if (skillHits >= 3) reasons.push(`Strong skill overlap: ${[...matched].slice(0, 3).join(', ')}`)
  else if (skillHits >= 1) reasons.push(`Skill overlap: ${[...matched].slice(0, 3).join(', ')}`)

  // Mandatory requirement gate: a role that names required capabilities and a
  // sender who evidences none of them is ineligible, no matter how much generic
  // vocabulary overlaps.
  const requiredHits = capabilityTerms.filter((term) => matchesTerm(term))
  const eligible = capabilityTerms.length === 0 || requiredHits.length > 0
  if (!eligible) {
    risks.push(`No evidenced required capability (${capabilityTerms.slice(0, 3).join(', ')})`)
  }

  // Proof relevance — proof outweighs self-declared skills
  let bestProof: { text: string; points: number; verified: boolean } | null = null
  for (const p of sender.proof) {
    const hay = norm(`${p.text} ${p.tags.join(' ')}`)
    const hits = allTerms.filter((t) =>
      new RegExp(`(^|\\s)${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(hay)
    )
    if (hits.length === 0) continue
    const points = hits.length * 5 + (p.strong ? 4 : 0) + (p.verified ? 4 : 0)
    score += points
    hits.forEach((h) => matched.add(h))
    if (!bestProof || points > bestProof.points) bestProof = { text: p.text, points, verified: p.verified }
  }
  if (bestProof) {
    reasons.push(bestProof.verified
      ? 'Verified proof directly relevant to lead needs'
      : 'Relevant proof directly relevant to lead needs (not independently verified)')
  }

  // Industry match
  const industryHits = lead.industries.filter((ind) =>
    sender.industries.some((si) => norm(si) === norm(ind))
  ).length
  if (industryHits > 0) {
    score += industryHits * 8
    reasons.push(`${industryHits} industry match${industryHits > 1 ? 'es' : ''}`)
  }

  // Historical outcomes — small bonus for senders who win this lead type
  if (sender.historicalOutcomes) {
    const { leadsContacted, replies, meetings } = sender.historicalOutcomes
    if (leadsContacted >= 5) {
      const replyRate = replies / leadsContacted
      if (replyRate >= 0.3) {
        score += Math.min(10, Math.round(replyRate * 20))
        reasons.push(`Strong reply rate on similar leads (${Math.round(replyRate * 100)}%)`)
      }
      if (meetings >= 2) {
        score += 5
      }
    }
  }

  // Accessibility risk
  if (!sender.accessibleToRep && sender.holders.length > 0) {
    risks.push(`Not accessible — held by ${sender.holders.map((h) => (typeof h === 'string' ? h : h.name)).join(', ')}`)
  }

  // Relative ranking score. A mandatory-ineligible sender can never outrank a
  // qualified one, regardless of generic keyword volume.
  const matchScore = eligible ? Math.min(100, score) : Math.min(score, 20)

  // Absolute suitability: required-capability coverage, then evidence quality.
  // It is deliberately not "the best candidate = 100%".
  let suitability: number
  if (capabilityTerms.length > 0) {
    const coverage = requiredHits.length / capabilityTerms.length
    const evidenceBonus = requiredHits.some((term) => sender.proof.some((p) => p.verified && norm(`${p.text} ${p.tags.join(' ')}`).includes(term)))
      ? 0.3
      : bestProof
        ? 0.15
        : 0
    suitability = Math.round(Math.min(0.95, coverage * 0.7 + evidenceBonus) * 100)
  } else {
    const coverage = skillHits === 0 ? 0 : Math.min(1, skillHits / 6)
    const evidenceBonus = bestProof ? (bestProof.verified ? 0.25 : 0.12) : 0
    suitability = Math.round(Math.min(0.9, coverage * 0.6 + evidenceBonus) * 100)
  }
  if (!eligible) suitability = Math.min(suitability, 15)

  // Confidence from evidence richness
  const confidence = Math.min(
    1,
    0.3 +
      (skillHits > 3 ? 0.2 : skillHits > 0 ? 0.1 : 0) +
      ((bestProof?.points ?? 0) > 10 ? 0.2 : bestProof ? 0.1 : 0) +
      (industryHits > 0 ? 0.15 : 0) +
      (sender.historicalOutcomes ? 0.1 : 0),
  )

  if (matchScore === 0) risks.push('No matching skills, proof, or industries')

  return {
    matchScore,
    suitability,
    eligible,
    confidence,
    reasons: reasons.slice(0, 4),
    risks: risks.slice(0, 3),
    primaryProof: bestProof?.text ?? null,
  }
}

