import { describe, expect, it } from 'vitest'
import type { ProfileEvidence } from '@/lib/generation/sales-context'
import { companyKey } from '@/lib/leads/normalize'
import {
  approvedEvidenceRefs,
  filterApprovedEvidence,
  planCoachingTask,
  planDossierProposal,
  planHumanFeedbackMemory,
  planOpportunityToLead,
  planStudioBrief,
  planWonHandoff,
  type DossierTarget,
  type OpportunityDossier,
  type PortfolioSeed,
  type RecurringProblem,
  type WonLead,
} from '@/lib/execution/workflows'

function evidence(overrides: Partial<ProfileEvidence> = {}): ProfileEvidence {
  return {
    proofCards: [],
    proofItems: [],
    portfolioProjects: [],
    experience: [],
    reviews: [],
    claims: [],
    ...overrides,
  }
}

function dossier(overrides: Partial<OpportunityDossier> = {}): OpportunityDossier {
  return {
    id: 'prospect-1',
    company: 'Acme Inc',
    contactName: 'Dana Reyes',
    score: 82,
    verdict: 'STRONG',
    ...overrides,
  }
}

describe('planOpportunityToLead', () => {
  it('reuses the canonical lead id when the prospect was already converted', () => {
    const plan = planOpportunityToLead(dossier({ convertedLeadId: 'lead-canonical-1' }), { id: 'rep-1' })

    expect(plan.action).toBe('reuse')
    expect(plan.canonicalLeadId).toBe('lead-canonical-1')
    expect(plan.assigneeRepId).toBe('rep-1')
    expect(plan.dedupeKey).toBe(companyKey('Acme Inc'))
    expect(plan.taskTitle).toContain('Work Acme Inc')
  })

  it('never plans a second lead when converted_lead_id is set', () => {
    const converted = planOpportunityToLead(dossier({ convertedLeadId: 'lead-canonical-1' }), { id: 'rep-1' })
    const fresh = planOpportunityToLead(dossier({ convertedLeadId: null }), { id: 'rep-1' })

    expect(converted.action).not.toBe('create')
    expect(converted.canonicalLeadId).toBeTruthy()
    expect(fresh.action).toBe('create')
    expect(fresh.canonicalLeadId).toBeNull()
  })

  it('carries the dossier proof refs without inventing any', () => {
    const plan = planOpportunityToLead(dossier({ proofRefs: ['proof-1'] }), { id: 'rep-1' })
    expect(plan.proposalProofRefs).toEqual(['proof-1'])
  })

  it('uses the canonical dossier dedupe key when one is present', () => {
    const plan = planOpportunityToLead(dossier({ dedupeKey: 'acme::job-7' }), { id: 'rep-1' })
    expect(plan.dedupeKey).toBe('acme::job-7')
  })
})

describe('planDossierProposal', () => {
  const target: DossierTarget = {
    id: 'lead-1',
    channel: 'linkedin',
    company: 'Acme Inc',
    contactName: 'Dana Reyes',
    title: 'Head of Platform',
    requiredSkills: ['nodejs'],
    tags: ['nodejs'],
  }
  const profile = { id: 'profile-1', displayName: 'Sam Ali', title: 'Senior Engineer', skills: ['nodejs'] }

  it('contains only approved evidence refs', () => {
    const refs = approvedEvidenceRefs(
      evidence({
        proofCards: [
          { id: 'card-approved', organizationId: 'o', profileId: 'profile-1', capability: 'Node', strength: 'strong', safeClaim: 'Built it', sourceType: 'approved_fact', sourceReference: null, tags: [], verified: true, forbiddenClaims: [], createdAt: '', updatedAt: '' },
          { id: 'card-unverified', organizationId: 'o', profileId: 'profile-1', capability: 'Rust', strength: 'weak', safeClaim: 'Claim', sourceType: 'cv', sourceReference: null, tags: [], verified: false, forbiddenClaims: [], createdAt: '', updatedAt: '' },
        ],
        proofItems: [
          { id: 'item-permitted', organizationId: 'o', profileId: 'profile-1', clientNamed: true, clientName: 'Acme', permissionOnFile: true, projectSummary: 'Rolled out Node.', reviewQuote: null, tags: [], createdAt: '' },
          { id: 'item-private', organizationId: 'o', profileId: 'profile-1', clientNamed: false, clientName: null, permissionOnFile: false, projectSummary: 'Secret work.', reviewQuote: null, tags: [], createdAt: '' },
        ],
        portfolioProjects: [
          { id: 'project-outcome', title: 'Platform', role: 'Lead', description: 'Rebuild', technologies: ['nodejs'], clientCompany: 'Acme', outcome: 'Cut latency 40%' },
          { id: 'project-no-outcome', title: 'Side project', role: 'Dev', description: 'Experiment', technologies: [], clientCompany: null, outcome: null },
        ],
        reviews: [
          { id: 'review-safe', text: 'Great', reviewerName: 'A', reviewerCompany: 'B', projectContext: null, safeForOutreach: true },
          { id: 'review-unsafe', text: 'Private', reviewerName: 'C', reviewerCompany: 'D', projectContext: null, safeForOutreach: false },
        ],
      }),
    )

    expect(refs.map((ref) => ref.id)).toEqual(['card-approved', 'item-permitted', 'project-outcome', 'review-safe'])
    expect(refs.every((ref) => ref.verified)).toBe(true)

    const payload = planDossierProposal(target, evidence({ proofCards: [], proofItems: [], portfolioProjects: [], reviews: [] }), profile)
    expect(payload.approvedOnly).toBe(true)
    expect(payload.target.channel).toBe('linkedin')
    expect(payload.target.company).toBe('Acme Inc')
  })

  it('filters the evidence block to approved facts only', () => {
    const filtered = filterApprovedEvidence(
      evidence({
        proofCards: [
          { id: 'card-approved', organizationId: 'o', profileId: 'profile-1', capability: 'Node', strength: 'strong', safeClaim: 'Built it', sourceType: 'approved_fact', sourceReference: null, tags: [], verified: true, forbiddenClaims: [], createdAt: '', updatedAt: '' },
        ],
        proofItems: [
          { id: 'item-private', organizationId: 'o', profileId: 'profile-1', clientNamed: false, clientName: null, permissionOnFile: false, projectSummary: 'Secret work.', reviewQuote: null, tags: [], createdAt: '' },
        ],
      }),
    )

    expect(filtered.proofCards).toHaveLength(1)
    expect(filtered.proofItems).toHaveLength(0)
  })
})

describe('planWonHandoff', () => {
  const wonLead: WonLead = { id: 'lead-1', company: 'Acme Inc', contactName: 'Dana', ownerRepId: 'rep-1', status: 'won', wonAt: null }
  const seed: PortfolioSeed = {
    profileId: 'profile-1',
    approvedProofRefs: [{ id: 'proof-1', kind: 'proof_item', claim: 'Delivered the migration.' }],
  }

  it('requires the won marker', () => {
    const notWon = planWonHandoff({ ...wonLead, status: 'replied', wonAt: null }, seed)
    expect(notWon.eligible).toBe(false)
    expect(notWon.portfolioProjectDraft).toBeNull()
    expect(notWon.reason).toMatch(/won/i)
  })

  it('accepts the conversation won_at marker even when status lags', () => {
    const plan = planWonHandoff({ ...wonLead, status: 'replied', wonAt: '2026-12-01T00:00:00.000Z' }, seed)
    expect(plan.eligible).toBe(true)
    expect(plan.handoffFacts.leadId).toBe('lead-1')
  })

  it('only drafts a portfolio project from approved proof facts', () => {
    const withoutSeed = planWonHandoff(wonLead, null)
    expect(withoutSeed.portfolioProjectDraft).toBeNull()

    const withoutApproved = planWonHandoff(wonLead, { profileId: 'profile-1', approvedProofRefs: [] })
    expect(withoutApproved.portfolioProjectDraft).toBeNull()

    const plan = planWonHandoff(wonLead, seed)
    expect(plan.portfolioProjectDraft?.profileId).toBe('profile-1')
    expect(plan.portfolioProjectDraft?.proofRefs).toEqual(['proof-1'])
    expect(plan.portfolioProjectDraft?.description).toContain('Delivered the migration.')
    expect(plan.portfolioProjectDraft?.sourceKind).toBe('manual')
  })
})

describe('planStudioBrief', () => {
  it('carries canonical problem ids into the brief evidence', () => {
    const problems: RecurringProblem[] = [
      { id: 'opp-1', title: 'Teams rebuild the same billing flow', observation: 'Recurring billing question', audienceSegment: 'Founders' },
      { id: 'opp-2', title: 'Billing reconciliation churn', observation: 'Same root cause', audienceSegment: 'Ops leads' },
    ]
    const brief = planStudioBrief(problems)

    expect(brief.sourceProblemIds).toEqual(['opp-1', 'opp-2'])
    expect(brief.evidenceRefs).toContain('opp-1')
    expect(brief.targetPersonas).toEqual(['Founders', 'Ops leads'])
    expect(brief.contentJob).toBe('teach')
  })
})

describe('planCoachingTask', () => {
  it('dedupes by rep + weak-day set, independent of input order or repeats', () => {
    const a = planCoachingTask([3, 1, 3, 2])
    const b = planCoachingTask([1, 2, 3])

    expect(a.dedupeKey).toBe(b.dedupeKey)
    expect(a.weakDays).toEqual([1, 2, 3])
    expect(a.kind).toBe('REVIEW')
    expect(planCoachingTask([1, 2, 4]).dedupeKey).not.toBe(a.dedupeKey)
  })
})

describe('planHumanFeedbackMemory', () => {
  it('keeps the human words and defaults to an editable memory type', () => {
    const plan = planHumanFeedbackMemory({ repId: 'rep-1', content: '  Shorten the opener  ', outcome: 'negative', leadId: 'lead-1' })
    expect(plan.memoryType).toBe('edit_pattern')
    expect(plan.content).toBe('Shorten the opener')
    expect(plan.leadId).toBe('lead-1')
    expect(plan.outcome).toBe('negative')
  })
})
