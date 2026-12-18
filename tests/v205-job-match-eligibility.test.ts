/**
 * V20.5 — generic job matcher mandatory-requirement gate.
 *
 * A job whose required technical skills are absent from the profile must not
 * produce a strong match, regardless of generic keyword overlap.
 */
import { describe, expect, it } from 'vitest'
import { computeJobMatch, type MatchProfile } from '@/lib/job-discovery/match'

const profile = (over: Partial<MatchProfile> = {}): MatchProfile => ({
  profileId: 'madiha',
  headline: 'SEO & Digital Marketing Specialist | AI SEO, GEO, ASO & Analytics',
  location: 'Lahore, Pakistan',
  timezone: 'Asia/Karachi',
  preferredEngagementTypes: [],
  evidence: {
    proofCards: [
      { id: 'p1', organizationId: 'o', profileId: 'madiha', capability: 'SEO', strength: 'weak', safeClaim: 'SEO, GEO and ASO services', sourceType: 'approved_fact', sourceReference: null, tags: ['seo', 'geo', 'aso'], verified: false, forbiddenClaims: [], createdAt: '', updatedAt: '' },
    ],
    proofItems: [],
    portfolioProjects: [],
    experience: [],
    reviews: [],
    claims: [],
  },
  ...over,
})

const job = (over: Record<string, unknown> = {}) => ({
  sourceId: 'remoteok',
  sourceJobId: '1',
  title: 'AI Platform Engineer',
  company: 'Supabase',
  locationRaw: 'Anywhere',
  remote: true,
  description: 'Build Python machine-learning infrastructure on GCP with PostgreSQL.',
  skills: ['Python', 'PostgreSQL', 'GCP', 'Supabase', 'LLM'],
  verificationStatus: 'recently_seen',
  ...over,
})

describe('V20.5 — mandatory requirement gate', () => {
  it('marks an engineering role not_eligible for a digital-growth profile', () => {
    const match = computeJobMatch(job() as never, profile(), 'recently_seen')
    expect(match.category).toBe('not_eligible')
    expect(match.score).toBeLessThanOrEqual(15)
    expect(match.evidence.matchedSkills).toEqual([])
  })

  it('still matches a relevant SEO role', () => {
    const match = computeJobMatch(job({
      title: 'Technical SEO Specialist',
      description: 'Technical SEO, GEO and AEO for a SaaS website.',
      skills: ['SEO', 'GEO', 'AEO'],
    }) as never, profile(), 'recently_seen')
    expect(match.evidence.matchedSkills.length).toBeGreaterThan(0)
    expect(match.category).not.toBe('not_eligible')
  })

  it('does not treat generic feed tags as required skills', () => {
    // "marketing" is a feed tag, not a technical requirement; it must not turn
    // an empty technical match into a strong one.
    const match = computeJobMatch(job({ skills: ['marketing', 'business'] }) as never, profile(), 'recently_seen')
    expect(match.evidence.matchedSkills).toEqual([])
  })
})
