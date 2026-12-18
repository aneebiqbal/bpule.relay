/**
 * V20.5 matching regression matrix.
 *
 * Deterministic cases for mandatory eligibility, generic-keyword resistance and
 * single-candidate honesty. No network, no database.
 */
import { describe, expect, it } from 'vitest'
import { rankSendersForLead, type SenderProfile } from '@/lib/relay/sender-routing-engine'

function sender(over: Partial<SenderProfile> = {}): SenderProfile {
  return {
    id: 's',
    name: 'Sender',
    role: null,
    platform: 'upwork',
    channels: ['upwork'],
    skills: [],
    industries: [],
    proof: [],
    holders: [],
    accessibleToRep: true,
    knowledgeReady: true,
    ...over,
  }
}

const MADIHA = sender({
  id: 'madiha',
  name: 'Madiha Irfan',
  role: 'Digital Growth Specialist',
  skills: [
    'SEO, Technical SEO, GEO and AEO',
    'AI search visibility optimization',
    'App Store Optimization',
    'Digital marketing and brand strategy',
    'Content creation and social media marketing',
    'Market and competitor research',
    'GA4, GTM and conversion tracking',
    'PostHog and product analytics',
    'Organic customer acquisition and CRO',
  ],
  industries: ['SaaS', 'AI products', 'Mobile apps', 'E-commerce', 'Technology startups', 'Healthcare', 'Education', 'Growing brands'],
  proof: [
    { text: 'B2B SaaS SEO, GEO and organic growth strategy', tags: ['SEO', 'GEO', 'SaaS'], strong: true, verified: false },
    { text: 'Mobile app growth, App Store Optimization and AI search visibility', tags: ['ASO', 'GEO', 'mobile'], strong: true, verified: false },
  ],
})

const ENGINEER = sender({
  id: 'engineer',
  name: 'Ada',
  role: 'Senior Full-Stack Engineer',
  skills: ['react', 'node', 'typescript', 'postgresql', 'aws', 'python', 'machine learning'],
  proof: [{ text: 'React/Node tenant portal for a property SaaS', tags: ['react', 'node', 'saas'], strong: true, verified: true }],
})

const DESIGNER = sender({
  id: 'designer',
  name: 'Priya',
  role: 'Product Designer',
  skills: ['figma', 'design systems', 'user research', 'prototyping'],
  proof: [{ text: 'Design system and user research for a fintech app', tags: ['design', 'research'], strong: true, verified: true }],
})

const lead = (capabilities: string[], industries: string[] = []) => ({
  capabilities,
  industries,
  buyerRequestProbability: 0.8,
  fitLevel: 'STRONG',
  rawTerms: [...capabilities, ...industries],
  channel: 'upwork' as const,
})

describe('V20.5 — Madiha positioning vs roles', () => {
  const cases: Array<[string, string[], string, boolean, number]> = [
    ['AI Platform Engineer', ['python', 'distributed systems', 'machine learning', 'aws'], 'not_eligible', false, 20],
    ['ML Engineer', ['python', 'llm', 'rag', 'machine learning'], 'not_eligible', false, 20],
    ['Senior Full-Stack Developer', ['react', 'node', 'typescript', 'postgresql'], 'not_eligible', false, 20],
    ['Technical SEO Specialist', ['seo', 'technical seo', 'geo', 'aeo'], 'eligible', true, 50],
    ['GEO/AEO Specialist', ['geo', 'aeo', 'ai search'], 'eligible', true, 50],
    ['ASO Specialist', ['aso', 'app store optimization', 'mobile apps'], 'eligible', true, 50],
    ['GA4/GTM Specialist', ['ga4', 'gtm', 'conversion tracking'], 'eligible', true, 50],
    ['Digital Marketing Specialist', ['digital marketing', 'content strategy', 'social media marketing'], 'eligible', true, 45],
    ['Content Strategist', ['content strategy', 'seo', 'editorial'], 'eligible', true, 35],
  ]

  for (const [name, caps, expectation, eligible, minSuitability] of cases) {
    it(`${name} → ${expectation}`, () => {
      const result = rankSendersForLead(lead(caps), [MADIHA], null)
      const row = result.rankings[0]
      expect(row.eligible).toBe(eligible)
      if (!eligible) {
        expect(row.suitability).toBeLessThanOrEqual(20)
        expect(row.profileMatch).toBeLessThanOrEqual(20)
      } else {
        expect(row.suitability).toBeGreaterThanOrEqual(minSuitability)
      }
      // A single candidate is never normalised to a full 100%.
      expect(row.suitability).toBeLessThan(100)
    })
  }

  it('ambiguous Marketing Automation Engineer is not a strong match on generic marketing words alone', () => {
    const result = rankSendersForLead(lead(['marketing automation', 'hubspot', 'sql', 'python']), [MADIHA], null)
    const row = result.rankings[0]
    // Madiha has no marketing-automation, HubSpot, SQL or Python capability.
    expect(row.eligible).toBe(false)
    expect(row.profileMatch).toBeLessThanOrEqual(20)
  })

  it('generic business vocabulary never produces a 100% single-candidate score', () => {
    const generic = sender({
      id: 'generic',
      name: 'Generic',
      skills: ['business', 'communication', 'management', 'experience', 'team', 'and', 'the'],
    })
    const result = rankSendersForLead(lead(['and', 'business', 'communication', 'experience', 'team']), [generic], null)
    expect(result.rankings[0].profileMatch).toBeLessThan(100)
    expect(result.rankings[0].suitability).toBeLessThan(100)
  })
})

describe('V20.5 — representative engineering and design profiles', () => {
  it('an engineer is eligible for an AI platform role and Madiha is not', () => {
    const caps = ['python', 'machine learning', 'aws', 'distributed systems']
    const engineerResult = rankSendersForLead(lead(caps), [ENGINEER], null)
    const madihaResult = rankSendersForLead(lead(caps), [MADIHA], null)
    expect(engineerResult.rankings[0].eligible).toBe(true)
    expect(madihaResult.rankings[0].eligible).toBe(false)
  })

  it('a designer is eligible for a design role and an engineer is not', () => {
    const caps = ['design systems', 'user research', 'figma', 'prototyping']
    const designResult = rankSendersForLead(lead(caps), [DESIGNER], null)
    const engineerResult = rankSendersForLead(lead(caps), [ENGINEER], null)
    expect(designResult.rankings[0].eligible).toBe(true)
    expect(engineerResult.rankings[0].eligible).toBe(false)
  })

  it('evidence confidence stays separate from the ranking score', () => {
    const unverified = rankSendersForLead(lead(['seo', 'geo']), [MADIHA], null).rankings[0]
    const verified = rankSendersForLead(lead(['seo', 'geo']), [
      sender({ ...MADIHA, proof: [{ text: 'SEO and GEO program for a SaaS client', tags: ['seo', 'geo'], strong: true, verified: true }] }),
    ], null).rankings[0]
    expect(verified.suitability).toBeGreaterThan(unverified.suitability)
  })
})
