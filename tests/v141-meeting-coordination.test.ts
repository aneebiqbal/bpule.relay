/**
 * V14.1 — meeting coordination and commercial progression.
 *
 * Production bottleneck (RELAY_V14_PRODUCTION_AUDIT): 509 connections → 19
 * replies → 0 meetings/opportunities. These tests pin the deterministic
 * progression detector and its wiring into the canonical next-action ranking
 * and the Today/queue loader. Synthetic examples only — no PII.
 */
import { describe, expect, it } from 'vitest'
import { analyzeReply, buildReplyStrategy } from '@/lib/relay/conversation-engine'
import { getNextBestAction, rankNextActions } from '@/lib/relay/next-best-action'
import {
  detectDisclosedProblem,
  detectMeetingCoordination,
  detectRequestedChannel,
} from '@/lib/relay/meeting-coordination'
import { buildRevenueStrategy, emptyConversationKnowledge, type StrategySource } from '@/lib/relay/revenue-strategy'
import { derivedTaskKind, derivedTaskPriority } from '@/lib/tasks/task-priority-policy'
import { toUnifiedTaskFromAction } from '@/lib/tasks/map-unified-task'
import type { RelayTodayAction } from '@/lib/tasks/relay-today-action'
import type { Lead, Message, RelayQueue, RelayTask, RelayTaskKind } from '@/lib/domain/types'

const NOW = Date.parse('2026-12-11T09:00:00.000Z')
const SENT_AT = '2026-12-10T10:00:00.000Z'

function lead(id: string, overrides: Partial<Lead> = {}): Lead {
  return {
    id,
    company: 'Northwind',
    contactName: 'Alex',
    status: 'replied',
    verdict: 'send',
    direction: 'outbound',
    createdAt: '2026-12-01T00:00:00.000Z',
    messages: [],
    outcomes: [],
    ...overrides,
  } as unknown as Lead
}

function inbound(text: string, sentAt: string, leadId: string): Message {
  return {
    id: `m-${leadId}`,
    organizationId: 'org',
    leadId,
    repId: 'rep',
    type: 'dm',
    direction: 'inbound',
    sentText: text,
    draftText: null,
    sentAt,
    createdAt: sentAt,
    modelUsed: null,
  } as unknown as Message
}

function task(kind: RelayTaskKind, entityId: string, priorityScore: number): RelayTask {
  return {
    id: `${kind}-${entityId}`,
    kind,
    priority: priorityScore >= 90 ? 'urgent' : priorityScore >= 70 ? 'high' : 'medium',
    priorityScore,
    title: kind,
    subtitle: '',
    entityType: 'lead',
    entityId,
    whatHappened: '',
    whyItMatters: '',
    recommendation: {
      action: 'review',
      preparedOutput: null,
      evidence: [],
      confidence: 0.8,
      forbidsImpersonation: true,
    },
    humanAction: 'review',
    stale: false,
    stalenessNote: null,
    createdAt: '2026-12-10T09:00:00.000Z',
  }
}

function rankWith(tasks: RelayTask[], leads: Lead[], messagesByLead: Map<string, Message[]>) {
  const queue = { tasks } as unknown as RelayQueue
  return rankNextActions({ queue, leads, messagesByLead, now: NOW })
}

function todayAction(kind: RelayTaskKind, overrides: Partial<RelayTodayAction> = {}): RelayTodayAction {
  return {
    id: `derived-${kind}`,
    kind,
    priority: 'urgent',
    title: 'Northwind',
    subtitle: 'Alex',
    href: '/leads/l1',
    whatHappened: 'They asked to meet',
    whyItMatters: 'Confirm the time',
    whyLines: [],
    prepared: null,
    humanAction: kind === 'meeting_coordination' ? 'MEETING_COORDINATION' : 'OPPORTUNITY_ASSESSMENT',
    createdAt: SENT_AT,
    fitScore: null,
    identity: { id: 'p1', name: 'Sender', title: null, channel: 'linkedin' },
    proof: null,
    inbound: true,
    ...overrides,
  }
}

describe('V141 — direct meeting request', () => {
  const text = 'lets meet at 12 pm noon swedish time'

  it('detects the request, the timezone, and never fabricates a date', () => {
    const signal = detectMeetingCoordination({ text, sentAt: SENT_AT, now: NOW })
    expect(signal.action).toBe('MEETING_COORDINATION')
    expect(signal.priority).toBe(100)
    expect(signal.meetingRequested).toBe(true)
    expect(signal.timeZone).toBe('Europe/Stockholm')
    expect(signal.proposedTime).toMatch(/12\s*pm/)
    // No date was stated, so there is no instant to confirm.
    expect(signal.proposedTimeIso).toBeNull()
  })

  it('ranks the meeting action urgent, above a higher-scored cold prospect', () => {
    const messagesByLead = new Map([[ 'l-meet', [inbound(text, SENT_AT, 'l-meet')] ]])
    const actions = rankWith(
      [task('reply_needed', 'l-meet', 100), task('high_fit_lead', 'l-cold', 99)],
      [lead('l-meet'), lead('l-cold')],
      messagesByLead,
    )

    const meeting = actions.find((a) => a.leadId === 'l-meet')
    expect(meeting?.action).toBe('MEETING_COORDINATION')
    expect(meeting?.priority).toBe(100)
    expect(meeting?.reason).toMatch(/confirm/i)
    expect(actions[0].leadId).toBe('l-meet')
  })

  it('recognizes a meeting request on an inbound-first lead', () => {
    const queue = { tasks: [task('inbound_opportunity', 'l-in', 95)] } as unknown as RelayQueue
    const leads = [lead('l-in', {
      direction: 'inbound',
      status: 'new',
      inboundMessage: 'lets meet at 12 pm noon swedish time',
    })]
    const actions = rankNextActions({ queue, leads, messagesByLead: new Map(), now: NOW })
    expect(actions.find((a) => a.leadId === 'l-in')?.action).toBe('MEETING_COORDINATION')
  })

  it('resolves relative timing and timezone offsets instead of guessing', () => {
    const relative = detectMeetingCoordination({
      text: 'lets meet tomorrow at 10am',
      sentAt: '2026-12-10T09:00:00.000Z',
      now: Date.parse('2026-12-10T12:00:00.000Z'),
    })
    expect(relative.action).toBe('MEETING_COORDINATION')
    expect(relative.proposedTimeIso).toBe('2026-12-11T10:00:00.000Z')

    const swedish = detectMeetingCoordination({
      text: 'lets meet tomorrow at 10am swedish time',
      sentAt: '2026-12-10T09:00:00.000Z',
      now: Date.parse('2026-12-10T12:00:00.000Z'),
    })
    expect(swedish.proposedTimeIso).toBe('2026-12-11T09:00:00.000Z')
  })
})

describe('V141 — expired meeting request', () => {
  const text = 'lets meet tomorrow at 10am'

  it('becomes a review action and never surfaces a confirmed time', () => {
    const signal = detectMeetingCoordination({
      text,
      sentAt: '2026-12-09T09:00:00.000Z', // tomorrow = Dec 10, before NOW
      now: NOW,
    })
    expect(signal.action).toBe('RESEARCH')
    expect(signal.expired).toBe(true)
    expect(signal.priority).toBe(50)
    expect(signal.proposedTime).toBeNull()
    expect(signal.proposedTimeIso).toBeNull()
  })

  it('is ranked as review, not as an urgent meeting', () => {
    const messagesByLead = new Map([[ 'l-exp', [inbound(text, '2026-12-09T09:00:00.000Z', 'l-exp')] ]])
    const actions = rankWith(
      [task('reply_needed', 'l-exp', 100)],
      [lead('l-exp')],
      messagesByLead,
    )
    const expired = actions.find((a) => a.leadId === 'l-exp')
    expect(expired?.action).toBe('RESEARCH')
    expect(expired?.priority).toBeLessThan(80)
    expect(expired?.reason).not.toMatch(/\d{1,2}\s*(?:am|pm|:\d{2})/i)
    expect(expired?.proposedTime ?? null).toBeNull()
  })
})

describe('V141 — disclosed business problem', () => {
  const text = 'my biggest challenge is keeping the AI usage cost down.'

  it('produces an evidence-backed opportunity assessment, not a generic question', () => {
    expect(detectDisclosedProblem(text)).toMatch(/biggest challenge/i)
    const signal = detectMeetingCoordination({ text, sentAt: SENT_AT, now: NOW })
    expect(signal.action).toBe('OPPORTUNITY_ASSESSMENT')
    expect(signal.priority).toBe(90)
    expect(signal.problem).toMatch(/cost/i)

    const messagesByLead = new Map([[ 'l-prob', [inbound(text, SENT_AT, 'l-prob')] ]])
    const actions = rankWith(
      [task('reply_needed', 'l-prob', 100)],
      [lead('l-prob')],
      messagesByLead,
    )
    const problem = actions.find((a) => a.leadId === 'l-prob')
    expect(problem?.action).toBe('OPPORTUNITY_ASSESSMENT')
    expect(problem?.reason).toMatch(/cost/i)
  })

  it('drives the conversation and revenue strategy to an assessment job', () => {
    const ctx = {
      leadId: 'l-prob',
      leadCompany: 'Northwind',
      contactName: 'Alex',
      replyText: text,
      priorMessages: [] as Message[],
      conversationStage: 'replied' as const,
      senderProfileId: null,
    }
    const analysis = analyzeReply(text, ctx)
    expect(analysis.knowledge.fields.problem.status).toBe('known')
    expect(analysis.knowledge.messageJob).toBe('ASSESS_OPPORTUNITY')

    const strategy = buildReplyStrategy(analysis, ctx, null)
    expect(strategy.messageJob).toBe('ASSESS_OPPORTUNITY')

    const conversation = emptyConversationKnowledge()
    conversation.fields.problem = { value: 'keeping the AI usage cost down', status: 'known' }
    conversation.messageJob = 'ASSESS_OPPORTUNITY'
    conversation.nextMove = 'PROVIDE_VALUE'
    const source = {
      name: 'Alex',
      title: 'Founder',
      company: 'Northwind',
      qualification: null,
      relationship: 'UNKNOWN',
      businessModel: 'PRODUCT',
      canonicalScore: 70,
      extractionCompleteness: 80,
      opportunitySignals: [],
      urgency: 'unknown',
      explicitProblems: [],
      hiringSignals: [],
      technicalSignals: [],
      recentPosts: [],
      alreadyShared: [],
      thingsNotToClaim: [],
      unknowns: [],
      risks: [],
      evidenceLedger: [],
      hardNegatives: [],
      dimensionPoints: {},
      tags: [],
      relationshipStage: 'reply',
      channel: 'reply',
      conversation,
      priorFollowupCount: 0,
      connectionAccepted: true,
      recruiterProfile: false,
      externalNeed: false,
    } as unknown as StrategySource
    const revenue = buildRevenueStrategy(source)
    expect(revenue.contact.reason).toBe('DEMONSTRATED_PROBLEM')
    expect(revenue.messageJob).toBe('ASSESS_OPPORTUNITY')
  })
})

describe('V141 — requested communication channel', () => {
  it('recognizes the email preference', () => {
    expect(detectRequestedChannel("Don't use LinkedIn email reply. Reply through your personal email.")).toBe('EMAIL')
  })

  it('reflects the requested channel on the action instead of the default', () => {
    const text = "lets meet at 12 pm noon swedish time. Don't use LinkedIn email reply. Reply through your personal email."
    const messagesByLead = new Map([[ 'l-chan', [inbound(text, SENT_AT, 'l-chan')] ]])
    const actions = rankWith(
      [task('reply_needed', 'l-chan', 100)],
      [lead('l-chan')],
      messagesByLead,
    )
    const action = actions.find((a) => a.leadId === 'l-chan')
    expect(action?.action).toBe('MEETING_COORDINATION')
    expect(action?.channel).toBe('EMAIL')
  })
})

describe('V141 — no push without justification', () => {
  it('keeps NO_ACTION for an opt-out', () => {
    const text = 'Not in need for services, please stop messaging me.'
    const signal = detectMeetingCoordination({ text, sentAt: SENT_AT, now: NOW, declined: true })
    expect(signal.action).toBe('NO_ACTION')

    const messagesByLead = new Map([[ 'l-no', [inbound(text, SENT_AT, 'l-no')] ]])
    const queue = { tasks: [task('reply_needed', 'l-no', 100)] } as unknown as RelayQueue
    const actions = rankNextActions({
      queue,
      leads: [lead('l-no')],
      messagesByLead,
      now: NOW,
    })
    expect(actions.find((a) => a.leadId === 'l-no')).toBeUndefined()
    expect(getNextBestAction({ queue, leads: [lead('l-no')], messagesByLead, now: NOW })).toBeNull()
  })

  it('does not treat a question about challenges as a disclosure', () => {
    const text = 'What is your biggest challenge when working with AI?'
    expect(detectDisclosedProblem(text)).toBeNull()
    const signal = detectMeetingCoordination({ text, sentAt: SENT_AT, now: NOW })
    expect(signal.action).not.toBe('OPPORTUNITY_ASSESSMENT')
    expect(signal.action).not.toBe('MEETING_COORDINATION')
  })

  it('does not push a meeting when the client declined the idea', () => {
    const text = "Thanks, but we don't need a meeting right now."
    const signal = detectMeetingCoordination({ text, sentAt: SENT_AT, now: NOW })
    expect(signal.action).not.toBe('MEETING_COORDINATION')
  })

  it('does not read a negated scheduling phrase as a request', () => {
    const signal = detectMeetingCoordination({
      text: "I don't want to schedule a call.",
      sentAt: SENT_AT,
      now: NOW,
    })
    expect(signal.action).not.toBe('MEETING_COORDINATION')
  })

  it('still recognizes a request that follows an unrelated negation', () => {
    const signal = detectMeetingCoordination({
      text: "We don't have a meeting scheduled, but let's meet tomorrow at 3pm.",
      sentAt: '2026-12-10T09:00:00.000Z',
      now: Date.parse('2026-12-10T12:00:00.000Z'),
    })
    expect(signal.action).toBe('MEETING_COORDINATION')
    expect(signal.proposedTimeIso).toBe('2026-12-11T15:00:00.000Z')
  })
})

describe('V141 — Today/queue loader wiring', () => {
  it('maps the new actions to the canonical task kinds and priorities', () => {
    const meeting = todayAction('meeting_coordination')
    expect(derivedTaskKind(meeting)).toBe('MEETING')
    expect(derivedTaskPriority(meeting)).toBe('CRITICAL')

    const assessment = todayAction('opportunity_assessment', { priority: 'high' })
    expect(derivedTaskKind(assessment)).toBe('RESEARCH')
    expect(derivedTaskPriority(assessment)).toBe('HIGH')
  })

  it('maps the action into a unified task without persisting anything', () => {
    const unified = toUnifiedTaskFromAction(todayAction('meeting_coordination'), {
      organizationId: 'org',
      assigneeRepId: 'rep',
    })
    expect(unified.kind).toBe('MEETING')
    expect(unified.priority).toBe('CRITICAL')
    expect(unified.action.label).toBe('Coordinate')
    expect(unified.action.href).toBe('/leads/l1?tab=conversation')
  })
})
