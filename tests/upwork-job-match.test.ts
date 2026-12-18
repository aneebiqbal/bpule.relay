/**
 * Upwork opportunity → developer match.
 *
 * The job score and the profile match are independent: the job score must not
 * change when a different developer is ranked, and the best developer is the
 * one whose proof/skills overlap the job's requirements.
 */
import { describe, expect, it } from 'vitest'
import { matchUpworkJob } from '@/lib/upwork/match'
import type { UpworkJob } from '@/lib/domain/types'
import type { SenderProfile } from '@/lib/relay/sender-routing-engine'

function job(over: Partial<UpworkJob> = {}): UpworkJob {
  return {
    id: 'job-1',
    organizationId: 'org-1',
    ownerRepId: 'rep-1',
    title: 'Build a React dashboard',
    description: 'We need a React + TypeScript dashboard with charts. Budget $4,000.',
    budgetMin: 4000,
    budgetMax: 4000,
    hourlyRateMin: null,
    hourlyRateMax: null,
    proposalCount: 5,
    connectsCost: 0,
    requiredSkills: ['react', 'typescript'],
    urgencySignal: null,
    score: null,
    verdict: null,
    status: 'SAVED',
    extractedFields: null,
    rawInput: 'Build a React dashboard. We need a React + TypeScript dashboard with charts. Budget $4,000.',
    tags: [],
    screeningQuestions: [],
    applicationRequirements: [],
    engagementType: null,
    weeklyHours: null,
    duration: null,
    experienceLevel: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...over,
  }
}

function sender(over: Partial<SenderProfile>): SenderProfile {
  return {
    id: 'p1',
    name: 'Aneeb',
    role: 'Developer',
    platform: 'upwork',
    channels: ['upwork'],
    skills: ['react', 'typescript'],
    industries: [],
    proof: [{ text: 'Built a React dashboard', tags: ['react'], strong: true, verified: true }],
    holders: [],
    accessibleToRep: true,
    knowledgeReady: true,
    ...over,
  }
}

describe('matchUpworkJob', () => {
  it('ranks the developer whose skills overlap the job first', () => {
    const result = matchUpworkJob(
      job(),
      [
        sender({ id: 'p-react', name: 'Aneeb', skills: ['react', 'typescript'] }),
        sender({ id: 'p-mobile', name: 'Zaira', skills: ['flutter'], proof: [] }),
      ],
      new Set(['p-react', 'p-mobile']),
    )
    expect(result.matches[0].profileId).toBe('p-react')
    expect(result.bestProfileId).toBe('p-react')
    expect(result.score.score).toBeGreaterThan(0)
    expect(result.score.qualification).not.toBe('SKIP')
  })

  it('keeps the job score independent of the ranked developer', () => {
    const alone = matchUpworkJob(job(), [sender({ id: 'p-react' })], new Set(['p-react']))
    const pair = matchUpworkJob(
      job(),
      [sender({ id: 'p-react' }), sender({ id: 'p-mobile', skills: ['flutter'], proof: [] })],
      new Set(['p-react', 'p-mobile']),
    )
    expect(pair.score.score).toBe(alone.score.score)
  })

  it('flags an incomplete comparison when only one candidate has knowledge', () => {
    const result = matchUpworkJob(
      job(),
      [sender({ id: 'p-react' }), sender({ id: 'p-empty', skills: [], proof: [], knowledgeReady: false })],
      new Set(['p-react', 'p-empty']),
    )
    expect(result.comparisonReady).toBe(false)
  })
})
