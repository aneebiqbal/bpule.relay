import { describe, expect, it } from 'vitest'
import { compareCompetitor, type AssignedProfileFacts, type CompetitorCapture } from '@/lib/upwork-os/competitor'

const assigned: AssignedProfileFacts = {
  name: 'Aneebi',
  title: 'Fractional growth operator',
  positioning: 'Revenue operations for bootstrap SaaS',
  skills: ['CRO', 'email', 'analytics'],
  expertise: ['SaaS', 'ecommerce'],
}

const competitor: CompetitorCapture = {
  competitorName: 'Agency X',
  positioning: 'Full-funnel growth agency',
  services: ['CRO', 'paid ads', 'email'],
  publicPricing: ['$5k/mo retainers'],
  portfolioObservations: 'Case studies on ecommerce brands',
  evidence: 'Public profile, captured 2026-12-18',
  researchDate: '2026-12-18T00:00:00.000Z',
}

describe('compareCompetitor', () => {
  it('splits shared, competitor-only and assigned-only services deterministically', () => {
    const result = compareCompetitor(competitor, assigned)
    expect(result.sharedServices.map((s) => s.toLowerCase())).toEqual(['cro', 'email'])
    expect(result.competitorOnly).toEqual(['paid ads'])
    expect(result.assignedOnly.map((s) => s.toLowerCase()).sort()).toEqual(['analytics', 'ecommerce', 'saas'])
  })

  it('recommends only from recorded facts and never implies equivalent experience', () => {
    const result = compareCompetitor(competitor, assigned)
    expect(result.recommendations.join(' ')).toContain('paid ads')
    expect(result.recommendations.join(' ')).toContain('$5k/mo retainers')
    const text = result.recommendations.join(' ').toLowerCase()
    expect(text).not.toContain('you have equivalent')
    expect(text).not.toContain('same experience')
    // Every recommendation is conditional on verified proof.
    expect(text).toContain('verified proof')
  })

  it('reports missing fields as evidence gaps instead of filling them', () => {
    const sparse = compareCompetitor({ competitorName: 'Unknown', services: [] }, { ...assigned, positioning: null })
    expect(sparse.evidenceGaps).toContain('competitor positioning')
    expect(sparse.evidenceGaps).toContain('competitor services')
    expect(sparse.evidenceGaps).toContain('public pricing')
    expect(sparse.evidenceGaps).toContain('supporting evidence')
    expect(sparse.evidenceGaps).toContain('assigned profile positioning')
    // A competitor with no recorded services still yields an assigned-only note;
    // the point is that nothing is invented for the competitor.
    expect(sparse.competitorOnly).toEqual([])
    expect(sparse.recommendations.join(' ')).not.toContain('Their public profile lists')
  })

  it('is pure: the same inputs yield the same output', () => {
    expect(compareCompetitor(competitor, assigned)).toEqual(compareCompetitor(competitor, assigned))
  })
})
