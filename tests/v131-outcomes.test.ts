/**
 * V13.1 outcome intelligence — denominators, signal separation and the
 * late-funnel authorities.
 *
 * Every figure is derived from recorded rows only: a flag is a human
 * preference, a won contract is a client_contracts row, and a meeting is a
 * MEETING_BOOKED action event. No message is ever credited with an outcome.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  draftFlagRate,
  managerApprovalRate,
  recurringCommunicationProblems,
  coachingCompletion,
  commercialProgression,
} from '@/lib/revenue-intelligence/executive-metrics'

describe('Draft flag rate', () => {
  const messages = [
    { id: 'm1', direction: 'outbound', draftText: 'Hi', sentText: null },
    { id: 'm2', direction: 'outbound', draftText: null, sentText: 'Hello' },
    { id: 'm3', direction: 'inbound', draftText: 'Thanks', sentText: 'Thanks' },
    { id: 'm4', direction: 'outbound', draftText: null, sentText: null },
  ]

  it('divides flagged generated outbound messages by the flaggable population', () => {
    const result = draftFlagRate(messages, [
      { messageId: 'm1', signalType: 'HUMAN_PREFERENCE' },
      { messageId: 'm2', signalType: 'HUMAN_PREFERENCE' },
      { messageId: 'm3', signalType: 'HUMAN_PREFERENCE' },
      { messageId: 'm4', signalType: 'HUMAN_PREFERENCE' },
    ])
    expect(result.generatedMessages).toBe(2)
    expect(result.flaggedMessages).toBe(2)
    expect(result.flagRate).toBe(1)
    expect(result.basis).toBe('ACTUAL')
  })

  it('ignores a business-outcome row when counting flags', () => {
    const result = draftFlagRate(messages, [
      { messageId: 'm1', signalType: 'HUMAN_PREFERENCE' },
      { messageId: 'm2', signalType: 'BUSINESS_OUTCOME' },
    ])
    expect(result.flaggedMessages).toBe(1)
    expect(result.flagRate).toBe(0.5)
  })

  it('is MISSING when there is no flaggable message', () => {
    const result = draftFlagRate([{ id: 'x', direction: 'inbound', draftText: 'hi' }], [])
    expect(result.generatedMessages).toBe(0)
    expect(result.flagRate).toBeNull()
    expect(result.basis).toBe('MISSING')
  })
})

describe('Manager approval rate', () => {
  it('divides approvals by decided flags, excluding open ones', () => {
    const result = managerApprovalRate([
      { signalType: 'HUMAN_PREFERENCE', status: 'APPROVED' },
      { signalType: 'HUMAN_PREFERENCE', status: 'APPROVED' },
      { signalType: 'HUMAN_PREFERENCE', status: 'DISMISSED' },
      { signalType: 'HUMAN_PREFERENCE', status: 'OPEN' },
      { signalType: 'BUSINESS_OUTCOME', status: 'APPROVED' },
    ])
    expect(result.flags).toBe(4)
    expect(result.decided).toBe(3)
    expect(result.open).toBe(1)
    expect(result.approved).toBe(2)
    expect(result.approvalRate).toBeCloseTo(2 / 3)
    expect(result.basis).toBe('ACTUAL')
  })

  it('is MISSING while every flag is still open', () => {
    const result = managerApprovalRate([{ signalType: 'HUMAN_PREFERENCE', status: 'OPEN' }])
    expect(result.decided).toBe(0)
    expect(result.approvalRate).toBeNull()
    expect(result.basis).toBe('MISSING')
    expect(result.reason).toContain('No flag has a manager decision')
  })

  it('is MISSING with no flags at all', () => {
    const result = managerApprovalRate([])
    expect(result.flags).toBe(0)
    expect(result.basis).toBe('MISSING')
  })
})

describe('Recurring communication problems', () => {
  it('clusters normalised free-text reasons and reports repeats at or above threshold', () => {
    const result = recurringCommunicationProblems([
      { signalType: 'HUMAN_PREFERENCE', reason: 'Too generic' },
      { signalType: 'HUMAN_PREFERENCE', reason: '  too   generic ' },
      { signalType: 'HUMAN_PREFERENCE', reason: 'Wrong tone' },
      { signalType: 'BUSINESS_OUTCOME', reason: 'Too generic' },
    ])
    expect(result.totalFlags).toBe(3)
    expect(result.recurring).toEqual([{ reason: 'Too generic', count: 2 }])
    expect(result.basis).toBe('ACTUAL')
  })

  it('supports a stricter threshold', () => {
    const result = recurringCommunicationProblems([
      { signalType: 'HUMAN_PREFERENCE', reason: 'Too generic' },
      { signalType: 'HUMAN_PREFERENCE', reason: 'Too generic' },
    ], 3)
    expect(result.recurring).toEqual([])
  })

  it('is MISSING with no human-preference flags', () => {
    const result = recurringCommunicationProblems([{ signalType: 'BUSINESS_OUTCOME', reason: 'won' }])
    expect(result.totalFlags).toBe(0)
    expect(result.recurring).toEqual([])
    expect(result.basis).toBe('MISSING')
  })
})

describe('Coaching completion', () => {
  it('completes REVIEW tasks over all REVIEW tasks, keeping cancelled visible', () => {
    const result = coachingCompletion([
      { kind: 'REVIEW', status: 'DONE' },
      { kind: 'REVIEW', status: 'DONE' },
      { kind: 'REVIEW', status: 'OPEN' },
      { kind: 'REVIEW', status: 'CANCELLED' },
      { kind: 'CALL', status: 'DONE' },
    ])
    expect(result.tasks).toBe(4)
    expect(result.completed).toBe(2)
    expect(result.cancelled).toBe(1)
    expect(result.open).toBe(1)
    expect(result.completionRate).toBeCloseTo(0.5)
    expect(result.basis).toBe('ACTUAL')
  })

  it('is MISSING when no coaching task exists', () => {
    const result = coachingCompletion([{ kind: 'CALL', status: 'DONE' }])
    expect(result.tasks).toBe(0)
    expect(result.completionRate).toBeNull()
    expect(result.basis).toBe('MISSING')
    expect(result.reason).toContain('No coaching')
  })
})

describe('Commercial progression', () => {
  const contracts = [
    { status: 'won', contractValue: 100, collectedValue: 100 },
    { status: 'collected', contractValue: 50, collectedValue: 50 },
    { status: 'written_off', contractValue: 30, collectedValue: 0 },
  ]

  it('counts meetings and opportunities from action events, excluding failures', () => {
    const result = commercialProgression({
      qualifiedConversations: 4,
      actionEvents: [
        { actionType: 'MEETING_BOOKED', executionStatus: 'sent' },
        { actionType: 'MEETING_BOOKED', executionStatus: 'failed' },
        { actionType: 'OPPORTUNITY_CREATED', executionStatus: 'sent' },
        { actionType: 'DM_SENT', executionStatus: 'sent' },
      ],
      contracts,
    })
    expect(result.meetings).toBe(1)
    expect(result.opportunities).toBe(1)
    expect(result.qualifiedConversations).toBe(4)
    expect(result.basis).toBe('ACTUAL')
    expect(result.gap).toBeNull()
  })

  it('counts won contracts separately from agreed and collected value', () => {
    const result = commercialProgression({ qualifiedConversations: 0, actionEvents: [], contracts })
    expect(result.wonContracts).toBe(2)
    expect(result.writtenOff).toBe(1)
    expect(result.agreedValue).toBe(150)
    expect(result.collectedValue).toBe(150)
  })

  it('flags missing action telemetry instead of presenting zero as fact', () => {
    const result = commercialProgression({ qualifiedConversations: 2, actionEvents: [], contracts: [] })
    expect(result.meetings).toBe(0)
    expect(result.opportunities).toBe(0)
    expect(result.basis).toBe('ACTUAL')
    expect(result.gap).toContain('unassessed')
  })

  it('is MISSING when no authority has any record', () => {
    const result = commercialProgression({ qualifiedConversations: 0, actionEvents: [], contracts: [] })
    expect(result.basis).toBe('MISSING')
  })
})

describe('V13.1 feedback signal-unique migration contract', () => {
  const sql = readFileSync('supabase/migrations/20261215020000_v131_feedback_signal_unique.sql', 'utf8')
  const v13 = readFileSync('supabase/migrations/20261215000000_v13_feedback.sql', 'utf8')

  it('replaces the blanket one-row-per-message key with a signal-scoped key', () => {
    expect(sql).toContain('drop constraint if exists message_feedback_organization_id_message_id_key')
    expect(sql).toContain('create unique index if not exists message_feedback_org_message_signal_idx')
    expect(sql).toContain('on message_feedback (organization_id, message_id, signal_type)')
  })

  it('leaves the V13 migration untouched (the original dedupe key stays in history)', () => {
    expect(v13).toContain('unique (organization_id, message_id)')
  })
})
