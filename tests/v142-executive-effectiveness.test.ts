/**
 * V14.2 executive effectiveness.
 *
 * Proves the operational measurements read canonical records, separate observed
 * results from estimates, drill into source records, and mark missing tracking
 * instead of inventing a zero.
 */
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import { createFakeSupabase } from './helpers/fake-supabase'
import {
  buildExecutiveEffectiveness,
  type ExecutiveEffectivenessInput,
} from '@/lib/executive/effectiveness'
import { buildExecutiveBrief, type ExecutiveBriefInput } from '@/lib/executive/brief'
import { loadExecutiveBriefData } from '@/lib/executive/loader'
import type { FunnelEvidence } from '@/lib/sales/funnel'

const NOW = Date.parse('2026-12-11T12:00:00.000Z')
const START = Date.parse('2026-11-11T12:00:00.000Z')
const IN = '2026-12-01T00:00:00.000Z'
const ORG = 'org-a'
const REP = 'rep-a'

function asClient(fake: ReturnType<typeof createFakeSupabase>): DbClient {
  return fake.client as unknown as DbClient
}

function emptyInput(overrides: Partial<ExecutiveEffectivenessInput> = {}): ExecutiveEffectivenessInput {
  return {
    windowStartMs: START,
    windowEndMs: NOW,
    nowMs: NOW,
    funnelEvidence: null,
    openActionable: { upworkJobs: 0, dossiers: 0, qualifiedLeads: 0 },
    outcomes: [],
    actionEvents: [],
    accountability: [],
    reps: [],
    drafts: [],
    aiTraces: [],
    feedback: [],
    coachingTasks: [],
    upwork: { jobsSaved: 0, connectsSpent: 0, qualifiedJobs: 0, outcomes: { applied: 0, interview: 0, won: 0, lost: 0 } },
    health: {},
    ...overrides,
  }
}

function funnelEvidence(overrides: Partial<FunnelEvidence> = {}): FunnelEvidence {
  return {
    messages: [],
    leads: [],
    outcomes: [],
    conversations: [],
    actionEvents: [],
    contracts: [],
    ...overrides,
  }
}

describe('missing tracking', () => {
  it('marks every effectiveness metric NOT_TRACKED when no authority was read', () => {
    const e = buildExecutiveEffectiveness(
      emptyInput({
        health: {
          effectiveness: 'unavailable',
          commitments: 'unavailable',
          communication: 'unavailable',
          aiCost: 'unavailable',
        },
      }),
    )
    expect(e.basis).toBe('NOT_TRACKED')
    expect(e.progression.qualifiedOpportunities).toBe('NOT_TRACKED')
    expect(e.progression.meetingsScheduled).toBe('NOT_TRACKED')
    expect(e.progression.meetingsCompleted).toBe('NOT_TRACKED')
    expect(e.progression.proposals).toBe('NOT_TRACKED')
    expect(e.progression.wonContracts).toBe('NOT_TRACKED')
    expect(e.progression.agreedValue).toBe('NOT_TRACKED')
    expect(e.progression.collectedRevenue).toBe('NOT_TRACKED')
    expect(e.progression.opportunitiesProgressed).toBe('NOT_TRACKED')
    expect(e.commitments.basis).toBe('NOT_TRACKED')
    expect(e.communication.basis).toBe('NOT_TRACKED')
    expect(e.cost.basis).toBe('NOT_TRACKED')
    expect(e.missingTracking).toEqual([
      'agreedValue',
      'collectedRevenue',
      'commercialProgression',
      'costPerQualified',
      'draftCorrections',
      'meetingsCompleted',
      'meetingsProposed',
      'opportunitiesProgressed',
      'overdueCommitments',
      'recurringCommunicationWeaknesses',
    ])
  })

  it('reports real zeros, not missing tracking, when a read succeeds with no rows', () => {
    const e = buildExecutiveEffectiveness(emptyInput())
    expect(e.commitments).toMatchObject({ overdue: 0, basis: 'RECORDED' })
    expect(e.communication).toMatchObject({ draftCorrections: 0, basis: 'RECORDED' })
    expect(e.progression.opportunitiesProgressed).toBe(0)
    expect(e.missingTracking).not.toContain('overdueCommitments')
    expect(e.missingTracking).not.toContain('draftCorrections')
  })

  it('does not present a missing funnel read as a real zero', () => {
    const e = buildExecutiveEffectiveness(emptyInput({ health: { effectiveness: 'unavailable' } }))
    expect(e.progression.qualifiedOpportunities).toBe('NOT_TRACKED')
    expect(e.progression.failurePoints).toEqual([])
    expect(e.missingTracking).toContain('commercialProgression')
  })
})

describe('commercial progression from canonical records', () => {
  it('counts qualified opportunities, meetings, proposals and won contracts separately', () => {
    const e = buildExecutiveEffectiveness(
      emptyInput({
        funnelEvidence: funnelEvidence({
          leads: [{ id: 'l1' }, { id: 'l2' }, { id: 'l3' }],
          outcomes: [
            { leadId: 'l1', stage: 'qualified_opportunity' },
            { leadId: 'l1', stage: 'meeting' },
            { leadId: 'l2', stage: 'qualified_opportunity' },
            { leadId: 'l3', stage: 'proposal' },
          ],
          conversations: [{ leadId: 'l1', stage: 'meeting' }],
          actionEvents: [{ leadId: 'l1', actionType: 'MEETING_BOOKED', executionStatus: 'sent' }],
          contracts: [
            { leadId: 'l3', status: 'won', contractValue: 5000, collectedValue: 2000 },
            { leadId: 'l4', status: 'written_off', contractValue: 9000, collectedValue: null },
          ],
        }),
      }),
    )

    expect(e.progression.qualifiedOpportunities).toBe(2)
    expect(e.progression.meetingsScheduled).toBe(1)
    expect(e.progression.proposals).toBe(1)
    expect(e.progression.wonContracts).toBe(1)
    expect(e.progression.agreedValue).toBe(5000)
    expect(e.progression.collectedRevenue).toBe(2000)
    // No MEETING_PROPOSED / MEETING_COMPLETED events in this fixture, but the
    // funnel now owns both metrics, so they are real zeros, not missing tracking.
    expect(e.progression.meetingsProposed).toBe(0)
    expect(e.progression.meetingsCompleted).toBe(0)
    expect(e.missingTracking).not.toContain('meetingsCompleted')
    expect(e.missingTracking).not.toContain('meetingsProposed')
    // Written-off contracts never inflate won or agreed value.
    expect(e.progression.agreedValue).not.toBe(14000)
  })

  it('identifies the largest recorded-stage drop-off', () => {
    const e = buildExecutiveEffectiveness(
      emptyInput({
        funnelEvidence: funnelEvidence({
          leads: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
          outcomes: [
            { leadId: 'a', stage: 'qualified_opportunity' },
            { leadId: 'b', stage: 'qualified_opportunity' },
            { leadId: 'c', stage: 'qualified_opportunity' },
            { leadId: 'a', stage: 'meeting' },
          ],
        }),
      }),
    )
    expect(e.progression.qualifiedOpportunities).toBe(3)
    expect(e.progression.meetingsScheduled).toBe(1)
    expect(e.progression.failurePoints[0]).toMatchObject({ from: 'Qualified', to: 'Meetings', count: 2 })
    expect(e.progression.failurePoints[0].note).toContain('not a cohort conversion')
  })

  it('counts distinct opportunities progressed in the window only', () => {
    const e = buildExecutiveEffectiveness(
      emptyInput({
        outcomes: [
          { leadId: 'l1', stage: 'qualified_opportunity', occurredAt: IN },
          { leadId: 'l2', stage: 'meeting', occurredAt: '2026-10-01T00:00:00.000Z' },
          { leadId: 'l1', stage: 'proposal', occurredAt: IN },
        ],
        actionEvents: [
          { leadId: 'l3', actionType: 'MEETING_BOOKED', executionStatus: 'sent', occurredAt: IN },
          { leadId: 'l4', actionType: 'CLIENT_WON', executionStatus: 'failed', occurredAt: IN },
          { leadId: 'l5', actionType: 'MEETING_BOOKED', executionStatus: 'sent', occurredAt: '2026-10-01T00:00:00.000Z' },
        ],
      }),
    )
    expect(e.progression.opportunitiesProgressed).toBe(2)
  })
})

describe('overdue commercial commitments', () => {
  it('reads daily accountability and links each row to the rep record', () => {
    const e = buildExecutiveEffectiveness(
      emptyInput({
        reps: [{ id: 'r1', name: 'Ahmad' }, { id: 'r2', name: 'Sara' }],
        accountability: [
          { repId: 'r1', activityType: 'dm', targetDate: '2026-12-01', targetCount: 10, completedCount: 4, status: 'missed' },
          { repId: 'r2', activityType: 'proposal', targetDate: '2026-12-05', targetCount: 2, completedCount: 0, status: 'on_track' },
          { repId: 'r1', activityType: 'followup', targetDate: '2026-12-10', targetCount: 5, completedCount: 5, status: 'completed' },
        ],
      }),
    )
    expect(e.commitments.basis).toBe('RECORDED')
    expect(e.commitments.overdue).toBe(2)
    expect(e.commitments.rows).toEqual([
      { repId: 'r1', repName: 'Ahmad', activityType: 'dm', targetDate: '2026-12-01', shortfall: 6, href: '/team/r1' },
      { repId: 'r2', repName: 'Sara', activityType: 'proposal', targetDate: '2026-12-05', shortfall: 2, href: '/team/r2' },
    ])
  })
})

describe('Upwork acquisition effectiveness', () => {
  it('derives conversion rates from recorded applications and connects', () => {
    const e = buildExecutiveEffectiveness(
      emptyInput({
        openActionable: { upworkJobs: 4, dossiers: 0, qualifiedLeads: 0 },
        upwork: { jobsSaved: 5, connectsSpent: 7, qualifiedJobs: 4, outcomes: { applied: 2, interview: 1, won: 1, lost: 0 } },
      }),
    )
    expect(e.upwork.basis).toBe('RECORDED')
    expect(e.upwork.qualifiedJobs).toBe(4)
    expect(e.upwork.applicationRate).toBe(50)
    expect(e.upwork.interviewRate).toBe(50)
    expect(e.upwork.winRate).toBe(50)
    expect(e.upwork.connectsSpent).toBe(7)
    expect(e.upwork.href).toBe('/upwork')
  })
})

describe('human draft corrections and recurring communication weaknesses', () => {
  it('counts human corrections and links recurring reasons to coaching', () => {
    const e = buildExecutiveEffectiveness(
      emptyInput({
        drafts: [
          { id: 'm1', direction: 'outbound', sendDisposition: 'SENT_UNCHANGED', sentAt: IN },
          { id: 'm2', direction: 'outbound', sendDisposition: 'LIGHT_EDIT', sentAt: IN },
          { id: 'm3', direction: 'outbound', sendDisposition: 'HEAVY_EDIT', sentAt: IN },
          { id: 'm4', direction: 'outbound', sendDisposition: null, sentAt: null },
        ],
        feedback: [
          { signalType: 'HUMAN_PREFERENCE', reason: 'Too generic' },
          { signalType: 'HUMAN_PREFERENCE', reason: 'too   generic' },
          { signalType: 'BUSINESS_OUTCOME', reason: 'ignored' },
        ],
        coachingTasks: [
          { kind: 'REVIEW', status: 'DONE' },
          { kind: 'REVIEW', status: 'OPEN' },
        ],
      }),
    )
    expect(e.communication.basis).toBe('RECORDED')
    expect(e.communication.draftCorrections).toBe(2)
    expect(e.communication.reviewedDrafts).toBe(3)
    expect(e.communication.draftCorrectionRate).toBeCloseTo(2 / 3)
    expect(e.communication.recurring).toEqual([{ reason: 'Too generic', count: 2, href: '/manager/feedback' }])
    expect(e.communication.coaching).toMatchObject({ tasks: 2, completed: 1, completionRate: 0.5, href: '/team/training' })
  })
})

describe('AI cost per qualified opportunity', () => {
  const qualifiedEvidence = funnelEvidence({
    leads: [{ id: 'l1' }, { id: 'l2' }, { id: 'l3' }, { id: 'l4' }],
    outcomes: [
      { leadId: 'l1', stage: 'qualified_opportunity' },
      { leadId: 'l2', stage: 'qualified_opportunity' },
      { leadId: 'l3', stage: 'qualified_opportunity' },
      { leadId: 'l4', stage: 'qualified_opportunity' },
    ],
  })

  it('labels a fully covered figure as an estimate, never actual revenue', () => {
    const e = buildExecutiveEffectiveness(
      emptyInput({ funnelEvidence: qualifiedEvidence, aiTraces: [{ estimatedCostUsd: 10 }, { estimatedCostUsd: 5 }] }),
    )
    expect(e.cost.totalCost).toBe(15)
    expect(e.cost.qualified).toBe(4)
    expect(e.cost.coverage).toBe(1)
    expect(e.cost.costPerQualified).toBe(3.75)
    expect(e.cost.basis).toBe('ESTIMATE')
    expect(e.cost.reason).toContain('invoices')
  })

  it('labels partial telemetry as a partial estimate', () => {
    const e = buildExecutiveEffectiveness(
      emptyInput({ funnelEvidence: qualifiedEvidence, aiTraces: [{ estimatedCostUsd: 4 }, { estimatedCostUsd: null }] }),
    )
    expect(e.cost.basis).toBe('PARTIAL_ESTIMATE')
    expect(e.cost.costPerQualified).toBe(1)
    expect(e.cost.reason).toContain('50%')
  })

  it('is NOT_TRACKED with no cost telemetry', () => {
    const e = buildExecutiveEffectiveness(emptyInput({ funnelEvidence: qualifiedEvidence, aiTraces: [] }))
    expect(e.cost.costPerQualified).toBe('NOT_TRACKED')
    expect(e.cost.basis).toBe('NOT_TRACKED')
    expect(e.missingTracking).toContain('costPerQualified')
  })

  it('is NOT_TRACKED when the qualified denominator is unknown', () => {
    const e = buildExecutiveEffectiveness(emptyInput({ funnelEvidence: null, aiTraces: [{ estimatedCostUsd: 5 }] }))
    expect(e.cost.costPerQualified).toBe('NOT_TRACKED')
    expect(e.cost.basis).toBe('NOT_TRACKED')
  })
})

describe('executive brief integration', () => {
  function briefInput(overrides: Partial<ExecutiveBriefInput> = {}): ExecutiveBriefInput {
    return {
      windowDays: 30,
      leads: [],
      conversations: [],
      upworkJobs: [],
      upworkApplications: [],
      tasks: [],
      reps: [],
      trainingRows: [],
      researchRuns: null,
      scoringFeedbackCount: null,
      ...overrides,
    }
  }

  it('exposes effectiveness from the brief and marks missing tracking when empty', () => {
    const brief = buildExecutiveBrief(briefInput(), NOW)
    // Empty tables read successfully: operational sections are real zeros while
    // the funnel-derived progression block has no authority.
    expect(brief.effectiveness.basis).toBe('PARTIAL')
    expect(brief.effectiveness.progression.meetingsCompleted).toBe('NOT_TRACKED')
    expect(brief.effectiveness.missingTracking).toContain('commercialProgression')
  })

  it('reads funnel + operational records through the loader and builds the section', async () => {
    const fake = createFakeSupabase({
      leads: [
        { id: 'l1', organization_id: ORG, company: 'Acme', source: 'linkedin', canonical_score: 80, status: 'replied', owner_rep_id: REP, created_at: IN },
      ],
      conversation_states: [{ lead_id: 'l1', organization_id: ORG, stage: 'meeting', last_sent_at: IN, last_reply_at: IN }],
      outcomes: [
        { lead_id: 'l1', organization_id: ORG, stage: 'qualified_opportunity', occurred_at: IN },
        { lead_id: 'l1', organization_id: ORG, stage: 'meeting', occurred_at: IN },
      ],
      action_events: [{ lead_id: 'l1', organization_id: ORG, action_type: 'MEETING_BOOKED', execution_status: 'sent', occurred_at: IN }],
      client_contracts: [{ id: 'cc1', lead_id: 'l1', organization_id: ORG, status: 'won', budget_earned: '5000', collected_amount: '2000' }],
      messages: [
        { id: 'm1', organization_id: ORG, lead_id: 'l1', direction: 'outbound', send_disposition: 'HEAVY_EDIT', sent_at: IN, created_at: IN },
      ],
      daily_accountability: [{ rep_id: REP, organization_id: ORG, activity_type: 'dm', target_date: '2026-12-01', target_count: 10, completed_count: 4, status: 'missed' }],
      ai_traces: [{ organization_id: ORG, estimated_cost_usd: '10', created_at: IN }],
      message_feedback: [
        { organization_id: ORG, signal_type: 'HUMAN_PREFERENCE', reason: 'Too generic', rep_id: REP, created_at: IN },
        { organization_id: ORG, signal_type: 'HUMAN_PREFERENCE', reason: 'Too generic', rep_id: REP, created_at: IN },
      ],
      assigned_tasks: [{ organization_id: ORG, kind: 'REVIEW', status: 'DONE', assignee_rep_id: REP }],
      reps: [{ id: REP, organization_id: ORG, name: 'Ahmad' }],
    })
    const input = await loadExecutiveBriefData(asClient(fake), ORG, 30, NOW)
    expect(input.outcomes).toHaveLength(2)
    expect(input.actionEvents).toHaveLength(1)
    expect(input.accountability).toHaveLength(1)
    expect(input.drafts).toHaveLength(1)
    expect(input.aiTraces?.[0]).toMatchObject({ estimatedCostUsd: 10 })
    expect(input.feedback).toHaveLength(2)
    expect(input.coachingTasks).toHaveLength(1)
    expect(input.funnelEvidence).not.toBeNull()

    const brief = buildExecutiveBrief(input, NOW)
    expect(brief.effectiveness.progression.meetingsScheduled).toBe(1)
    expect(brief.effectiveness.progression.wonContracts).toBe(1)
    expect(brief.effectiveness.progression.collectedRevenue).toBe(2000)
    expect(brief.effectiveness.commitments.overdue).toBe(1)
    expect(brief.effectiveness.cost.costPerQualified).toBe(10)
    expect(brief.effectiveness.cost.basis).toBe('ESTIMATE')
    expect(brief.effectiveness.communication.draftCorrections).toBe(1)
    expect(brief.effectiveness.communication.recurring[0].href).toBe('/manager/feedback')
  })

  it('marks effectiveness unavailable when the canonical funnel read fails', async () => {
    const fake = createFakeSupabase({}, { failOn: { table: 'outcomes', op: 'select' } })
    const input = await loadExecutiveBriefData(asClient(fake), ORG, 30, NOW)
    expect(input.health.effectiveness).toBe('unavailable')
    const brief = buildExecutiveBrief(input, NOW)
    expect(brief.effectiveness.progression.qualifiedOpportunities).toBe('NOT_TRACKED')
    expect(brief.effectiveness.missingTracking).toContain('commercialProgression')
  })

  it('marks AI cost unavailable independently of the rest of the section', async () => {
    const fake = createFakeSupabase({}, { failOn: { table: 'ai_traces', op: 'select' } })
    const input = await loadExecutiveBriefData(asClient(fake), ORG, 30, NOW)
    expect(input.health.aiCost).toBe('unavailable')
    const brief = buildExecutiveBrief(input, NOW)
    expect(brief.effectiveness.cost.basis).toBe('NOT_TRACKED')
    expect(brief.effectiveness.cost.reason).toContain('telemetry')
  })
})
