/**
 * Approved portfolio selection for an Upwork job.
 *
 * Only approved proof may be cited to a client: a verified proof card or one
 * whose source is an approved fact, and a proof item with permission on file.
 * Unverified cards are dropped with the reason — never silently ranked down,
 * because a proposal generator cannot tell "not relevant" from "not allowed".
 *
 * Pure and deterministic: same job + evidence in → same selection out.
 */
import type { ProofCard, ProofItem } from '@/lib/domain/types'

export interface PortfolioEvidence {
  proofCards: ProofCard[]
  proofItems: ProofItem[]
}

export interface ApprovedPortfolioItem {
  id: string
  kind: 'proof_card' | 'proof_item'
  title: string
  claim: string
  url: string | null
  tags: string[]
  strength: 'strong' | 'moderate' | 'weak'
  verified: boolean
  score: number
  why: string
}

export interface DroppedPortfolioItem {
  id: string
  title: string
  reason: string
}

export interface ApprovedPortfolioSelection {
  items: ApprovedPortfolioItem[]
  dropped: DroppedPortfolioItem[]
  coveredSkills: string[]
  missingSkills: string[]
}

const STOP = new Set(['and', 'the', 'for', 'with', 'from', 'that', 'this', 'using', 'based', 'api', 'web', 'app', 'apps', 'application', 'development', 'developer', 'engineer', 'experience', 'work', 'project', 'client', 'customers', 'users', 'system', 'platform', 'service', 'services', 'data', 'code', 'product', 'solutions', 'solution', 'integration', 'support', 'build', 'built', 'team', 'business', 'company', 'new', 'needed', 'looking', 'senior', 'full', 'stack', 'front', 'back', 'end'])
const normalize = (s: string) => s.toLowerCase().trim()
const tokens = (s: string) =>
  [...new Set(normalize(s).split(/[^a-z0-9.+#]+/).map((t) => t.replace(/\.+$/, '')).filter((t) => t.length >= 3 && !STOP.has(t)))]

function isApprovedCard(card: ProofCard): boolean {
  return Boolean(card.safeClaim.trim()) && (card.verified || card.sourceType === 'approved_fact')
}

function isApprovedItem(item: ProofItem): boolean {
  return Boolean(item.projectSummary.trim()) && item.permissionOnFile
}

function strengthRank(strength: ApprovedPortfolioItem['strength']): number {
  return strength === 'strong' ? 2 : strength === 'moderate' ? 1 : 0
}

/** Token overlap between a required skill and an item's searchable text. */
function overlap(skill: string, haystack: string[]): number {
  const skillTokens = tokens(skill)
  if (skillTokens.length === 0) return 0
  const set = new Set(haystack)
  let hits = 0
  for (const token of skillTokens) {
    if (set.has(token) || [...set].some((h) => h.includes(token) || token.includes(h))) hits += 1
  }
  return hits / skillTokens.length
}

export function selectApprovedPortfolio(
  requiredSkills: readonly string[],
  evidence: PortfolioEvidence,
  limit = 5,
): ApprovedPortfolioSelection {
  const required = [...new Set(requiredSkills.map(normalize).filter(Boolean))]
  const dropped: DroppedPortfolioItem[] = []
  const candidates: ApprovedPortfolioItem[] = []

  for (const card of evidence.proofCards ?? []) {
    const title = card.capability || 'Proof card'
    if (!isApprovedCard(card)) {
      dropped.push({ id: card.id, title, reason: card.safeClaim.trim() ? 'Not an approved fact (unverified)' : 'Empty claim' })
      continue
    }
    const searchable = [card.capability, card.safeClaim, ...(card.tags ?? [])].flatMap(tokens)
    const hitSkills = required.filter((skill) => overlap(skill, searchable) > 0)
    const relevance = hitSkills.length
    const score = relevance * 10 + strengthRank(card.strength) + (card.verified ? 1 : 0)
    candidates.push({
      id: card.id,
      kind: 'proof_card',
      title,
      claim: card.safeClaim,
      url: /^https?:\/\/[^\s]+$/i.test(card.sourceReference ?? '') ? card.sourceReference!.trim() : null,
      tags: card.tags ?? [],
      strength: card.strength,
      verified: card.verified,
      score,
      why: hitSkills.length ? `Covers ${hitSkills.slice(0, 3).join(', ')}` : 'Approved capability',
    })
  }

  for (const item of evidence.proofItems ?? []) {
    const title = item.clientNamed && item.clientName ? `${item.clientName} project` : 'Client project'
    if (!isApprovedItem(item)) {
      dropped.push({ id: item.id, title, reason: item.projectSummary.trim() ? 'No permission on file' : 'Empty summary' })
      continue
    }
    const searchable = [item.projectSummary, item.clientName ?? '', ...(item.tags ?? [])].flatMap(tokens)
    const hitSkills = required.filter((skill) => overlap(skill, searchable) > 0)
    const score = hitSkills.length * 10 + strengthRank(item.reviewQuote ? 'strong' : 'moderate') + 1
    candidates.push({
      id: item.id,
      kind: 'proof_item',
      title,
      claim: item.projectSummary,
      url: null,
      tags: item.tags ?? [],
      strength: item.reviewQuote ? 'strong' : 'moderate',
      verified: true,
      score,
      why: hitSkills.length ? `Covers ${hitSkills.slice(0, 3).join(', ')}` : 'Permission on file',
    })
  }

  candidates.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  const items = candidates.slice(0, limit)
  const covered = new Set<string>()
  for (const item of items) {
    for (const skill of required) {
      const searchable = [item.title, item.claim, ...item.tags].flatMap(tokens)
      if (overlap(skill, searchable) > 0) covered.add(skill)
    }
  }

  return {
    items,
    dropped,
    coveredSkills: [...covered],
    missingSkills: required.filter((skill) => !covered.has(skill)),
  }
}
