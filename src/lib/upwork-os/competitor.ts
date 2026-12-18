/**
 * Competitor research — comparison and recommendations.
 *
 * Pure and deterministic. Every recommendation is derived from the recorded
 * observations and the assigned profile's own facts; nothing is invented, no
 * equivalent engagement is implied, and a missing field is reported as an
 * evidence gap rather than filled in.
 */

export interface CompetitorCapture {
  competitorName: string
  profileUrl?: string | null
  positioning?: string | null
  services: string[]
  publicPricing: string[]
  portfolioObservations?: string | null
  catalogObservations?: string | null
  evidence?: string | null
  researchDate?: string
}

export interface AssignedProfileFacts {
  name: string
  title: string | null
  positioning: string | null
  skills: string[]
  expertise: string[]
}

export interface CompetitorComparison {
  competitorName: string
  assignedName: string
  sharedServices: string[]
  competitorOnly: string[]
  assignedOnly: string[]
  recommendations: string[]
  evidenceGaps: string[]
}

function normalize(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    const key = value.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(value.trim())
  }
  return out
}

function intersection(a: readonly string[], b: readonly string[]): string[] {
  const set = new Set(b.map((value) => value.toLowerCase()))
  return a.filter((value) => set.has(value.toLowerCase()))
}

function difference(a: readonly string[], b: readonly string[]): string[] {
  const set = new Set(b.map((value) => value.toLowerCase()))
  return a.filter((value) => !set.has(value.toLowerCase()))
}

export function compareCompetitor(
  competitor: CompetitorCapture,
  assigned: AssignedProfileFacts,
): CompetitorComparison {
  const competitorServices = normalize(competitor.services ?? [])
  const assignedServices = normalize([...(assigned.skills ?? []), ...(assigned.expertise ?? [])])
  const sharedServices = intersection(competitorServices, assignedServices)
  const competitorOnly = difference(competitorServices, assignedServices)
  const assignedOnly = difference(assignedServices, competitorServices)
  const pricing = competitor.publicPricing ?? []

  const recommendations: string[] = []
  if (competitorOnly.length > 0) {
    recommendations.push(
      `Their public profile lists ${competitorOnly.slice(0, 4).join(', ')}. Treat that as a positioning hypothesis: only add it to your profile with verified proof you already hold.`,
    )
  }
  if (assignedOnly.length > 0) {
    recommendations.push(
      `Your profile carries ${assignedOnly.slice(0, 4).join(', ')}, which their public profile does not mention. That is a potential differentiator — keep it only where your approved proof supports it.`,
    )
  }
  if (competitor.positioning && assigned.positioning && competitor.positioning !== assigned.positioning) {
    recommendations.push(
      `Positioning differs: they emphasize “${competitor.positioning}”, your recorded positioning is “${assigned.positioning}”. Review whether your positioning reflects the demand you actually want.`,
    )
  }
  if (pricing.length > 0) {
    recommendations.push(
      `Observed public pricing: ${pricing.slice(0, 3).join('; ')}. Use it to frame your rate and packaging, never to imply a matched or equivalent engagement.`,
    )
  }
  if (competitor.portfolioObservations) {
    recommendations.push('Review their noted portfolio observations against your own verified proof before changing anything.')
  }

  const evidenceGaps: string[] = []
  if (!competitor.positioning) evidenceGaps.push('competitor positioning')
  if (competitorServices.length === 0) evidenceGaps.push('competitor services')
  if (pricing.length === 0) evidenceGaps.push('public pricing')
  if (!competitor.portfolioObservations) evidenceGaps.push('portfolio observations')
  if (!competitor.evidence) evidenceGaps.push('supporting evidence')
  if (!assigned.positioning) evidenceGaps.push('assigned profile positioning')

  return {
    competitorName: competitor.competitorName,
    assignedName: assigned.name,
    sharedServices,
    competitorOnly,
    assignedOnly,
    recommendations,
    evidenceGaps,
  }
}
