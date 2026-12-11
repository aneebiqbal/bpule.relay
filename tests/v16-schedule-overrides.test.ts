/**
 * V16 durable scheduling contracts.
 *
 *   1. dated overrides resolve with precedence: pause > exception > plan, and a
 *      future-dated intent never touches an earlier day;
 *   2. Work Setup persists overrides transactionally and round-trips them;
 *   3. the canonical accountability/plan reads merge the same overrides, so
 *      Work Setup, Team Today and Rep Today agree;
 *   4. template copy duplicates only the shape and keeps recurrence idempotent.
 */
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'
import { getOrganizationDailySummary } from '@/lib/execution/accountability'
import { loadDailyPlanProgress } from '@/lib/targets/load-plan-progress'
import {
  pauseLane,
  resolveLaneSchedule,
  resolveScheduleDay,
  setLaneException,
  type ScheduledTargetLane,
} from '@/lib/targets/schedule'
import { assembleWorkSetup } from '@/lib/operations/work-setup'
import { computeAccountRevision, saveWorkSetup } from '@/lib/operations/work-setup-write'
import { copyTaskTemplate } from '@/lib/tasks/template-copy'
import { recurrenceTaskKey } from '@/lib/tasks/assignment'
import { createFakeSupabase } from './helpers/fake-supabase'

const ORG = '11111111-1111-1111-1111-111111111111'
const IDENTITY = 'id-account'
const PROFILE = 'profile-1'
const PRIMARY = 'rep-primary'
const OPERATOR = 'rep-operator'
const TODAY = '2026-12-25'
const TOMORROW = '2026-12-26'

function lane(over: Partial<ScheduledTargetLane> = {}): ScheduledTargetLane {
  return {
    activityType: 'dm',
    targetCount: 30,
    targetable: true,
    effectiveFrom: '2026-01-01',
    effectiveUntil: null,
    active: true,
    ...over,
  }
}

describe('V16 override resolution', () => {
  it('applies a pause over the plan and an exception as that day’s count', () => {
    const lanes = [lane()]
    const paused = resolveLaneSchedule({
      lanes,
      activityType: 'dm',
      date: TODAY,
      overrides: pauseLane('dm', TODAY, TODAY, 'holiday'),
    })
    expect(paused.state).toBe('paused')
    expect(paused.targetCount).toBeNull()

    const exception = resolveLaneSchedule({
      lanes,
      activityType: 'dm',
      date: TODAY,
      overrides: [setLaneException('dm', TODAY, 7, 'event')],
    })
    expect(exception.state).toBe('override')
    expect(exception.targetCount).toBe(7)
  })

  it('never leaks an override into another date, so history is preserved', () => {
    const lanes = [lane({ targetCount: 30 })]
    const overrides = [setLaneException('dm', TODAY, 5)]
    expect(resolveLaneSchedule({ lanes, activityType: 'dm', date: '2026-12-24', overrides }).targetCount).toBe(30)
    expect(resolveLaneSchedule({ lanes, activityType: 'dm', date: TOMORROW, overrides }).targetCount).toBe(30)
  })

  it('a future-dated change leaves every earlier requirement untouched', () => {
    const futurePlan = lane({ targetCount: 50, effectiveFrom: TOMORROW })
    const currentPlan = lane({ targetCount: 30, effectiveFrom: '2026-01-01', effectiveUntil: '2026-12-25' })
    const day = resolveScheduleDay({ lanes: [currentPlan, futurePlan], date: TODAY })
    expect(day.requirement).toBe(30)
    const next = resolveScheduleDay({ lanes: [currentPlan, futurePlan], date: TOMORROW })
    expect(next.requirement).toBe(50)
  })
})

function seedWorkSetup(overridesSeed: Array<Record<string, unknown>> = []) {
  return createFakeSupabase({
    revenue_identities: [
      { id: IDENTITY, organization_id: ORG, profile_id: PROFILE, identity_name: 'Acct', channel: 'linkedin', status: 'active' },
    ],
    reps: [
      { id: PRIMARY, organization_id: ORG },
      { id: OPERATOR, organization_id: ORG },
    ],
    profile_coverage: [
      { id: 'pc-1', organization_id: ORG, profile_id: PROFILE, rep_id: PRIMARY, role: 'PRIMARY', priority: 1, active: true },
    ],
    identity_assignments: [
      { id: 'ia-1', organization_id: ORG, revenue_identity_id: IDENTITY, rep_id: PRIMARY, assigned_by: 'admin' },
    ],
    daily_target_plans: [
      { id: 'plan-dm', organization_id: ORG, revenue_identity_id: IDENTITY, activity_type: 'dm', target_count: 30, targetable: true, active: true, effective_from: '2026-01-01' },
    ],
    daily_plan_allocations: [],
    schedule_overrides: overridesSeed,
    accountability_audit_log: [],
    coverage_events: [],
    responsibility_acknowledgements: [],
  })
}

function workSetupInput(overrides?: Array<{ activityType: string; date: string; targetCount: number | null; reason?: string }>) {
  return {
    orgId: ORG,
    identityId: IDENTITY,
    primaryRepId: PRIMARY,
    operators: [{ repId: OPERATOR }],
    backups: [],
    actorRepId: PRIMARY,
    targets: [{ activityType: 'dm' as const, targetCount: 30 }],
    overrides,
  }
}

describe('V16 Work Setup override persistence', () => {
  it('stores one row per intent date inside the same transaction', async () => {
    const fake = seedWorkSetup()
    const result = await saveWorkSetup(
      fake.client as unknown as DbClient,
      workSetupInput([
        { activityType: 'dm', date: TODAY, targetCount: null, reason: 'holiday' },
        { activityType: 'dm', date: TOMORROW, targetCount: 7 },
      ]),
    )
    expect(result.ok).toBe(true)
    const rows = fake.tables.schedule_overrides
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.effective_from === TODAY)).toMatchObject({
      organization_id: ORG,
      revenue_identity_id: IDENTITY,
      activity_type: 'dm',
      target_count: null,
      reason: 'holiday',
    })
    expect(rows.find((row) => row.effective_from === TOMORROW)?.target_count).toBe(7)
  })

  it('is idempotent: saving the same intents twice keeps exactly one row each', async () => {
    const fake = seedWorkSetup()
    const client = fake.client as unknown as DbClient
    await saveWorkSetup(client, workSetupInput([{ activityType: 'dm', date: TODAY, targetCount: 4 }]))
    await saveWorkSetup(client, workSetupInput([{ activityType: 'dm', date: TODAY, targetCount: 4 }]))
    expect(fake.tables.schedule_overrides).toHaveLength(1)
  })

  it('an empty list clears stored overrides', async () => {
    const fake = seedWorkSetup()
    const client = fake.client as unknown as DbClient
    await saveWorkSetup(client, workSetupInput([{ activityType: 'dm', date: TODAY, targetCount: 4 }]))
    const cleared = await saveWorkSetup(client, workSetupInput([]))
    expect(cleared.ok).toBe(true)
    expect(fake.tables.schedule_overrides).toHaveLength(0)
  })

  it('omitted overrides are left untouched (partial update)', async () => {
    const fake = seedWorkSetup([
      { id: 'so-1', organization_id: ORG, revenue_identity_id: IDENTITY, activity_type: 'dm', effective_from: TODAY, effective_until: TODAY, target_count: null },
    ])
    const result = await saveWorkSetup(fake.client as unknown as DbClient, workSetupInput())
    expect(result.ok).toBe(true)
    expect(fake.tables.schedule_overrides).toHaveLength(1)
  })

  it('rejects a duplicate lane/date intent without writing anything', async () => {
    const fake = seedWorkSetup()
    const before = JSON.stringify(fake.tables)
    const result = await saveWorkSetup(
      fake.client as unknown as DbClient,
      workSetupInput([
        { activityType: 'dm', date: TODAY, targetCount: 3 },
        { activityType: 'dm', date: TODAY, targetCount: 4 },
      ]),
    )
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/duplicate/i)
    expect(JSON.stringify(fake.tables)).toBe(before)
  })

  it('feeds the optimistic-concurrency revision', async () => {
    const fake = seedWorkSetup()
    const client = fake.client as unknown as DbClient
    const before = await computeAccountRevision(client, ORG, IDENTITY, PROFILE)
    await saveWorkSetup(client, workSetupInput([{ activityType: 'dm', date: TODAY, targetCount: 2 }]))
    const after = await computeAccountRevision(client, ORG, IDENTITY, PROFILE)
    expect(after).not.toBe(before)
  })
})

function seedAccountability(overrides: Array<Record<string, unknown>>) {
  return createFakeSupabase({
    revenue_identities: [
      { id: IDENTITY, organization_id: ORG, profile_id: PROFILE, identity_name: 'Acct', channel: 'linkedin', status: 'active' },
    ],
    reps: [
      { id: PRIMARY, organization_id: ORG, name: 'Primary' },
      { id: OPERATOR, organization_id: ORG, name: 'Operator' },
    ],
    profile_coverage: [
      { id: 'pc-1', organization_id: ORG, profile_id: PROFILE, rep_id: PRIMARY, role: 'PRIMARY', priority: 1, active: true },
      { id: 'pc-2', organization_id: ORG, profile_id: PROFILE, rep_id: OPERATOR, role: 'OPERATOR', priority: 2, active: true },
    ],
    daily_target_plans: [
      { id: 'plan-dm', organization_id: ORG, revenue_identity_id: IDENTITY, activity_type: 'dm', target_count: 30, targetable: true, active: true, effective_from: '2026-01-01', effective_until: null },
    ],
    daily_plan_allocations: [
      { id: 'a1', organization_id: ORG, plan_id: 'plan-dm', rep_id: OPERATOR, target_count: 8, active: true },
    ],
    schedule_overrides: overrides,
  })
}

describe('V16 canonical reads merge overrides', () => {
  it('a pause removes the lane from tracked/requirement and inert its allocation', async () => {
    const fake = seedAccountability([
      { id: 'so-1', organization_id: ORG, revenue_identity_id: IDENTITY, activity_type: 'dm', effective_from: TODAY, effective_until: TODAY, target_count: null, reason: 'leave' },
    ])
    const summary = await getOrganizationDailySummary(fake.client as unknown as DbClient, { orgId: ORG, businessDate: TODAY })
    expect(summary.tracked).toBe(0)
    expect(summary.requirement).toBe(0)
    expect(summary.assigned).toBe(0)
    expect(summary.lanes[0].override).toMatchObject({ targetCount: null, reason: 'leave' })
  })

  it('an exception replaces only that day’s count', async () => {
    const fake = seedAccountability([
      { id: 'so-1', organization_id: ORG, revenue_identity_id: IDENTITY, activity_type: 'dm', effective_from: TODAY, effective_until: TODAY, target_count: 7 },
    ])
    const summary = await getOrganizationDailySummary(fake.client as unknown as DbClient, { orgId: ORG, businessDate: TODAY })
    expect(summary.requirement).toBe(7)
    expect(summary.tracked).toBe(7)
    // The operator's explicit share still counts as personal expectation.
    expect(summary.reps.find((rep) => rep.repId === OPERATOR)?.assigned).toBe(8)
  })

  it('ignores an override dated after the queried business date', async () => {
    const fake = seedAccountability([
      { id: 'so-1', organization_id: ORG, revenue_identity_id: IDENTITY, activity_type: 'dm', effective_from: TOMORROW, effective_until: TOMORROW, target_count: null },
    ])
    const summary = await getOrganizationDailySummary(fake.client as unknown as DbClient, { orgId: ORG, businessDate: TODAY })
    expect(summary.requirement).toBe(30)
    expect(summary.lanes[0].override).toBeNull()
  })

  it('the plan-progress read agrees with the ledger read', async () => {
    const fake = seedAccountability([
      { id: 'so-1', organization_id: ORG, revenue_identity_id: IDENTITY, activity_type: 'dm', effective_from: TODAY, effective_until: null, target_count: 7 },
    ])
    const progress = await loadDailyPlanProgress(fake.client as unknown as DbClient, { orgId: ORG, businessDate: TODAY })
    const lane = progress.find((row) => row.identityId === IDENTITY)?.lanes.find((row) => row.activityType === 'dm')
    expect(lane?.targetCount).toBe(7)
    expect(lane?.override?.targetCount).toBe(7)
  })
})

describe('V16 Work Setup payload round-trip', () => {
  it('returns stored overrides on the row so the editor can re-render them', () => {
    const overrides = [
      { activityType: 'dm', date: TODAY, targetCount: null, reason: 'holiday' },
      { activityType: 'dm', date: TOMORROW, targetCount: 7 },
    ]
    const payload = assembleWorkSetup({
      businessDate: TODAY,
      timezone: 'UTC',
      reps: [{ id: PRIMARY, name: 'Primary' }],
      identities: [{ id: IDENTITY, identityName: 'Acct', channel: 'linkedin', profileId: PROFILE, status: 'active' }],
      lanes: [],
      profiles: [
        {
          profileId: PROFILE,
          profileName: 'Profile',
          identityIds: [IDENTITY],
          primaryRepId: PRIMARY,
          primaryRepName: 'Primary',
          operators: [],
          backups: [],
        },
      ],
      populations: {
        tracked: 0,
        requirement: 0,
        trackedNonTargetable: 0,
        assigned: 0,
        personal: 0,
        unseatedAllocationUnits: 0,
        unallocated: 0,
        requirementAssigned: 0,
        requirementUnallocated: 0,
        completed: 0,
      },
      overdueTasks: 0,
      revisions: new Map<string, string>(),
      overridesByIdentity: new Map([[IDENTITY, overrides]]),
    })
    expect(payload.rows.find((row) => row.identityId === IDENTITY)?.overrides).toEqual(overrides)
  })
})

const AUTH: AuthContext = {
  repId: 'mgr-1',
  orgId: ORG,
  orgName: 'Org',
  organizationRole: 'MANAGER',
  teamMemberships: [],
  managedTeamIds: [],
  memberTeamIds: [],
  capabilities: new Set(),
  isOwner: false,
  isAdmin: false,
  isManager: true,
  isMember: false,
}

function seedTemplate() {
  return createFakeSupabase({
    task_templates: [
      {
        id: 'tpl-source',
        organization_id: ORG,
        name: 'LinkedIn follow-up',
        kind: 'FOLLOW_UP',
        title: 'Follow up with the lead',
        description: null,
        priority: 'NORMAL',
        quantity_target: 5,
        recurrence: 'WEEKDAYS',
        assignee_rep_ids: ['rep-a'],
        profile_id: 'profile-source',
        revenue_identity_id: 'id-source',
        lead_id: 'lead-source',
        due_offset_days: 1,
        active: true,
        created_by_rep_id: 'mgr-1',
      },
    ],
    profiles: [
      { id: 'profile-target', organization_id: ORG },
      { id: 'profile-other-org', organization_id: 'other-org' },
    ],
    reps: [{ id: 'rep-a', organization_id: ORG }],
    assigned_tasks: [{ id: 'task-1', organization_id: ORG, recurrence_key: 'tpl-source:2026-12-25:rep-a' }],
  })
}

describe('V16 template copy', () => {
  it('copies the shape to the target profile and leaves generated tasks alone', async () => {
    const fake = seedTemplate()
    const copy = await copyTaskTemplate(fake.client as unknown as DbClient, AUTH, 'tpl-source', 'profile-target')
    expect(copy.id).not.toBe('tpl-source')
    expect(copy.profile_id).toBe('profile-target')
    expect(copy.revenue_identity_id).toBeNull()
    expect(copy.kind).toBe('FOLLOW_UP')
    expect(copy.quantity_target).toBe(5)
    expect(copy.recurrence).toBe('WEEKDAYS')
    expect(copy.assignee_rep_ids).toEqual(['rep-a'])
    expect(fake.tables.assigned_tasks).toHaveLength(1)
    expect(fake.tables.task_templates).toHaveLength(2)
  })

  it('keeps recurrence idempotent: a fresh template id means fresh keys', () => {
    const sourceKey = recurrenceTaskKey('tpl-source', TODAY, 'rep-a')
    const copyKey = recurrenceTaskKey('tpl-copy', TODAY, 'rep-a')
    expect(sourceKey).toBe('tpl-source:2026-12-25:rep-a')
    expect(copyKey).not.toBe(sourceKey)
  })

  it('refuses a profile outside the organization', async () => {
    const fake = seedTemplate()
    await expect(
      copyTaskTemplate(fake.client as unknown as DbClient, AUTH, 'tpl-source', 'profile-other-org'),
    ).rejects.toThrow(/profile not found/i)
  })

  it('refuses a non-manager', async () => {
    const fake = seedTemplate()
    await expect(
      copyTaskTemplate(fake.client as unknown as DbClient, { ...AUTH, isManager: false }, 'tpl-source', 'profile-target'),
    ).rejects.toThrow(/only managers/i)
  })
})
