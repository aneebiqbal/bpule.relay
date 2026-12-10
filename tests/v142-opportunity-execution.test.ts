/**
 * V14.2 opportunity execution — discovery → task lifecycle.
 *
 * Fixtures follow the V14.1 recovery suite: real-shaped but sanitized, no raw
 * client message bodies beyond the short quotes the projection itself keeps.
 * These tests pin the three behaviours the execution half exists for:
 *     1. every actionable signal becomes one lifecycle-bearing plan,
 *     2. repeated runs create exactly one task per opportunity,
 *     3. an opportunity leaves the urgent queue only on resolve/defer/dismiss.
 */
import { describe, expect, it } from 'vitest'
import {
  buildRecoveryQueue,
  type RecoveryInput,
  type RecoveryLead,
  type RecoveryMessage,
  type RecoveryOpportunity,
} from '@/lib/opportunities/recovery'
import {
  applyExecutionEvent,
  approvedCapabilityFamilies,
  deriveExecutionState,
  DISCOVERED_EXECUTION,
  parseRecoveryDedupeKey,
  partitionRecoveryQueue,
  planRecoveryExecution,
  recommendFollowUp,
  recoveryDedupeKey,
  selectNewRecoveryPlans,
  syncRecoveryExecutions,
  type ExecutionLifecycle,
  type ExecutionState,
  type RecoveryExecutionStore,
  type RecoveryTaskSnapshot,
} from '@/lib/opportunities/execution'

const NOW = '2026-12-11T12:00:00.000Z'
const NOW_MS = new Date(NOW).getTime()
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

const MEETING_LEAD = '82e776e8-c9c2-49f5-85a4-1318ab3513ba'
const TONY_LEAD = 'f8e32136-f5e4-4764-8582-8d0dbe6a7beb'
const BUYING_LEAD = 'b0e6834c-0000-4000-8000-000000000001'
const AHMED_LEAD = 'f714ba0e-4214-47c0-928a-8ec998e94de8'
const DECLINED_LEAD = '84185fdb-6ced-4eff-9950-19287a495d01'

function lead(overrides: Partial<RecoveryLead> = {}): RecoveryLead {
  return {
    id: 'lead-1',
    ownerRepId: 'rep-1',
    status: 'replied',
    company: 'Acme',
    contactName: 'A.B.',
    direction: 'inbound',
    archived: false,
    ...overrides,
  }
}

function message(
  id: string,
  leadId: string,
  direction: 'inbound' | 'outbound',
  sentText: string,
  sentAt: string,
): RecoveryMessage {
  return { id, leadId, direction, sentText, sentAt, createdAt: sentAt }
}

function build(
  leads: RecoveryLead[],
  messages: RecoveryMessage[],
  extra: Partial<RecoveryInput> = {},
): RecoveryOpportunity[] {
  return buildRecoveryQueue({ leads, messages, now: NOW, ...extra })
}

function fixtureQueue(): RecoveryOpportunity[] {
  const askedAt = new Date(NOW_MS - 2 * DAY).toISOString()
  const answerAt = new Date(NOW_MS - 2 * DAY + HOUR).toISOString()
  return build(
    [
      lead({ id: MEETING_LEAD, company: 'Sfax Group', ownerRepId: 'rep-9' }),
      lead({ id: TONY_LEAD, company: 'Stealth Startup', ownerRepId: 'rep-1' }),
      lead({ id: BUYING_LEAD, company: 'NorthPeak', ownerRepId: 'rep-2' }),
      lead({ id: AHMED_LEAD, company: 'Sfax', ownerRepId: 'rep-3' }),
      lead({ id: DECLINED_LEAD, company: 'Ravstacks', ownerRepId: 'rep-1' }),
    ],
    [
      message('msg-meeting-live', MEETING_LEAD, 'inbound', 'Can we meet tomorrow at noon? Let me know what works.', new Date(NOW_MS - 2 * HOUR).toISOString()),
      message('msg-tony-problem', TONY_LEAD, 'inbound', 'My biggest challenge is keeping the AI usage cost down.', new Date(NOW_MS - DAY).toISOString()),
      message('msg-buying', BUYING_LEAD, 'inbound', 'We are open to new work with a development partner.', new Date(NOW_MS - 3 * HOUR).toISOString()),
      message('msg-ahmed-ask', AHMED_LEAD, 'outbound', 'Is most of your current work custom development?', askedAt),
      message('msg-ahmed-answer', AHMED_LEAD, 'inbound', 'Integration', answerAt),
      message('msg-declined', DECLINED_LEAD, 'inbound', 'No thank you', new Date(NOW_MS - 3 * DAY).toISOString()),
    ],
  )
}

function keyOf(queue: RecoveryOpportunity[], leadId: string): string {
  const row = queue.find((item) => item.leadId === leadId)
  if (!row) throw new Error(`No queue row for ${leadId}`)
  return recoveryDedupeKey(row)
}

describe('V14.2 execution — plan surface', () => {
  it('turns an actionable signal into one execution plan with every required field', () => {
    const queue = fixtureQueue()
    const meeting = queue.find((row) => row.leadId === MEETING_LEAD)!
    const plan = planRecoveryExecution(meeting, {
      now: NOW,
      companyByLeadId: { [MEETING_LEAD]: 'Sfax Group' },
    })

    expect(plan).not.toBeNull()
    expect(plan!.phase).toBe('EXECUTION')
    expect(plan!.dedupeKey).toBe(`recovery:${MEETING_LEAD}:MEETING_REQUEST:COORDINATE_MEETING`)
    expect(plan!.assignedOwnerRepId).toBe('rep-9')
    expect(plan!.objective).toContain('meeting')
    expect(plan!.nextAction).toBe('Coordinate the meeting')
    expect(plan!.action).toBe('COORDINATE_MEETING')
    expect(plan!.taskKind).toBe('CALL')
    expect(plan!.urgency).toBe('URGENT')
    expect(plan!.priority).toBe('CRITICAL')
    expect(plan!.relevance).toBe('CURRENT')
    expect(plan!.dueAt).toBe(new Date(NOW_MS + 4 * HOUR).toISOString())
    expect(plan!.preparation.length).toBeGreaterThan(0)
    expect(plan!.requiresHumanReview).toBe(false)
    expect(plan!.title).toContain('Sfax Group')
    expect(parseRecoveryDedupeKey(plan!.description)).toBe(plan!.dedupeKey)
  })

  it('attaches the approved capability relevant to a buying signal', () => {
    const queue = fixtureQueue()
    const buying = queue.find((row) => row.leadId === BUYING_LEAD)!
    const plan = planRecoveryExecution(buying, { now: NOW })

    expect(plan!.signal).toBe('BUYING_INTEREST')
    expect(plan!.capabilities).toContain('Full-stack product delivery')
  })

  it('derives approved capabilities from published products, with a safe fallback', () => {
    const fallback = approvedCapabilityFamilies([])
    expect(fallback.length).toBeGreaterThan(0)

    const families = approvedCapabilityFamilies([
      { name: 'Relay', description: 'Sales operations platform', verifiedCapabilities: ['Custom software development'] },
    ])
    expect(families).toContain('fullstack_product')
  })

  it('flags a permission-gated signal as needing human review', () => {
    const queue = fixtureQueue()
    const meeting = queue.find((row) => row.leadId === MEETING_LEAD)!
    const gated = { ...meeting, communicationPermission: 'requires_review' as const }

    expect(planRecoveryExecution(gated, { now: NOW })!.requiresHumanReview).toBe(true)
  })

  it('gives a review entry no execution plan', () => {
    const queue = fixtureQueue()
    const declined = queue.find((row) => row.leadId === DECLINED_LEAD)!
    expect(declined.review).toBe('DO_NOT_REOPEN')
    expect(planRecoveryExecution(declined, { now: NOW })).toBeNull()
  })

  it('keeps the dedupe key stable as relevance ages', () => {
    const early = build(
      [lead({ id: AHMED_LEAD, ownerRepId: 'rep-3' })],
      [
        message('m-ask', AHMED_LEAD, 'outbound', 'Is most of your current work custom development?', new Date(NOW_MS - 2 * DAY).toISOString()),
        message('m-answer', AHMED_LEAD, 'inbound', 'Integration', new Date(NOW_MS - 2 * DAY + HOUR).toISOString()),
      ],
    )
    const later = buildRecoveryQueue({
      leads: [lead({ id: AHMED_LEAD, ownerRepId: 'rep-3' })],
      messages: [
        message('m-ask', AHMED_LEAD, 'outbound', 'Is most of your current work custom development?', new Date(NOW_MS - 9 * DAY).toISOString()),
        message('m-answer', AHMED_LEAD, 'inbound', 'Integration', new Date(NOW_MS - 9 * DAY + HOUR).toISOString()),
      ],
      now: new Date(NOW_MS + 2 * DAY).toISOString(),
    })

    const earlyRow = early.find((row) => row.leadId === AHMED_LEAD)!
    const laterRow = later.find((row) => row.leadId === AHMED_LEAD)!
    expect(earlyRow.currentRelevance).toBe('AGING')
    expect(laterRow.currentRelevance).toBe('STALE')
    expect(recoveryDedupeKey(earlyRow)).toBe(recoveryDedupeKey(laterRow))
  })
})

describe('V14.2 execution — lifecycle transitions', () => {
  const now = new Date(NOW)

  it('walks discovered → queued → preparing → review → completed', () => {
    let lifecycle: ExecutionLifecycle = DISCOVERED_EXECUTION
    expect(lifecycle.state).toBe('DISCOVERED')

    lifecycle = applyExecutionEvent(lifecycle, { type: 'QUEUE' }, now)
    expect(lifecycle.state).toBe('QUEUED')

    lifecycle = applyExecutionEvent(lifecycle, { type: 'START' }, now)
    expect(lifecycle.state).toBe('PREPARING')

    lifecycle = applyExecutionEvent(lifecycle, { type: 'SUBMIT_REVIEW', reviewerRepId: 'mgr-1' }, now)
    expect(lifecycle.state).toBe('AWAITING_REVIEW')
    expect(lifecycle.reviewedAt).toBe(now.toISOString())

    lifecycle = applyExecutionEvent(lifecycle, { type: 'APPROVE_REVIEW', reviewerRepId: 'mgr-1' }, now)
    expect(lifecycle.state).toBe('PREPARING')

    lifecycle = applyExecutionEvent(
      lifecycle,
      { type: 'COMPLETE', outcome: 'POSITIVE', actorRepId: 'rep-9', followUp: 'ADVANCE' },
      now,
    )
    expect(lifecycle.state).toBe('COMPLETED')
    expect(lifecycle.outcome).toBe('POSITIVE')
    expect(lifecycle.followUp).toBe('ADVANCE')
    expect(lifecycle.completedAt).toBe(now.toISOString())
  })

  it('defers only to a future date and resumes back to queued', () => {
    let lifecycle = applyExecutionEvent(DISCOVERED_EXECUTION, { type: 'QUEUE' }, now)
    lifecycle = applyExecutionEvent(
      lifecycle,
      { type: 'DEFER', until: new Date(NOW_MS + 2 * DAY).toISOString(), reason: 'Client travelling' },
      now,
    )
    expect(lifecycle.state).toBe('DEFERRED')
    expect(lifecycle.deferredUntil).toBe(new Date(NOW_MS + 2 * DAY).toISOString())

    lifecycle = applyExecutionEvent(lifecycle, { type: 'RESUME' }, now)
    expect(lifecycle.state).toBe('QUEUED')
    expect(lifecycle.deferredUntil).toBeNull()
  })

  it('rejects completing undiscovered work and deferring into the past', () => {
    expect(() =>
      applyExecutionEvent(DISCOVERED_EXECUTION, { type: 'COMPLETE', outcome: 'POSITIVE', actorRepId: 'rep-1' }, now),
    ).toThrow()
    expect(() =>
      applyExecutionEvent(
        applyExecutionEvent(DISCOVERED_EXECUTION, { type: 'QUEUE' }, now),
        { type: 'DEFER', until: new Date(NOW_MS - 1000).toISOString() },
        now,
      ),
    ).toThrow()
  })

  it('never reopens a terminal lifecycle', () => {
    const dismissed = applyExecutionEvent(DISCOVERED_EXECUTION, { type: 'DISMISS', reason: 'not a fit' }, now)
    expect(dismissed.state).toBe('DISMISSED')
    expect(() => applyExecutionEvent(dismissed, { type: 'START' }, now)).toThrow()
  })

  it('recommends the follow-up decision implied by the outcome', () => {
    const queue = fixtureQueue()
    const meeting = queue.find((row) => row.leadId === MEETING_LEAD)!
    const problem = queue.find((row) => row.leadId === TONY_LEAD)!

    expect(recommendFollowUp(meeting, 'POSITIVE')).toBe('ADVANCE')
    expect(recommendFollowUp(problem, 'POSITIVE')).toBe('NURTURE')
    expect(recommendFollowUp(meeting, 'NO_RESPONSE')).toBe('NURTURE')
    expect(recommendFollowUp(meeting, 'NEGATIVE')).toBe('CLOSE')
  })

  it('derives execution state from the canonical task status', () => {
    expect(deriveExecutionState('OPEN')).toBe('QUEUED')
    expect(deriveExecutionState('IN_PROGRESS')).toBe('PREPARING')
    expect(deriveExecutionState('WAITING')).toBe('DEFERRED')
    expect(deriveExecutionState('DONE')).toBe('COMPLETED')
    expect(deriveExecutionState('CANCELLED')).toBe('DISMISSED')
  })
})

describe('V14.2 execution — idempotent task creation', () => {
  function memoryStore() {
    const tasks: RecoveryTaskSnapshot[] = []
    const created: Array<{ plan: ReturnType<typeof planRecoveryExecution> }> = []
    let seq = 0
    const store: RecoveryExecutionStore & { created: typeof created } = {
      created,
      async listRecoveryTasks() {
        return tasks.map((task) => ({ ...task }))
      },
      async createRecoveryTask({ plan }) {
        const id = `task-${++seq}`
        tasks.push({ id, dedupeKey: plan!.dedupeKey, status: 'OPEN' })
        created.push({ plan })
        return { id }
      },
    }
    return { store, tasks }
  }

  it('creates one task per opportunity on the first run and none on the second', async () => {
    const queue = fixtureQueue()
    const { store, tasks } = memoryStore()

    const first = await syncRecoveryExecutions(store, queue, { orgId: 'org-1', now: NOW })
    expect(first.created).toBe(4)
    expect(first.existing).toBe(0)
    expect(first.plans).toHaveLength(4)
    expect(first.failed).toBe(0)
    expect(tasks).toHaveLength(4)

    const second = await syncRecoveryExecutions(store, queue, { orgId: 'org-1', now: NOW })
    expect(second.created).toBe(0)
    expect(second.existing).toBe(4)
    expect(second.plans).toHaveLength(0)
    expect(tasks).toHaveLength(4)

    // The first run's keys are exactly what the second run recognised.
    const firstKeys = first.tasks.map((task) => task.dedupeKey).sort()
    expect(tasks.map((task) => task.dedupeKey).sort()).toEqual(firstKeys)
  })

  it('does not recreate a task whose opportunity was resolved or dismissed', async () => {
    const queue = fixtureQueue()
    const { store, tasks } = memoryStore()

    await syncRecoveryExecutions(store, queue, { orgId: 'org-1', now: NOW })
    tasks[0].status = 'DONE'
    tasks[1].status = 'CANCELLED'

    const replay = await syncRecoveryExecutions(store, queue, { orgId: 'org-1', now: NOW })
    expect(replay.created).toBe(0)
    expect(replay.existing).toBe(4)
  })

  it('skips review entries and plans without an owner', async () => {
    const queue = fixtureQueue()
    const unownedIndex = queue.findIndex((row) => row.leadId === BUYING_LEAD)
    queue[unownedIndex] = { ...queue[unownedIndex], assignedBd: null }

    const plans = selectNewRecoveryPlans(queue, [], { now: NOW })
    expect(plans.map((plan) => plan.leadId)).not.toContain(DECLINED_LEAD)
    const unowned = plans.find((plan) => plan.leadId === BUYING_LEAD)!
    expect(unowned.assignedOwnerRepId).toBeNull()

    const { store } = memoryStore()
    const report = await syncRecoveryExecutions(store, queue, { orgId: 'org-1', now: NOW })
    expect(report.created).toBe(3)
    expect(report.skippedUnowned).toBe(1)
  })
})

describe('V14.2 execution — queue removal', () => {
  it('removes a resolved opportunity from the urgent queue', () => {
    const queue = fixtureQueue()
    const states = new Map<string, ExecutionState>([[keyOf(queue, MEETING_LEAD), 'COMPLETED']])

    const { opportunities, removed } = partitionRecoveryQueue(queue, states)
    expect(removed.map((row) => row.leadId)).toEqual([MEETING_LEAD])
    expect(opportunities.find((row) => row.leadId === MEETING_LEAD)).toBeUndefined()
    expect(opportunities.find((row) => row.leadId === DECLINED_LEAD)?.review).toBe('DO_NOT_REOPEN')
  })

  it('removes a deferred opportunity while it waits', () => {
    const queue = fixtureQueue()
    const states = new Map<string, ExecutionState>([[keyOf(queue, TONY_LEAD), 'DEFERRED']])

    const { opportunities, removed } = partitionRecoveryQueue(queue, states)
    expect(removed.map((row) => row.leadId)).toEqual([TONY_LEAD])
    expect(opportunities).toHaveLength(4)
  })

  it('removes a dismissed opportunity permanently', () => {
    const queue = fixtureQueue()
    const states = new Map<string, ExecutionState>([[keyOf(queue, AHMED_LEAD), 'DISMISSED']])

    const { opportunities, removed } = partitionRecoveryQueue(queue, states)
    expect(removed.map((row) => row.leadId)).toEqual([AHMED_LEAD])
    expect(opportunities).toHaveLength(4)
  })

  it('brings the opportunity back when a deferral resumes', () => {
    const queue = fixtureQueue()
    const key = keyOf(queue, BUYING_LEAD)
    const deferred = partitionRecoveryQueue(queue, new Map([[key, 'DEFERRED']]))
    expect(deferred.opportunities.find((row) => row.leadId === BUYING_LEAD)).toBeUndefined()

    // The same opportunity, now resumed to QUEUED, stays in the urgent queue.
    const resumed = partitionRecoveryQueue(queue, new Map([[key, 'QUEUED']]))
    expect(resumed.opportunities.find((row) => row.leadId === BUYING_LEAD)).toBeTruthy()
  })

  it('keeps an untouched opportunity in the queue', () => {
    const queue = fixtureQueue()
    const { opportunities, removed } = partitionRecoveryQueue(queue, new Map())
    expect(removed).toEqual([])
    expect(opportunities.filter((row) => !row.review)).toHaveLength(4)
  })
})
