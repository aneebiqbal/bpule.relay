/**
 * Evidence representation (Workstream 2).
 *
 * Deterministic: no AI, no DB. Locks the contract that every selected evidence
 * item carries a stable ref, source authority, freshness, verification status,
 * exact excerpt and objective relevance; that contradictions surface; that the
 * brief separates verified facts from commercial hypotheses; and that the brief
 * stays inside the 400-token ceiling.
 */
import { describe, expect, it } from 'vitest'
import {
  buildCommercialProfile,
  readSourceFacts,
  type CommercialProfile,
  type ProfileEvidence,
} from '@/lib/intelligence-v3/source-facts-model'
import {
  findEvidenceContradictions,
  selectEvidenceForObjective,
} from '@/lib/relay/routing-context'
import {
  BRIEF_TOKEN_BUDGET,
  buildCommunicationBrief,
  compileCommunicationBrief,
  estimateBriefTokens,
  type CommunicationBriefInput,
} from '@/lib/ai/brief'
import {
  formatEvidenceBlock,
  rankGenerationProof,
  toAllowedNumbers,
  toClaimableText,
  type GenerationKnowledge,
} from '@/lib/generation/sales-context'
import { projectKnowledgeVersionBlock } from '@/lib/knowledge/service'

const PASTE = `### **Dana Reyes**
Head of Engineering at FreightStack

About
We build dispatch software for freight operators. We are rebuilding our dispatch migration pipeline and struggling with legacy routing. We are using Kafka and Terraform.

Experience
Dana Reyes
Head of Engineering at FreightStack
Jan 2020 - Present
We use Kubernetes and PostgreSQL.

Posts
FreightStack is hiring platform engineers.
2w •
`

function profile(overrides: Partial<CommercialProfile> = {}): CommercialProfile {
  return {
    ...buildCommercialProfile(readSourceFacts(PASTE), PASTE),
    ...overrides,
  }
}

/** An empty profile, so a test controls exactly which evidence exists. */
function bareProfile(overrides: Partial<CommercialProfile> = {}): CommercialProfile {
  return {
    version: 'commercial_profile_v1',
    extractedAt: '2026-01-01T00:00:00.000Z',
    positioning: [],
    products: [],
    services: [],
    technicalCapabilities: [],
    initiatives: [],
    businessModel: { value: 'UNKNOWN', uncertainty: 'HIGH', evidence: [] },
    relationship: { value: 'UNKNOWN', uncertainty: 'HIGH', evidence: [] },
    recentPosts: [],
    achievements: [],
    problems: [],
    providers: [],
    inHouseCapabilities: [],
    interests: [],
    uncertainties: [],
    ...overrides,
  }
}

function item(value: string, overrides: Partial<ProfileEvidence> = {}): ProfileEvidence {
  return {
    value,
    line: overrides.line ?? `Source line: ${value}.`,
    section: 'about',
    uncertainty: 'LOW',
    ageDays: 20,
    ...overrides,
  }
}

describe('SelectedEvidence — provenance', () => {
  it('gives every item a stable, unique ref derived from its content', () => {
    const canonical = { profile: profile() }
    const context = { terms: ['migration', 'dispatch'] }
    const a = selectEvidenceForObjective(canonical, 'service_opportunity', context, 12)
    const b = selectEvidenceForObjective(canonical, 'service_opportunity', context, 12)

    expect(a.length).toBeGreaterThan(1)
    expect(a.map((i) => i.ref)).toEqual(b.map((i) => i.ref))
    expect(new Set(a.map((i) => i.ref)).size).toBe(a.length)
    for (const i of a) expect(i.ref).toMatch(/^EV-[a-z_]+-[0-9a-f]{8}$/)
  })

  it('keeps the same ref for the same item under a different objective', () => {
    const canonical = { profile: bareProfile({ problems: [item('struggling with legacy routing')] }) }
    const service = selectEvidenceForObjective(canonical, 'service_opportunity', {}, 12)
    const technical = selectEvidenceForObjective(canonical, 'technical_exchange', {}, 12)
    const shared = service.find((i) => i.text === technical[0]?.text)

    expect(shared?.ref).toBe(technical[0]?.ref)
    expect(shared?.ref).toMatch(/^EV-/)
  })

  it('carries authority, verification, exact excerpt and objective relevance', () => {
    const canonical = {
      profile: bareProfile({
        problems: [item('struggling with legacy routing')],
        recentPosts: [item('FreightStack is hiring platform engineers.', { line: null, uncertainty: 'MEDIUM' })],
      }),
    }
    const selected = selectEvidenceForObjective(canonical, 'service_opportunity', { terms: ['legacy'] }, 12)
    const problem = selected.find((i) => i.kind === 'problem')!
    const post = selected.find((i) => i.kind === 'recent_post')!

    expect(problem.authority).toBe('first_party')
    expect(problem.verification).toBe('verified')
    expect(problem.excerpt).toBe('Source line: struggling with legacy routing.')
    expect(problem.relevance).toBe(5)
    expect(post.verification).toBe('unverified')
  })

  it('labels freshness by age and drops evidence beyond the 30-day actionable window', () => {
    const canonical = {
      profile: bareProfile({
        problems: [
          item('fresh problem', { ageDays: 10 }),
          // ENH-04: 60 days is historical, not current outreach evidence.
          item('historical problem', { ageDays: 60 }),
          item('ageless problem', { ageDays: null }),
          item('stale problem', { ageDays: 400 }),
        ],
      }),
    }
    const selected = selectEvidenceForObjective(canonical, 'service_opportunity', {}, 12)
    const byValue = new Map(selected.map((i) => [i.text, i]))

    expect(byValue.get('fresh problem')?.freshness).toBe('fresh')
    expect(byValue.has('historical problem')).toBe(false)
    expect(byValue.get('ageless problem')?.freshness).toBe('unknown')
    expect(byValue.has('stale problem')).toBe(false)
  })

  it('marks third-party research with its own authority and a verbatim source', () => {
    const canonical = { profile: profile() }
    const selected = selectEvidenceForObjective(canonical, 'service_opportunity', {
      terms: ['migration'],
      researchFindings: [{
        title: 'FreightStack migration',
        summary: 'FreightStack is migrating its dispatch platform.',
        sourceUrl: 'https://example.com/news',
        ageDays: 5,
      }],
    }, 12)
    const research = selected.find((i) => i.kind === 'research')!

    expect(research.authority).toBe('third_party_research')
    expect(research.verification).toBe('verified')
    expect(research.excerpt).toBe('FreightStack is migrating its dispatch platform.')
    expect(research.freshness).toBe('fresh')
  })
})

describe('findEvidenceContradictions', () => {
  it('surfaces a problem/resolution pair that shares a subject', () => {
    const canonical = {
      profile: bareProfile({
        problems: [item('struggling with legacy routing')],
        initiatives: [item('migrated off legacy routing')],
      }),
    }
    const selected = selectEvidenceForObjective(canonical, 'service_opportunity', { terms: ['legacy', 'routing'] }, 12)
    const contradictions = findEvidenceContradictions(selected)

    expect(contradictions).toHaveLength(1)
    expect(contradictions[0].a).toBe(selected.find((i) => i.kind === 'problem')!.ref)
    expect(contradictions[0].b).toBe(selected.find((i) => i.kind === 'initiative')!.ref)
    expect(contradictions[0].subject).toBe('legacy')
  })

  it('does not flag two consistent items', () => {
    const canonical = {
      profile: bareProfile({
        problems: [item('struggling with legacy routing')],
        initiatives: [item('hiring platform engineers')],
      }),
    }
    const selected = selectEvidenceForObjective(canonical, 'service_opportunity', {}, 12)
    expect(findEvidenceContradictions(selected)).toEqual([])
  })
})

describe('compileCommunicationBrief — facts vs hypotheses', () => {
  function briefInput(canonical: unknown): CommunicationBriefInput {
    return {
      leadId: 'lead-1',
      lead: {
        company: 'FreightStack',
        contactName: 'Dana Reyes',
        contactTitle: 'Head of Engineering',
        status: 'new',
        tags: ['kafka'],
        ownerRepId: 'rep-42',
        canonicalIntelligence: canonical,
      },
      extracted: {
        name: 'Dana Reyes',
        title: 'Head of Engineering',
        signalType: 7,
        signalEvidence: 'rebuilding the dispatch migration pipeline',
        tags: [],
      },
      score: { verdict: 'send', total: 10, breakdown: [] },
      type: 'dm',
      plays: [],
      facts: [],
      styleCard: null,
      profile: {
        id: 'p1',
        repId: 'rep-42',
        displayName: 'Fizza',
        label: 'Fizza',
        platform: 'linkedin',
        technologies: ['kafka'],
        primarySkills: ['kafka'],
        industries: [],
        serviceCapabilities: [],
      },
      strategy: {
        leadContext: 'Company: FreightStack. Commercial objective: service_opportunity (Service opportunity)',
        messageJob: 'CONFIRM_RELEVANCE',
        allowedNow: ['rebuilding the dispatch migration pipeline'],
        neverClaim: [],
      },
    } as unknown as CommunicationBriefInput
  }

  it('separates source-backed facts from inferred commercial hypotheses', () => {
    const canonical = {
      profile: bareProfile({
        problems: [item('struggling with legacy routing')],
        recentPosts: [item('FreightStack is hiring platform engineers.', { line: null, uncertainty: 'MEDIUM' })],
      }),
    }
    const brief = compileCommunicationBrief(briefInput(canonical))

    expect(brief.facts.map((i) => i.kind)).toEqual(['problem'])
    expect(brief.hypotheses.map((i) => i.kind)).toEqual(['recent_post'])
    expect(brief.evidence).toHaveLength(2)

    const rendered = buildCommunicationBrief(briefInput(canonical))
    expect(rendered).toContain('Source-backed facts:')
    expect(rendered).toContain('Commercial hypotheses (no source):')
    expect(rendered).toContain('EV-problem-')
    expect(rendered).toContain('EV-recent_post-')
  })

  it('renders a contradiction line when two selected items conflict', () => {
    const canonical = {
      profile: bareProfile({
        problems: [item('struggling with legacy routing')],
        initiatives: [item('migrated off legacy routing')],
      }),
    }
    const rendered = buildCommunicationBrief(briefInput(canonical))
    expect(rendered).toContain('Contradictions:')
    expect(rendered).toMatch(/EV-[a-z_]+-[0-9a-f]{8} vs EV-[a-z_]+-[0-9a-f]{8} on "legacy"/)
  })
})

describe('buildCommunicationBrief — token ceiling', () => {
  function richInput(): CommunicationBriefInput {
    const canonical = {
      profile: profile({
        problems: [
          item('struggling with legacy routing'),
          item('manual dispatch scheduling'),
        ],
        initiatives: [item('rebuilding the dispatch migration pipeline')],
        recentPosts: [item('FreightStack is hiring platform engineers.', { line: null, uncertainty: 'MEDIUM', ageDays: 5 })],
        achievements: [item('raised a series B')],
      }),
    }
    return {
      leadId: 'lead-1',
      lead: {
        company: 'FreightStack',
        contactName: 'Dana Reyes',
        contactTitle: 'Head of Engineering',
        status: 'new',
        tags: ['kafka', 'terraform'],
        ownerRepId: 'rep-42',
        canonicalIntelligence: canonical,
      },
      extracted: {
        name: 'Dana Reyes',
        title: 'Head of Engineering',
        signalType: 7,
        signalEvidence: 'rebuilding the dispatch migration pipeline and struggling with legacy routing across Kafka and Terraform',
        tags: ['kafka', 'terraform'],
      },
      score: { verdict: 'send', total: 10, breakdown: [] },
      type: 'dm',
      plays: [],
      facts: [],
      styleCard: null,
      history: [
        { direction: 'outbound', sentText: 'Hi Dana, noticed the dispatch pipeline work.', sentAt: '2026-01-01T10:00:00Z' },
        { direction: 'inbound', sentText: 'We are rebuilding the dispatch pipeline and struggling with legacy routing. What have you built?', sentAt: '2026-01-02T10:00:00Z', threadStatus: 'VERIFIED' },
      ],
      profile: {
        id: 'p1',
        repId: 'rep-42',
        displayName: 'Fizza',
        label: 'Fizza',
        platform: 'linkedin',
        technologies: ['kafka', 'terraform', 'postgresql'],
        primarySkills: ['kafka', 'terraform'],
        industries: ['freight'],
        serviceCapabilities: ['data pipelines'],
      },
      matchedProof: {
        id: 'proof-1',
        organizationId: 'org-1',
        profileId: 'p1',
        clientNamed: false,
        clientName: null,
        permissionOnFile: false,
        projectSummary: 'Rebuilt a dispatch migration pipeline for a freight operator',
        reviewQuote: null,
        tags: ['kafka'],
        createdAt: '2026-01-01',
      },
      matchedProofCards: [{
        proofCard: { capability: 'Dispatch pipeline rebuild', forbiddenClaims: ['claimed a 10x speedup'] },
        relevanceScore: 5,
        matchingTags: ['kafka'],
        safeClaim: 'Rebuilt a dispatch migration pipeline',
      }],
      strategy: {
        leadContext: 'Company: FreightStack. Commercial objective: service_opportunity (Service opportunity)',
        messageJob: 'CONFIRM_RELEVANCE',
        probableNeed: 'rebuilding the dispatch migration pipeline',
        allowedNow: ['rebuilding the dispatch migration pipeline'],
        neverClaim: ['their budget'],
        contact: { messageRecommended: true },
      },
    } as unknown as CommunicationBriefInput
  }

  it('stays within the 400-token budget on a rich input', () => {
    const rendered = buildCommunicationBrief(richInput())
    expect(estimateBriefTokens(rendered)).toBeLessThanOrEqual(BRIEF_TOKEN_BUDGET)
    expect(rendered.length).toBeLessThan(1600)
  })

  it('is a pure function of the input', () => {
    const input = richInput()
    expect(buildCommunicationBrief(input)).toBe(buildCommunicationBrief(input))
  })
})

describe('knowledge supersession and approved-knowledge claimability', () => {
  const now = new Date('2026-12-10T00:00:00.000Z')
  const row = (overrides: Record<string, unknown> = {}) => ({
    key: 'a',
    category: 'capability' as const,
    title: 'A',
    body: 'Body A',
    source: null,
    status: 'published' as const,
    expires_at: null,
    version: 1,
    ...overrides,
  })

  it('reports keys whose older published version was replaced', () => {
    const block = projectKnowledgeVersionBlock([
      row({ key: 'a', body: 'old', version: 1 }),
      row({ key: 'a', body: 'new', version: 2 }),
      row({ key: 'b', body: 'only', version: 1 }),
    ], now)

    expect(block.supersededKeys).toEqual(['a'])
    expect(block.entries.map((e) => e.key)).toEqual(['a', 'b'])
  })

  it('marks each proof line verified or unverified', () => {
    const evidence = {
      proofCards: [{
        id: 'pc1', organizationId: 'o1', profileId: 'p1', capability: 'Dispatch pipeline rebuild',
        strength: 'strong', safeClaim: 'Rebuilt a dispatch migration pipeline.',
        sourceType: 'client_work', sourceReference: 'https://example.com/work',
        tags: ['kafka'], verified: true, forbiddenClaims: [], createdAt: '2024-01-01', updatedAt: '2024-01-01',
      }],
      proofItems: [], portfolioProjects: [], experience: [], reviews: [], claims: [],
    }
    const target = { channel: 'upwork' as const, title: 'Dispatch pipeline rebuild', requiredSkills: ['kafka'] }
    const context = {
      rankedProof: rankGenerationProof(evidence, target),
      knowledge: null,
    } as unknown as Parameters<typeof formatEvidenceBlock>[0]

    const block = formatEvidenceBlock(context)
    expect(block).toContain('[verified]')
    expect(block).not.toContain('[unverified')
  })

  it('makes approved knowledge claimable and its numbers allowed', () => {
    const knowledge: GenerationKnowledge = {
      version: 'kv-1',
      entries: [{
        key: 'capability:dispatch',
        category: 'capability',
        title: 'Dispatch pipelines',
        body: 'We rebuild dispatch pipelines in 6 weeks.',
        source: null,
      }],
    }
    const context = {
      knowledge,
      evidence: { proofCards: [], proofItems: [], portfolioProjects: [], experience: [], reviews: [], claims: [] },
      profile: { displayName: 'Hassan', title: null, summary: null, headline: null, positioning: null, skills: [], technologies: [], industries: [], serviceCapabilities: [], yearsExperience: null },
      target: { title: null, description: null, budget: null, timeline: null },
    }
    expect(toClaimableText(context as never)).toContain('We rebuild dispatch pipelines in 6 weeks.')
    expect(toAllowedNumbers(context as never).has('6')).toBe(true)
  })
})
