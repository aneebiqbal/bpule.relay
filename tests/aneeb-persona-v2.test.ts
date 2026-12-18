/**
 * ANEEB-UPWORK-V2.0 — locked persona validation.
 *
 * The approved persona is data, so the checks are behavioural: representative
 * AI engineering jobs must rank as eligible, the deprioritized work must not,
 * and the generation context must carry the approved positioning and portfolio
 * without inheriting Web3 or generic web-development claims.
 */
import { describe, expect, it } from 'vitest'
import { rankSendersForLead, type SenderProfile } from '@/lib/relay/sender-routing-engine'
import { assembleAiContext } from '@/lib/profile-intelligence/ai-context'
import { ANEEB_UPWORK_PERSONA, ANEEB_UPWORK_PERSONA_VERSION } from '@/lib/upwork-os/persona-versions'

function aneebSender(): SenderProfile {
  return {
    id: 'aneeb-upwork',
    name: ANEEB_UPWORK_PERSONA.name,
    role: ANEEB_UPWORK_PERSONA.role,
    platform: 'upwork',
    channels: ['upwork'],
    skills: [
      ...ANEEB_UPWORK_PERSONA.primarySkills,
      ...ANEEB_UPWORK_PERSONA.secondarySkills,
      ...ANEEB_UPWORK_PERSONA.technologies,
    ],
    industries: [...ANEEB_UPWORK_PERSONA.industries],
    proof: ANEEB_UPWORK_PERSONA.portfolio.map((project) => ({
      text: `${project.name}: ${project.contribution}`,
      tags: [...project.skills, ...project.technologies],
      strong: true,
      verified: true,
    })),
    holders: [],
    accessibleToRep: true,
    knowledgeReady: true,
  }
}

function rank(capabilities: string[]) {
  return rankSendersForLead(
    {
      capabilities,
      industries: [],
      buyerRequestProbability: 0.9,
      fitLevel: 'STRONG',
      rawTerms: capabilities,
      channel: 'upwork',
    },
    [aneebSender()],
    null,
  ).rankings[0]
}

describe('ANEEB-UPWORK-V2.0 — job matching', () => {
  it('locks the version stamp', () => {
    expect(ANEEB_UPWORK_PERSONA_VERSION).toBe('ANEEB-UPWORK-V2.0')
    expect(ANEEB_UPWORK_PERSONA.version).toBe(ANEEB_UPWORK_PERSONA_VERSION)
  })

  const approved: Array<[string, string[]]> = [
    ['AI agent development', ['AI agents', 'agentic systems', 'LLM applications', 'tool use']],
    ['RAG and knowledge retrieval', ['RAG', 'knowledge retrieval', 'vector search']],
    ['Local LLM deployment', ['local LLM', 'Ollama', 'MLX', 'inference optimization']],
    ['Inference optimization', ['inference optimization']],
    ['Agentic workflows', ['agentic workflows', 'workflow automation', 'LLM applications']],
  ]

  for (const [name, capabilities] of approved) {
    it(`is eligible for ${name}`, () => {
      const row = rank(capabilities)
      expect(row.eligible).toBe(true)
      expect(row.suitability).toBeGreaterThanOrEqual(50)
    })
  }

  const deprioritized: Array<[string, string[]]> = [
    ['generic WordPress development', ['WordPress', 'PHP', 'Elementor', 'CSS']],
    ['unrelated Web3 work', ['Solidity', 'Web3', 'smart contracts', 'DeFi']],
    ['basic mobile applications', ['Android', 'iOS', 'basic mobile app']],
    ['simple no-code automation', ['Zapier', 'no-code', 'basic automation']],
  ]

  for (const [name, capabilities] of deprioritized) {
    it(`is not eligible for ${name}`, () => {
      const row = rank(capabilities)
      expect(row.eligible).toBe(false)
      expect(row.suitability).toBeLessThanOrEqual(20)
    })
  }
})

describe('ANEEB-UPWORK-V2.0 — generation context', () => {
  it('carries the approved positioning and portfolio, and excludes Web3', () => {
    const persona = ANEEB_UPWORK_PERSONA
    const context = assembleAiContext({
      profile: {
        displayName: 'Aneeb',
        currentRole: persona.role,
        professionalSummary: persona.positioning,
        positioning: persona.positioning,
        serviceCapabilities: persona.serviceCapabilities,
        primarySkills: persona.primarySkills,
        secondarySkills: persona.secondarySkills,
        technologies: persona.technologies,
        industries: persona.industries,
        differentiators: persona.differentiators,
      } as never,
      evidence: {
        proofCards: persona.portfolio.map((project) => ({
          id: project.name,
          organizationId: 'org',
          profileId: 'profile',
          capability: project.name,
          strength: 'strong' as const,
          safeClaim: project.contribution,
          sourceType: 'approved_fact' as const,
          sourceReference: null,
          tags: [...project.skills, ...project.technologies],
          verified: true,
          forbiddenClaims: [],
          createdAt: '',
          updatedAt: '',
        })),
        portfolioProjects: persona.portfolio.map((project) => ({
          id: project.name,
          title: project.name,
          role: persona.role,
          description: project.contribution,
          technologies: project.technologies,
          clientCompany: null,
          outcome: null,
          startDate: null,
          endDate: null,
        })),
      },
    })

    expect(context.capabilities).toContain('AI agents')
    expect(context.capabilities).toContain('RAG')
    expect(context.identitySummary).toContain('AI product engineer')
    expect(context.technologies).not.toContain('Web3')
    expect(context.technologies).not.toContain('WordPress')
    // Verified portfolio is the proposal evidence: at least one approved project
    // must be referenced, not a generic claim.
    expect(context.strongestProof.join(' ')).toMatch(
      /Local-first AI creator intelligence platform|Agentic business operating system|AI healthcare platform|Enterprise identity verification|Enterprise logistics/,
    )
    expect(context.prohibitedClaims.length).toBeGreaterThan(0)
  })

  it('locks the approved catalog pricing', () => {
    expect(ANEEB_UPWORK_PERSONA.catalog).toEqual([
      { category: 'AI Agents & LLM Applications', starter: 450, standard: 1500, advanced: 4000 },
      { category: 'RAG & AI Knowledge Systems', starter: 350, standard: 1200, advanced: 3000 },
      { category: 'Local LLM Deployment', starter: 250, standard: 750, advanced: 2000 },
    ])
  })
})
