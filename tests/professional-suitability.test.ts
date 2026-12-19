/**
 * V22.2 — canonical professional suitability and requirement extraction.
 *
 * Regression cover for the Lawwha failure: a growth-marketing opportunity whose
 * extracted requirements contained generic "SaaS"/"AI" terms used to rank a
 * DevOps engineer against a digital-growth specialist, and three different
 * surfaces reported three different percentages for the same person.
 */
import { describe, expect, it } from 'vitest'
import type { UpworkJob } from '@/lib/domain/types'
import type { SenderProfile } from '@/lib/relay/sender-routing-engine'
import { readUpworkJobFacts } from '@/lib/upwork/facts'
import { rankSendersForLead } from '@/lib/relay/sender-routing-engine'
import { matchOrgWide } from '@/lib/upwork-os/matching'
import { detectRole } from '@/lib/professional-suitability/roles'
import { buildRequirement } from '@/lib/professional-suitability/requirements'
import { classifyTerm } from '@/lib/professional-suitability/vocabulary'
import { evaluateProfessionalSuitability } from '@/lib/professional-suitability/suitability'

const LAWWHIA_RAW = `SaaS Growth Marketing Manager
We are a SaaS company looking for a growth marketer to own digital growth. You will run SEO, content, paid ads, email campaigns and analytics. Experience with Git and AI tools is nice. SaaS experience required. Must understand SaaS metrics.
About the client
Payment method verified
$500-$1500 Spent
5 hires
member since Mar 2021`

function sender(over: Partial<SenderProfile>): SenderProfile {
  return {
    id: 'p', name: 'P', role: null, platform: 'upwork', channels: ['upwork'],
    skills: [], industries: [], positioning: null, proof: [],
    holders: [{ repId: 'r', name: 'R' }], accessibleToRep: true, knowledgeReady: true,
    historicalOutcomes: { leadsContacted: 8, replies: 2, meetings: 1 },
    ...over,
  }
}

const MADIHA = sender({
  id: 'madiha', name: 'Madiha Irfan', role: 'Digital Growth Specialist',
  skills: ['SEO', 'Content Marketing', 'Social Media', 'Google Analytics', 'Email Marketing', 'Paid Ads'],
  industries: ['SaaS', 'E-commerce'],
  proof: [{ text: 'Grew organic traffic 3x through SEO and content.', tags: ['seo', 'content'], strong: true, verified: true }],
})

const HASSAN = sender({
  id: 'hassan', name: 'Hassan Saulat', role: 'Senior DevOps Engineer',
  skills: ['AWS', 'Kubernetes', 'Terraform', 'CI/CD', 'Docker'],
  proof: [{ text: 'Reduced cloud costs with Terraform on AWS.', tags: ['terraform', 'aws'], strong: true, verified: true }],
})

describe('requirement vocabulary', () => {
  it('does not treat product categories as capabilities', () => {
    expect(classifyTerm('SaaS', 'We are a SaaS company', detectRole('Growth Marketing Manager', '')).kind).toBe('product_category')
    expect(classifyTerm('MVP', 'Build an MVP', null).kind).toBe('product_category')
    expect(classifyTerm('mobile apps', 'Mobile apps role', null).kind).toBe('product_category')
  })

  it('does not treat generic tooling as a marketing capability', () => {
    const role = detectRole('SaaS Growth Marketing Manager', '')
    expect(classifyTerm('Git', 'Experience with Git and AI tools is nice.', role).kind).toBe('generic_tool')
    expect(classifyTerm('AI', 'Experience with Git and AI tools is nice.', role).kind).toBe('ambiguous')
  })

  it('keeps AI/Git as capabilities when the role and context require them', () => {
    const devops = detectRole('DevOps Engineer', '')
    expect(classifyTerm('Git', 'CI/CD and version control with Git', devops)).toMatchObject({ kind: 'capability', capability: 'Git' })
    expect(classifyTerm('AI', 'Build LLM and RAG applications', detectRole('ML Engineer', ''))).toMatchObject({ kind: 'capability' })
  })

  it('deduplicates equivalent skill spellings', () => {
    const req = buildRequirement({
      title: 'Marketing Analyst',
      description: '',
      requiredSkills: ['GA4', 'Google Analytics', 'gtm', 'SaaS'],
    })
    expect(req.mandatoryCapabilities).toEqual(['Google Analytics', 'Google Tag Manager'])
    expect(req.productCategories).toContain('saas')
  })

  it('detects the marketing specialization', () => {
    expect(detectRole('SaaS Growth Marketing Manager', 'Own digital growth').key).toBe('growth_marketer')
    expect(detectRole('SEO Specialist', '').key).toBe('seo_specialist')
  })
})

describe('Lawwha diagnostic', () => {
  const facts = readUpworkJobFacts(LAWWHIA_RAW)
  const requirement = buildRequirement({
    title: 'SaaS Growth Marketing Manager',
    description: facts.descriptionText,
    requiredSkills: facts.skills,
  })

  function job(): UpworkJob {
    return {
      id: 'lawwha', organizationId: 'org', ownerRepId: null,
      title: 'SaaS Growth Marketing Manager',
      description: facts.descriptionText,
      budgetMin: null, budgetMax: null, hourlyRateMin: null, hourlyRateMax: null,
      proposalCount: 12, connectsCost: 2, requiredSkills: requirement.mandatoryCapabilities,
      urgencySignal: null, score: null, verdict: null, status: 'open',
      extractedFields: null, rawInput: LAWWHIA_RAW, tags: [], screeningQuestions: [],
      applicationRequirements: [], engagementType: null, weeklyHours: null,
      duration: null, experienceLevel: null, createdAt: new Date().toISOString(),
    }
  }

  it('recommends the growth specialist over the engineer', () => {
    const report = matchOrgWide({ job: job(), facts, profiles: [HASSAN, MADIHA] })
    const madiha = report.candidates.find((c) => c.profileId === 'madiha')!
    const hassan = report.candidates.find((c) => c.profileId === 'hassan')!
    expect(madiha.suitability).toBeGreaterThan(hassan.suitability)
    expect(madiha.recommendation).not.toBe('no_match')
    expect(hassan.eligible).toBe(false)
    // A single knowledgeable candidate is capped and held for human review.
    expect(report.comparisonReady).toBe(false)
    expect(report.bestReason).toMatch(/madiha/i)

    const otherMarketer = sender({
      id: 'other', name: 'Other Marketer', role: 'Content Marketer',
      skills: ['Content Marketing', 'SEO'],
      proof: [{ text: 'Content program for a retail brand.', tags: ['content'], strong: false, verified: false }],
    })
    const paired = matchOrgWide({ job: job(), facts, profiles: [HASSAN, MADIHA, otherMarketer] })
    expect(paired.comparisonReady).toBe(true)
    expect(paired.bestProfileId).toBe('madiha')
  })

  it('reports the same suitability on the routing surface', () => {
    const org = matchOrgWide({ job: job(), facts, profiles: [HASSAN, MADIHA] })
    const routed = rankSendersForLead({
      capabilities: facts.skills,
      industries: [],
      buyerRequestProbability: 0.9,
      fitLevel: 'STRONG',
      rawTerms: [...facts.skills],
      roleHint: facts.title,
      sourceText: `${facts.title}\n${facts.descriptionText}`,
      yearsExperience: facts.experience.yearsRequired,
      experienceLevel: facts.experience.level,
      channel: 'upwork',
    }, [HASSAN, MADIHA])

    for (const profileId of ['madiha', 'hassan']) {
      const a = org.candidates.find((c) => c.profileId === profileId)!.suitability
      const b = routed.rankings.find((r) => r.senderId === profileId)!.suitability
      expect(b).toBe(a)
    }
  })

  it('separates weak suitability from missing evidence', () => {
    const unverified = evaluateProfessionalSuitability(
      { ...MADIHA, proof: [{ text: 'Grew organic traffic through SEO.', tags: ['seo'], strong: false, verified: false }] },
      requirement,
    )
    const verified = evaluateProfessionalSuitability(MADIHA, requirement)
    expect(verified.confidence).toBeGreaterThan(unverified.confidence)
    expect(verified.suitability).toBeGreaterThanOrEqual(unverified.suitability)
    // The documented capability is not erased by missing verification.
    expect(unverified.matchedCapabilities.length).toBeGreaterThan(0)
  })
})
