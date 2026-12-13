import { describe, it, expect } from 'vitest'
import {
  draftApprovalMetrics,
  costPerQualifiedOpportunity,
  conversationsNeedingAttention,
  pendingReviewDrafts,
  capabilityInterest,
} from '@/lib/revenue-intelligence/executive-metrics'
import { generateInsights } from '@/lib/revenue-intelligence/insights'

describe('Draft approval and human edit rate', () => {
  const messages = [
    { sendDisposition: 'SENT_UNCHANGED', sentAt: '2026-12-01' },
    { sendDisposition: 'LIGHT_EDIT', sentAt: '2026-12-01' },
    { sendDisposition: 'HEAVY_EDIT', sentAt: '2026-12-01' },
    { sendDisposition: 'REJECTED', sentAt: null },
    { sendDisposition: null, sentAt: null }, // generated only, never reviewed
  ]

  it('computes rates over reviewed drafts only', () => {
    const metrics = draftApprovalMetrics(messages)
    expect(metrics.total).toBe(5)
    expect(metrics.generatedOnly).toBe(1)
    expect(metrics.reviewed).toBe(4)
    expect(metrics.approved).toBe(3)
    expect(metrics.edited).toBe(2)
    expect(metrics.approvalRate).toBeCloseTo(0.75)
    expect(metrics.editRate).toBeCloseTo(0.5)
    expect(metrics.unchangedRate).toBeCloseTo(0.25)
    expect(metrics.heavyEditRate).toBeCloseTo(0.25)
    expect(metrics.rejectionRate).toBeCloseTo(0.25)
    expect(metrics.basis).toBe('ACTUAL')
  })

  it('treats a sent message without a disposition as approved', () => {
    const metrics = draftApprovalMetrics([{ sendDisposition: null, sentAt: '2026-12-01' }])
    expect(metrics.reviewed).toBe(1)
    expect(metrics.approved).toBe(1)
    expect(metrics.approvalRate).toBe(1)
  })

  it('is MISSING with null rates when nothing was reviewed', () => {
    const metrics = draftApprovalMetrics([{ sendDisposition: null, sentAt: null }])
    expect(metrics.reviewed).toBe(0)
    expect(metrics.basis).toBe('MISSING')
    expect(metrics.approvalRate).toBeNull()
    expect(metrics.editRate).toBeNull()
  })
})

describe('AI cost per qualified opportunity', () => {
  it('divides recorded cost by qualified opportunities', () => {
    const result = costPerQualifiedOpportunity({ totalCost: 12.5, qualified: 5, costCoverage: 1, totalAiCalls: 100 })
    expect(result.costPerQualified).toBe(2.5)
    expect(result.basis).toBe('ESTIMATE')
    expect(result.reason).toContain('invoices')
  })

  it('labels partial telemetry as PARTIAL_ESTIMATE and never understates', () => {
    const result = costPerQualifiedOpportunity({ totalCost: 4, qualified: 2, costCoverage: 0.5, totalAiCalls: 100 })
    expect(result.costPerQualified).toBe(2)
    expect(result.basis).toBe('PARTIAL_ESTIMATE')
    expect(result.reason).toContain('50%')
  })

  it('is MISSING with no cost telemetry', () => {
    const result = costPerQualifiedOpportunity({ totalCost: 0, qualified: 3, costCoverage: 0, totalAiCalls: 0 })
    expect(result.costPerQualified).toBeNull()
    expect(result.basis).toBe('MISSING')
  })

  it('is MISSING when nothing qualified was recorded', () => {
    const result = costPerQualifiedOpportunity({ totalCost: 9, qualified: 0, costCoverage: 1, totalAiCalls: 10 })
    expect(result.costPerQualified).toBeNull()
    expect(result.basis).toBe('MISSING')
    expect(result.reason).toContain('No qualified')
  })
})

describe('Conversations needing attention', () => {
  const base = { leadId: 'l1', stage: 'replied', followupCount: 1, wonAt: null, lostAt: null }

  it('flags a client reply newer than our last message', () => {
    const result = conversationsNeedingAttention([
      { ...base, lastReplyAt: '2026-12-10T10:00:00Z', lastSentAt: '2026-12-09T10:00:00Z' },
    ])
    expect(result.replyAwaiting).toHaveLength(1)
    expect(result.replyAwaiting[0].leadId).toBe('l1')
    expect(result.openConversations).toBe(1)
    expect(result.basis).toBe('ACTUAL')
  })

  it('does not flag a thread we already answered', () => {
    const result = conversationsNeedingAttention([
      { ...base, lastReplyAt: '2026-12-08T10:00:00Z', lastSentAt: '2026-12-09T10:00:00Z' },
    ])
    expect(result.replyAwaiting).toHaveLength(0)
  })

  it('flags a reply when we never sent anything', () => {
    const result = conversationsNeedingAttention([
      { ...base, lastReplyAt: '2026-12-08T10:00:00Z', lastSentAt: null },
    ])
    expect(result.replyAwaiting).toHaveLength(1)
  })

  it('excludes won and lost threads', () => {
    const result = conversationsNeedingAttention([
      { ...base, stage: 'won', lastReplyAt: '2026-12-10T10:00:00Z', lastSentAt: null },
      { ...base, leadId: 'l2', stage: 'lost', lastReplyAt: '2026-12-10T10:00:00Z', lastSentAt: null },
    ])
    expect(result.openConversations).toBe(0)
    expect(result.replyAwaiting).toHaveLength(0)
  })

  it('counts unassessable open threads instead of guessing', () => {
    const result = conversationsNeedingAttention([
      { ...base, lastReplyAt: null, lastSentAt: null },
      { ...base, leadId: 'broken', lastReplyAt: 'not-a-date', lastSentAt: '2026-12-01T00:00:00Z' },
    ])
    expect(result.replyAwaiting).toHaveLength(0)
    expect(result.unassessable).toBe(2)
  })

  it('compares instants, not timestamp strings', () => {
    // 2026-12-10T09:00:00-05:00 is 14:00Z, newer than 13:00Z despite the
    // lexicographically smaller prefix.
    const result = conversationsNeedingAttention([
      { ...base, lastReplyAt: '2026-12-10T09:00:00-05:00', lastSentAt: '2026-12-10T13:00:00Z' },
    ])
    expect(result.replyAwaiting).toHaveLength(1)
  })

  it('sorts oldest unanswered reply first', () => {
    const result = conversationsNeedingAttention([
      { ...base, leadId: 'newer', lastReplyAt: '2026-12-10T10:00:00Z', lastSentAt: null },
      { ...base, leadId: 'older', lastReplyAt: '2026-12-05T10:00:00Z', lastSentAt: null },
    ])
    expect(result.replyAwaiting.map((row) => row.leadId)).toEqual(['older', 'newer'])
  })
})

describe('Pending review drafts', () => {
  it('returns only never-reviewed drafts, oldest first', () => {
    const drafts = pendingReviewDrafts([
      { id: 'a', createdAt: '2026-12-02', sendDisposition: null, sentAt: null },
      { id: 'b', createdAt: '2026-12-01', sendDisposition: null, sentAt: null },
      { id: 'c', createdAt: '2026-11-30', sendDisposition: 'SENT_UNCHANGED', sentAt: '2026-12-01' },
      { id: 'd', createdAt: '2026-12-03', sendDisposition: null, sentAt: '2026-12-03' },
    ])
    expect(drafts.map((draft) => draft.id)).toEqual(['b', 'a'])
  })
})

describe('Capability interest', () => {
  const lead = (capabilities: string[]) => ({
    canonicalIntelligence: {
      v3DecisionPacket: { episodes: [{ id: 'e1', requestedCapabilities: capabilities }] },
    },
  })

  it('counts one vote per lead per capability', () => {
    const result = capabilityInterest([
      lead(['React', 'Node.js']),
      lead(['React']),
      lead([]),
    ])
    expect(result.totalLeads).toBe(3)
    expect(result.withData).toBe(2)
    expect(result.missing).toBe(1)
    expect(result.coverage).toBeCloseTo(2 / 3)
    expect(result.byCapability).toEqual([
      { capability: 'React', count: 2 },
      { capability: 'Node.js', count: 1 },
    ])
    expect(result.basis).toBe('ACTUAL')
  })

  it('is MISSING when no lead carries capability data', () => {
    const result = capabilityInterest([{ canonicalIntelligence: null }, { canonicalIntelligence: {} }])
    expect(result.withData).toBe(0)
    expect(result.basis).toBe('MISSING')
    expect(result.byCapability).toEqual([])
  })

  it('reads deterministic needs and technology context, not just explicit episodes', () => {
    const result = capabilityInterest([
      {
        canonicalIntelligence: {
          v3DecisionPacket: {
            episodes: [],
            sourceFacts: {
              capabilityNeeds: ['Kubernetes'],
              // `domains` is an industry list and must never be read as a need.
              technologyContext: { languages: ['TypeScript'], frameworks: [], platforms: ['AWS'], domains: ['fintech'] },
            },
          },
        },
      },
    ])
    expect(result.withData).toBe(1)
    expect(result.byCapability).toEqual([
      { capability: 'AWS', count: 1 },
      { capability: 'Kubernetes', count: 1 },
      { capability: 'TypeScript', count: 1 },
    ])
  })
})

describe('Executive insights', () => {
  const baseParams = {
    funnel: { extracted: 6, qualified: 2, contacted: 3, replied: 1, qualifiedConversations: 0, calls: 0, proposals: 0, won: 0, lost: 0 },
    extractionTotal: 214,
    extractionSuccessful: 214,
    fallbackCount: 30,
    aiCount: 184,
    avgLatency: 500,
    p50Latency: 450,
    p95Latency: 800,
    avgLatencySampleSize: 184,
    aiCost: 12.5,
    costCoverage: 1,
    messageCount: 100,
    unchangedCount: 64,
    heavyEditCount: 20,
    rejectedCount: 16,
    funnelIssues: [],
  }

  it('reports cost per qualified opportunity with its estimate basis', () => {
    const insights = generateInsights({
      ...baseParams,
      costPerQualified: costPerQualifiedOpportunity({ totalCost: 12.5, qualified: 2, costCoverage: 1, totalAiCalls: 184 }),
    })
    const insight = insights.find((item) => item.id === 'cost-per-qualified-opportunity')
    expect(insight).toBeDefined()
    expect(insight?.title).toContain('$6.25')
    expect(insight?.severity).toBe('INFO')
  })

  it('flags missing cost denominator instead of inventing a number', () => {
    const insights = generateInsights({
      ...baseParams,
      funnel: { ...baseParams.funnel, qualified: 0 },
      costPerQualified: costPerQualifiedOpportunity({ totalCost: 9, qualified: 0, costCoverage: 1, totalAiCalls: 10 }),
    })
    const insight = insights.find((item) => item.id === 'cost-per-qualified-opportunity')
    expect(insight?.severity).toBe('WATCH')
    expect(insight?.title).toContain('unknown')
  })

  it('adds draft approval and edit rate to the disposition insight', () => {
    const insights = generateInsights({
      ...baseParams,
      draftApproval: draftApprovalMetrics([
        { sendDisposition: 'SENT_UNCHANGED', sentAt: 'x' },
        { sendDisposition: 'HEAVY_EDIT', sentAt: 'x' },
        { sendDisposition: 'REJECTED', sentAt: null },
      ]),
    })
    const insight = insights.find((item) => item.id === 'message-dispositions')
    expect(insight?.explanation).toContain('67% were sent')
    expect(insight?.explanation).toContain('33% were edited')
  })

  it('surfaces conversations awaiting a reply as an action', () => {
    const insights = generateInsights({ ...baseParams, attentionAwaitingReply: 3 })
    const insight = insights.find((item) => item.id === 'conversations-awaiting-reply')
    expect(insight?.severity).toBe('ACTION')
    expect(insight?.title).toContain('3 conversations')
  })
})
