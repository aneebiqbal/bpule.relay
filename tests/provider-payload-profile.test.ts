/**
 * Live-AI grounding contract (provider-adapter level, deterministic).
 *
 * Live personalization stays BLOCKED without provider credits, so what can be
 * proven now is the request payload: the selected sender's APPROVED evidence
 * must be what reaches the model. These tests capture the exact profile and
 * evidence blocks the Upwork proposal prompt is built from and prove they
 * change with the selected profile — the property a live smoke test would
 * otherwise have to assert by reading a model response.
 */
import { describe, expect, it } from 'vitest'
import {
  buildSalesGenerationContext,
  formatEvidenceBlock,
  formatProfileBlock,
  type SalesGenerationContext,
} from '@/lib/generation/sales-context'
import type { Profile, ProofCard } from '@/lib/domain/types'

function profile(over: Partial<Profile>): Profile {
  return {
    id: 'p1',
    repId: 'r1',
    organizationId: 'o1',
    platform: 'upwork',
    label: 'Aneeb',
    profileUrl: null,
    headline: 'Senior Engineer',
    cvPath: null,
    createdAt: '2026-01-01T00:00:00Z',
    primarySkills: ['React', 'Node.js'],
    ...over,
  }
}

const CARD = (over: Partial<ProofCard>): ProofCard => ({
  id: 'pc1',
  organizationId: 'o1',
  profileId: 'p1',
  capability: 'Storefront rebuild',
  strength: 'strong',
  safeClaim: 'Built a React and Node storefront for a property SaaS',
  sourceType: 'client_work',
  tags: ['react', 'node'],
  verified: true,
  forbiddenClaims: [],
  createdAt: '2026-01-01T00:00:00Z',
  ...over,
})

const TARGET = {
  channel: 'upwork' as const,
  title: 'Rebuild our React storefront',
  description: 'React, Node and PostgreSQL. Budget approved.',
  requiredSkills: ['React', 'Node'],
  budget: '$5,000',
  timeline: null,
  screeningQuestions: [],
  applicationRequirements: [],
  tags: [],
}

function contextFor(p: Profile, cards: ProofCard[]): SalesGenerationContext {
  return buildSalesGenerationContext({
    profile: p,
    evidence: { proofCards: cards, proofItems: [], portfolioProjects: [], experience: [], reviews: [], claims: [] },
    voice: null,
    channel: 'upwork',
    target: TARGET,
    conversation: { priorMessages: [], alreadySentClaims: [] },
  })
}

describe('provider request grounding (live AI blocked)', () => {
  const aneeb = profile({ id: 'p-aneeb', label: 'Aneeb', primarySkills: ['React', 'Node.js', 'PostgreSQL'] })
  const fiza = profile({ id: 'p-fiza', label: 'Fiza', primarySkills: ['Python', 'Django', 'AWS'] })

  const aneebCards = [CARD({ id: 'pc-aneeb', profileId: 'p-aneeb', capability: 'React/Node delivery', safeClaim: 'React and Node tenant portal for a property SaaS', tags: ['react', 'node', 'postgresql'] })]
  const fizaCards = [CARD({ id: 'pc-fiza', profileId: 'p-fiza', capability: 'Django platform', safeClaim: 'Django and AWS lending platform', tags: ['python', 'django', 'aws'] })]

  it('the profile block carries the selected sender’s approved skills', () => {
    const aneebBlock = formatProfileBlock(contextFor(aneeb, []))
    const fizaBlock = formatProfileBlock(contextFor(fiza, []))
    expect(aneebBlock).not.toBe(fizaBlock)
    expect(aneebBlock).toMatch(/react|node|postgresql/i)
    expect(fizaBlock).toMatch(/python|django|aws/i)
    expect(aneebBlock).not.toMatch(/python|django/i)
  })

  it('the evidence block carries the selected sender’s approved proof', () => {
    const aneebBlock = formatEvidenceBlock(contextFor(aneeb, aneebCards))
    const fizaBlock = formatEvidenceBlock(contextFor(fiza, fizaCards))
    expect(aneebBlock).toMatch(/property saas/i)
    expect(fizaBlock).toMatch(/lending platform/i)
    expect(aneebBlock).not.toMatch(/lending platform/i)
  })

  it('switching profiles changes the grounding material end to end', () => {
    const aneebCtx = contextFor(aneeb, aneebCards)
    const fizaCtx = contextFor(fiza, fizaCards)
    const aneebPrompt = `${formatProfileBlock(aneebCtx)}\n${formatEvidenceBlock(aneebCtx)}\n${formatTargetBlock(aneebCtx)}`
    const fizaPrompt = `${formatProfileBlock(fizaCtx)}\n${formatEvidenceBlock(fizaCtx)}\n${formatTargetBlock(fizaCtx)}`
    expect(aneebPrompt).not.toBe(fizaPrompt)
  })

  it('a profile with no approved proof contributes no evidence (nothing fabricated)', () => {
    const empty = formatEvidenceBlock(contextFor(aneeb, []))
    const populated = formatEvidenceBlock(contextFor(aneeb, aneebCards))
    expect(populated).toMatch(/property saas/i)
    expect(empty).not.toMatch(/property saas/i)
    // No proof card, no invented capability line.
    expect(empty).not.toMatch(/technologies:/i)
  })
})

// Local import kept at the bottom so the test reads top-down.
import { formatTargetBlock } from '@/lib/generation/sales-context'
