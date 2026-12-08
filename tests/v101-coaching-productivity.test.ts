/**
 * V10.1 — automatic coaching and daily BD productivity.
 *
 * Pins the contracts:
 *   - a manager review opens ONE idempotent coaching task
 *   - a repeated lost-no-reply outcome opens ONE idempotent coaching task
 *   - workload flags overload from the ONE capacity projection
 *   - overdue work lists overdue tasks and due follow-ups
 *   - every actionable task has an owner; a gap is surfaced, never auto-fixed
 */
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import { createFakeSupabase } from './helpers/fake-supabase'
import {
  OUTCOME_COACHING_THRESHOLD,
  OUTCOME_COACHING_TITLE,
  countLostNoReplyOutcomes,
  maybeOpenCoachingFromOutcome,
  maybeOpenCoachingFromReview,
  personalizedTasks,
} from '@/lib/training/coaching'
import { projectRepReadiness, type TrainingProgressRow } from '@/lib/training/service'
import {
  dailyPlan,
  listOverdueWork,
  listUnassignedWork,
  workloadSummary,
} from '@/lib/training/workload'

const ORG = 'org-v101'
const REP = 'rep-1'
const MANAGER = 'mgr-1'
const NOW = new Date('2026-12-14T12:00:00.000Z')
const DAY_MS = 86_400_000

function asClient(fake: ReturnType<typeof createFakeSupabase>): DbClient {
  return fake.client as unknown as DbClient
}

function repRow(id: string, name: string) {
  return { id, organization_id: ORG, name }
}

function seedProgress(exerciseId: string, status: string) {
  return {
    organization_id: ORG,
    rep_id: REP,
    exercise_id: exerciseId,
    status,
    score: null,
    answer: null,
    feedback: null,
    reviewed_by: null,
    completed_at: null,
    curriculum_version: null,
  }
}

function toProgressRow(row: { exercise_id: string; status: string }): TrainingProgressRow {
  return {
    exerciseId: row.exercise_id,
    status: row.status as TrainingProgressRow['status'],
    score: null,
    answer: null,
    feedback: null,
    reviewedBy: null,
    completedAt: null,
  }
}

function lostLead(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    organization_id: ORG,
    company: `Co ${id}`,
    owner_rep_id: REP,
    status: 'lost',
    archived: false,
    is_test: false,
    ...overrides,
  }
}

function lostNoReplyConversation(leadId: string, now: Date, overrides: Record<string, unknown> = {}) {
  return {
    id: `cs-${leadId}`,
    organization_id: ORG,
    lead_id: leadId,
    stage: 'lost',
    last_sent_at: new Date(now.getTime() - 5 * DAY_MS).toISOString(),
    last_reply_at: null,
    won_at: null,
    lost_at: new Date(now.getTime() - 2 * DAY_MS).toISOString(),
    ...overrides,
  }
}

describe('review → coaching', () => {
  it('opens one coaching task and replays idempotently', async () => {
    const fake = createFakeSupabase({
      reps: [repRow(REP, 'Rita'), repRow(MANAGER, 'Mo')],
      training_progress: [
        seedProgress('d1-e1', 'needs_coaching'),
        seedProgress('d1-e2', 'passed'),
      ],
    })
    const client = asClient(fake)

    const first = await maybeOpenCoachingFromReview(client, ORG, REP, 'd1-e1', 'needs_coaching', MANAGER)
    expect(first?.created).toBe(true)
    expect(first?.taskId).toBeTruthy()

    const replay = await maybeOpenCoachingFromReview(client, ORG, REP, 'd1-e1', 'needs_coaching', MANAGER)
    expect(replay?.created).toBe(false)
    expect(replay?.taskId).toBe(first?.taskId)
    expect(fake.tables.assigned_tasks).toHaveLength(1)
    expect(fake.tables.assigned_tasks[0]).toMatchObject({
      organization_id: ORG,
      assignee_rep_id: REP,
      kind: 'REVIEW',
      status: 'OPEN',
    })
  })

  it('opens nothing when the review left no weak day and no coaching flag', async () => {
    // Every exercise passed: no weak days, so a `passed` review is a no-op.
    const rows: TrainingProgressRow[] = []
    for (let day = 1; day <= 8; day += 1) {
      for (let exercise = 1; exercise <= 3; exercise += 1) {
        rows.push(seedProgress(`d${day}-e${exercise}`, 'passed'))
      }
    }
    const fake = createFakeSupabase({
      reps: [repRow(REP, 'Rita'), repRow(MANAGER, 'Mo')],
      training_progress: rows,
    })
    const client = asClient(fake)

    const result = await maybeOpenCoachingFromReview(client, ORG, REP, 'd1-e1', 'passed', MANAGER)
    expect(result).toBeNull()
    expect(fake.tables.assigned_tasks ?? []).toHaveLength(0)
  })

  it('derives deterministic personalized tasks from weak skills', () => {
    const rows = [
      seedProgress('d1-e1', 'passed'),
      seedProgress('d2-e1', 'needs_coaching'),
    ].map(toProgressRow)
    const readiness = projectRepReadiness(rows)
    const tasks = personalizedTasks(rows, readiness)

    expect(tasks.length).toBe(readiness.weakDays.length)
    expect(tasks[0]).toMatchObject({ day: 1, skills: ['positioning', 'product knowledge'] })
    // Passed exercises are not reheated; the day still needs its remaining work.
    expect(tasks[0].exercises.map((exercise) => exercise.id)).not.toContain('d1-e1')
    expect(tasks.map((task) => task.day)).toEqual([...tasks.map((task) => task.day)].sort((a, b) => a - b))
  })
})

describe('outcome → coaching', () => {
  it('stays closed below the threshold and opens one idempotent task at it', async () => {
    const fake = createFakeSupabase({
      reps: [repRow(REP, 'Rita'), repRow(MANAGER, 'Mo')],
      leads: [lostLead('lead-1'), lostLead('lead-2')],
      conversation_states: [
        lostNoReplyConversation('lead-1', NOW),
        lostNoReplyConversation('lead-2', NOW),
      ],
    })
    const client = asClient(fake)

    expect(await countLostNoReplyOutcomes(client, ORG, REP, NOW)).toBe(2)
    const below = await maybeOpenCoachingFromOutcome(client, ORG, REP, MANAGER, NOW)
    expect(below.created).toBe(false)
    expect(below.taskId).toBeNull()
    expect(fake.tables.assigned_tasks ?? []).toHaveLength(0)

    fake.tables.leads.push(lostLead('lead-3'))
    fake.tables.conversation_states.push(lostNoReplyConversation('lead-3', NOW))
    expect(await countLostNoReplyOutcomes(client, ORG, REP, NOW)).toBe(OUTCOME_COACHING_THRESHOLD)

    const opened = await maybeOpenCoachingFromOutcome(client, ORG, REP, MANAGER, NOW)
    expect(opened.created).toBe(true)
    expect(opened.taskId).toBeTruthy()
    expect(fake.tables.assigned_tasks[0]).toMatchObject({
      organization_id: ORG,
      assignee_rep_id: REP,
      kind: 'REVIEW',
      title: OUTCOME_COACHING_TITLE,
      status: 'OPEN',
    })

    const replay = await maybeOpenCoachingFromOutcome(client, ORG, REP, MANAGER, NOW)
    expect(replay.created).toBe(false)
    expect(replay.taskId).toBe(opened.taskId)
    expect(fake.tables.assigned_tasks).toHaveLength(1)
  })

  it('ignores losses that got a reply or fell outside the window', async () => {
    const old = new Date(NOW.getTime() - 31 * DAY_MS).toISOString()
    const fake = createFakeSupabase({
      reps: [repRow(REP, 'Rita')],
      leads: [lostLead('lead-replied'), lostLead('lead-old'), lostLead('lead-no-send')],
      conversation_states: [
        lostNoReplyConversation('lead-replied', NOW, { last_reply_at: new Date(NOW.getTime() - DAY_MS).toISOString() }),
        lostNoReplyConversation('lead-old', NOW, { lost_at: old }),
        lostNoReplyConversation('lead-no-send', NOW, { last_sent_at: null }),
      ],
    })
    const client = asClient(fake)
    expect(await countLostNoReplyOutcomes(client, ORG, REP, NOW)).toBe(0)
  })
})

describe('workload summary', () => {
  function catalogSeed() {
    return {
      execution_channels: [
        {
          id: 'ch-1',
          organization_id: null,
          slug: 'linkedin',
          name: 'LinkedIn',
          template: 'linkedin',
          operation_mode: 'relay_native',
          enabled: true,
          identity_requirements: {},
          revision: 1,
        },
      ],
      execution_activity_definitions: [
        {
          id: 'def-1',
          channel_id: 'ch-1',
          organization_id: null,
          key: 'application',
          label: 'Application',
          counting_mode: 'unique_verified_event',
          evidence_policy: 'provider_event_id',
          targetable: true,
          enabled: true,
          effort_minutes: 20,
          recording_modes: [],
          duplicate_policy: 'idempotent_source_event',
          outcome_class: null,
          version: 1,
          effective_from: '2026-01-01',
          effective_until: null,
        },
      ],
      revenue_identities: [
        { id: 'id-1', organization_id: ORG, identity_name: 'A', channel: 'linkedin', channel_id: null, profile_id: null, status: 'active' },
      ],
      identity_assignments: [
        { id: 'as-1', organization_id: ORG, revenue_identity_id: 'id-1', rep_id: REP, role: 'PRIMARY', priority: 0 },
      ],
      daily_target_plans: [
        {
          id: 'plan-1',
          organization_id: ORG,
          revenue_identity_id: 'id-1',
          activity_type: 'application',
          target_count: 20,
          targetable: true,
          effective_from: '2026-01-01',
          effective_until: null,
          active: true,
        },
      ],
    }
  }

  it('flags the rep whose planned minutes exceed available minutes', async () => {
    const fake = createFakeSupabase({
      ...catalogSeed(),
      reps: [repRow(REP, 'Rita'), repRow('rep-2', 'Sam')],
      rep_capacity_settings: [
        { id: 'cap-1', organization_id: ORG, rep_id: REP, available_minutes: 60 },
        { id: 'cap-2', organization_id: ORG, rep_id: 'rep-2', available_minutes: 480 },
      ],
      assigned_tasks: [
        {
          id: 'task-1',
          organization_id: ORG,
          assignee_rep_id: REP,
          title: 'Overdue work',
          kind: 'REVIEW',
          status: 'OPEN',
          due_at: new Date(NOW.getTime() - DAY_MS).toISOString(),
        },
      ],
    })
    const client = asClient(fake)

    const rows = await workloadSummary(client, ORG, { businessDate: '2026-12-14', now: NOW })
    const rita = rows.find((row) => row.repId === REP)!
    const sam = rows.find((row) => row.repId === 'rep-2')!

    expect(rita.overloaded).toBe(true)
    expect(rita.capacity.status).toBe('overloaded')
    expect(rita.capacity.plannedMinutes).toBe(400)
    expect(rita.openTasks).toBe(1)
    expect(rita.overdueTasks).toBe(1)
    expect(sam.overloaded).toBe(false)
    expect(sam.capacity.plannedMinutes).toBe(0)
  })
})

describe('overdue work', () => {
  it('lists overdue tasks and follow-ups due, oldest first', async () => {
    const fake = createFakeSupabase({
      reps: [repRow(REP, 'Rita')],
      assigned_tasks: [
        {
          id: 'task-old',
          organization_id: ORG,
          assignee_rep_id: REP,
          title: 'Old task',
          kind: 'REVIEW',
          status: 'OPEN',
          due_at: new Date(NOW.getTime() - 3 * DAY_MS).toISOString(),
        },
        {
          id: 'task-future',
          organization_id: ORG,
          assignee_rep_id: REP,
          title: 'Future task',
          kind: 'REVIEW',
          status: 'OPEN',
          due_at: new Date(NOW.getTime() + DAY_MS).toISOString(),
        },
        {
          id: 'task-done',
          organization_id: ORG,
          assignee_rep_id: REP,
          title: 'Done task',
          kind: 'REVIEW',
          status: 'DONE',
          due_at: new Date(NOW.getTime() - 3 * DAY_MS).toISOString(),
        },
      ],
      leads: [
        {
          id: 'lead-1',
          organization_id: ORG,
          company: 'Acme',
          contact_name: 'Jo',
          company_key: 'acme',
          owner_rep_id: REP,
          revenue_identity_id: null,
          status: 'replied',
          archived: false,
          is_test: false,
        },
      ],
      conversation_states: [
        {
          id: 'cs-1',
          organization_id: ORG,
          lead_id: 'lead-1',
          stage: 'replied',
          last_sent_at: new Date(NOW.getTime() - 5 * DAY_MS).toISOString(),
          last_reply_at: null,
          next_followup_at: new Date(NOW.getTime() - DAY_MS).toISOString(),
          followup_count: 0,
          won_at: null,
          lost_at: null,
        },
      ],
    })
    const client = asClient(fake)

    const overdue = await listOverdueWork(client, ORG, NOW)
    expect(overdue.tasks).toHaveLength(1)
    expect(overdue.tasks[0]).toMatchObject({ taskId: 'task-old', repId: REP, daysOverdue: 3 })
    expect(overdue.followUps).toHaveLength(1)
    expect(overdue.followUps[0]).toMatchObject({ leadId: 'lead-1', repId: REP, company: 'Acme' })
  })
})

describe('ownership gaps', () => {
  it('surfaces open work whose assignee is missing or gone', async () => {
    const fake = createFakeSupabase({
      reps: [repRow(REP, 'Rita')],
      assigned_tasks: [
        {
          id: 'task-null',
          organization_id: ORG,
          assignee_rep_id: null,
          title: 'Orphan task',
          kind: 'REVIEW',
          status: 'OPEN',
          due_at: null,
        },
        {
          id: 'task-gone',
          organization_id: ORG,
          assignee_rep_id: 'rep-gone',
          title: 'Former rep task',
          kind: 'REVIEW',
          status: 'IN_PROGRESS',
          due_at: new Date(NOW.getTime() - DAY_MS).toISOString(),
        },
        {
          id: 'task-ok',
          organization_id: ORG,
          assignee_rep_id: REP,
          title: 'Owned task',
          kind: 'REVIEW',
          status: 'OPEN',
          due_at: null,
        },
      ],
    })
    const client = asClient(fake)

    const unassigned = await listUnassignedWork(client, ORG)
    expect(unassigned.map((task) => task.taskId).sort()).toEqual(['task-gone', 'task-null'])
    expect(unassigned.every((task) => !task.assigneeRepId || task.assigneeRepId === 'rep-gone')).toBe(true)
  })
})

describe('daily plan', () => {
  it('combines the canonical target progress with open work and readiness', async () => {
    const fake = createFakeSupabase({
      reps: [repRow(REP, 'Rita')],
      training_progress: [seedProgress('d1-e1', 'passed')],
      assigned_tasks: [
        {
          id: 'task-1',
          organization_id: ORG,
          assignee_rep_id: REP,
          title: 'Open task',
          kind: 'REVIEW',
          status: 'OPEN',
          due_at: null,
        },
      ],
    })
    const client = asClient(fake)

    const plans = await dailyPlan(client, ORG, { businessDate: '2026-12-14', now: NOW })
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({
      repId: REP,
      repName: 'Rita',
      businessDate: '2026-12-14',
      assigned: 0,
      completed: 0,
      remaining: 0,
      openTasks: 1,
      overdueTasks: 0,
    })
    expect(plans[0].weakDays.length).toBeGreaterThan(0)
  })
})
