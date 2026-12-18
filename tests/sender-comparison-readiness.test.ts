/**
 * BUG-53 — no artificial 100% match caused by missing competitors.
 *
 * The routing score is an unbounded additive point total capped at 100. With one
 * knowledgeable profile and no comparable alternatives, that profile read as a
 * flat "100% match". The engine's order is unchanged; `comparisonReady` tells
 * the surfaces to say the comparison is incomplete.
 */
import { describe, expect, it } from 'vitest'
import { rankSendersForLead, type SenderProfile } from '@/lib/relay/sender-routing-engine'

const SKILLS = ['react', 'node', 'postgresql', 'aws', 'typescript', 'graphql', 'docker', 'kubernetes']

function sender(over: Partial<SenderProfile>): SenderProfile {
  return {
    id: 's1',
    personId: 'p1',
    name: 'Aneeb',
    role: null,
    platform: 'linkedin',
    channels: ['linkedin'],
    skills: SKILLS,
    industries: [],
    proof: [],
    holders: [],
    accessibleToRep: true,
    knowledgeReady: true,
    ...over,
  }
}

const lead = {
  capabilities: SKILLS,
  industries: [],
  buyerRequestProbability: 0.5,
  fitLevel: 'STRONG',
  rawTerms: ['Senior', 'React', 'Engineer', 'Acme'],
  platform: 'linkedin',
}

describe('comparison readiness (BUG-53)', () => {
  it('is false when only one candidate carries knowledge', () => {
    const result = rankSendersForLead(lead, [
      sender({ id: 'ready', knowledgeReady: true }),
      sender({ id: 'empty', name: 'Fiza', skills: [], knowledgeReady: false }),
    ])
    // The engine order is unchanged — the ready profile still ranks first.
    expect(result.rankings[0]?.senderId).toBe('ready')
    expect(result.comparisonReady).toBe(false)
  })

  it('is true when at least two candidates are comparable', () => {
    const result = rankSendersForLead(lead, [
      sender({ id: 'a', knowledgeReady: true }),
      sender({ id: 'b', name: 'Fiza', knowledgeReady: true }),
    ])
    expect(result.comparisonReady).toBe(true)
  })

  it('is false for an empty candidate set', () => {
    expect(rankSendersForLead(lead, []).comparisonReady).toBe(false)
  })
})
