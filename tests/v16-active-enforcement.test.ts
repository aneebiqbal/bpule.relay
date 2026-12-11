/**
 * V16 active-rep enforcement.
 *
 * Proves: an inactive rep never receives new work, recurring materialization
 * skips (never deletes) an inactive assignee, reactivation creates no
 * duplicates, and the authorized backup transfer is previewable and idempotent.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'
import { createFakeSupabase } from './helpers/fake-supabase'
import { isActiveRep, listActiveAssignableReps } from '@/lib/coverage/access'
import { createAssignedTask, reassignAssignedTask } from '@/lib/tasks/assigned-tasks'
import { materializeRecurringTasks } from '@/lib/tasks/assignment'
import { applyTransfer, isTransferableStatus, planTransfer, previewTransfer } from '@/lib/tasks/transfer'
import { executeHandoff, type HandoffInput } from '@/lib/handoff/service'
import { saveResponsibilityChain } from '@/lib/profiles/assignment'
import type { AssignedTaskRow } from '@/lib/tasks/types'

const ROOT = process.cwd()
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

function asClient(fake: ReturnType<typeof createFakeSupabase>): DbClient {
  return fake.client as unknown as DbClient
}

function auth(over: Partial<AuthContext> = {}): AuthContext {
  return {
    repId: 'mgr-1',
    orgId: 'org-active',
    orgName: 'Active Co',
    organizationRole: 'ADMIN',
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set<string>(),
    isOwner: false,
    isAdmin: true,
    isManager: false,
    isMember: false,
    ...over,
  }
}

function rep(id: string, active: boolean) {
  return { id, organization_id: 'org-active', name: id, active }
}

function task(over: Partial<AssignedTaskRow> = {}): AssignedTaskRow {
  return {
    id: 'task-1',
    organization_id: 'org-active',
    assignee_rep_id: 'rep-from',
    created_by_rep_id: 'mgr-1',
    lead_id: null,
    profile_id: null,
    revenue_identity_id: null,
    job_id: null,
    kind: 'CUSTOM',
    title: 'Outstanding work',
    description: null,
    priority: 'NORMAL',
    due_at: null,
    status: 'OPEN',
    waiting_on: null,
    waiting_note: null,
    transfer_requested_by: null,
    transfer_requested_to: null,
    transfer_reason: null,
    created_at: '2026-12-10T09:00:00.000Z',
    updated_at: '2026-12-10T09:00:00.000Z',
    completed_at: null,
    cancelled_at: null,
    cancel_reason: null,
    previous_assignee_rep_id: null,
    quantity_target: null,
    quantity_completed: 0,
    reminder_at: null,
    recurrence_key: null,
    recurrence_template_id: null,
    ...over,
  }
}

describe('isActiveRep / listActiveAssignableReps', () => {
  it('treats an explicit false as inactive and a legacy row as active', () => {
    expect(isActiveRep({ active: true })).toBe(true)
    expect(isActiveRep({ active: false })).toBe(false)
    expect(isActiveRep({})).toBe(true)
    expect(isActiveRep(null)).toBe(false)
  })

  it('lists only active reps, tenant-scoped', async () => {
    const fake = createFakeSupabase({
      reps: [
        rep('rep-a', true),
        rep('rep-b', false),
        { id: 'rep-other', organization_id: 'org-other', name: 'rep-other', active: true },
      ],
    })
    const rows = await listActiveAssignableReps(asClient(fake), 'org-active')
    expect(rows.map((row) => row.id)).toEqual(['rep-a'])
  })
})

describe('no new work reaches an inactive rep', () => {
  it('createAssignedTask rejects an inactive assignee', async () => {
    const fake = createFakeSupabase({ reps: [rep('rep-a', true), rep('rep-b', false)] })
    const client = asClient(fake)
    await expect(
      createAssignedTask(client, auth(), { assigneeRepId: 'rep-b', kind: 'CUSTOM', title: 'Work' }),
    ).rejects.toThrow(/inactive/i)
    expect(fake.tables.assigned_tasks ?? []).toHaveLength(0)
  })

  it('reassignAssignedTask rejects an inactive target', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-a', true), rep('rep-b', false)],
      assigned_tasks: [task({ id: 't-1', assignee_rep_id: 'rep-a' })],
    })
    await expect(
      reassignAssignedTask(asClient(fake), auth(), 't-1', 'rep-b'),
    ).rejects.toThrow(/inactive/i)
    expect((fake.tables.assigned_tasks ?? [])[0].assignee_rep_id).toBe('rep-a')
  })

  it('the task pickers already filter active reps', () => {
    expect(read('src/lib/tasks/load-unified-tasks.ts')).toMatch(/\.eq\('active', true\)/)
    expect(read('src/lib/operations/page-context.ts')).toMatch(/\.eq\('active', true\)/)
  })
})

describe('recurring materialization skips inactive assignees', () => {
  const TEMPLATE = {
    id: 'tpl-1',
    organization_id: 'org-active',
    name: 'Daily follow-up',
    kind: 'FOLLOW_UP' as const,
    title: 'Daily follow-up',
    description: null,
    priority: 'NORMAL' as const,
    quantity_target: null,
    recurrence: 'DAILY' as const,
    assignee_rep_ids: ['rep-active', 'rep-inactive'],
    profile_id: null,
    revenue_identity_id: null,
    lead_id: null,
    due_offset_days: 1,
    active: true,
    created_by_rep_id: 'mgr-1',
    created_at: '2026-12-10T09:00:00.000Z',
    updated_at: '2026-12-10T09:00:00.000Z',
  }

  it('creates only the active assignee occurrence', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-active', true), rep('rep-inactive', false)],
      task_templates: [TEMPLATE],
    })
    const result = await materializeRecurringTasks(asClient(fake), auth({ orgId: 'org-active' }), '2026-12-11')
    expect(result.created).toBe(1)
    const rows = fake.tables.assigned_tasks ?? []
    expect(rows).toHaveLength(1)
    expect(rows[0].assignee_rep_id).toBe('rep-active')
  })

  it('skips while inactive and creates exactly once after reactivation', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-a', false)],
      task_templates: [{ ...TEMPLATE, assignee_rep_ids: ['rep-a'] }],
    })
    const client = asClient(fake)
    const actor = auth({ orgId: 'org-active' })

    const first = await materializeRecurringTasks(client, actor, '2026-12-11')
    expect(first.created).toBe(0)
    expect(fake.tables.assigned_tasks ?? []).toHaveLength(0)

    // Reactivate: the day's occurrence appears once.
    ;(fake.tables.reps ?? [])[0].active = true
    const second = await materializeRecurringTasks(client, actor, '2026-12-11')
    expect(second.created).toBe(1)

    // A repeat run (or a deactivation/reactivation cycle) never duplicates it.
    const third = await materializeRecurringTasks(client, actor, '2026-12-11')
    expect(third.created).toBe(0)
    expect(fake.tables.assigned_tasks ?? []).toHaveLength(1)
  })

  it('never deletes an already-generated occurrence', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-a', false)],
      task_templates: [{ ...TEMPLATE, assignee_rep_ids: ['rep-a'] }],
      assigned_tasks: [
        task({
          id: 'existing-1',
          assignee_rep_id: 'rep-a',
          status: 'IN_PROGRESS',
          recurrence_key: 'tpl-1:2026-12-11:rep-a',
          recurrence_template_id: 'tpl-1',
        }),
      ],
    })
    const result = await materializeRecurringTasks(asClient(fake), auth({ orgId: 'org-active' }), '2026-12-11')
    expect(result.created).toBe(0)
    expect(fake.tables.assigned_tasks ?? []).toHaveLength(1)
    expect((fake.tables.assigned_tasks ?? [])[0].status).toBe('IN_PROGRESS')
  })
})

describe('authorized backup transfer', () => {
  it('planner eligibility: open work only, source-scoped, date-bounded', () => {
    const rows = [
      task({ id: 'open', status: 'OPEN' }),
      task({ id: 'progress', status: 'IN_PROGRESS' }),
      task({ id: 'waiting', status: 'WAITING' }),
      task({ id: 'done', status: 'DONE' }),
      task({ id: 'cancelled', status: 'CANCELLED' }),
      task({ id: 'other', status: 'OPEN', assignee_rep_id: 'rep-someone-else' }),
      task({ id: 'future', status: 'OPEN', due_at: '2026-12-20T17:00:00.000Z' }),
      task({ id: 'nodue', status: 'OPEN', due_at: null }),
    ]
    expect(isTransferableStatus('OPEN')).toBe(true)
    expect(isTransferableStatus('DONE')).toBe(false)

    const all = planTransfer(rows, 'rep-from')
    expect(all.map((row) => row.id).sort()).toEqual(['future', 'nodue', 'open', 'progress', 'waiting'])

    const bounded = planTransfer(rows, 'rep-from', '2026-12-19')
    expect(bounded.map((row) => row.id).sort()).toEqual(['nodue', 'open', 'progress', 'waiting'])

    const inclusive = planTransfer(rows, 'rep-from', '2026-12-20')
    expect(inclusive.map((row) => row.id).sort()).toEqual(['future', 'nodue', 'open', 'progress', 'waiting'])
  })

  it('preview shows the affected tasks without writing', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-from', false), rep('rep-to', true)],
      assigned_tasks: [
        task({ id: 't-open', status: 'OPEN' }),
        task({ id: 't-progress', status: 'IN_PROGRESS' }),
        task({ id: 't-waiting', status: 'WAITING' }),
        task({ id: 't-done', status: 'DONE', completed_at: '2026-12-10T10:00:00.000Z' }),
        task({ id: 't-cancelled', status: 'CANCELLED', cancelled_at: '2026-12-10T10:00:00.000Z' }),
      ],
    })
    const preview = await previewTransfer({
      client: asClient(fake),
      auth: auth(),
      fromRepId: 'rep-from',
      toRepId: 'rep-to',
    })
    expect(preview.count).toBe(3)
    expect(preview.tasks.map((row) => row.id).sort()).toEqual(['t-open', 't-progress', 't-waiting'])
    expect(fake.tables.assigned_tasks ?? []).toHaveLength(5)
  })

  it('apply moves open work, audits TASK_REASSIGNED, and is idempotent', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-from', false), rep('rep-to', true)],
      assigned_tasks: [
        task({ id: 't-open', status: 'OPEN' }),
        task({ id: 't-progress', status: 'IN_PROGRESS' }),
        task({ id: 't-waiting', status: 'WAITING', transfer_requested_to: 'rep-x', transfer_reason: 'leave' }),
        task({ id: 't-done', status: 'DONE', completed_at: '2026-12-10T10:00:00.000Z' }),
        task({ id: 't-cancelled', status: 'CANCELLED', cancelled_at: '2026-12-10T10:00:00.000Z' }),
      ],
    })
    const client = asClient(fake)
    const input = { client, auth: auth(), fromRepId: 'rep-from', toRepId: 'rep-to' }

    const result = await applyTransfer(input)
    expect(result.transferred).toBe(3)
    expect(result.preview.count).toBe(3)

    const rows = fake.tables.assigned_tasks ?? []
    const moved = rows.filter((row) => row.id.startsWith('t-') && ['t-open', 't-progress', 't-waiting'].includes(row.id))
    expect(moved.every((row) => row.assignee_rep_id === 'rep-to')).toBe(true)
    expect(moved.every((row) => row.previous_assignee_rep_id === 'rep-from')).toBe(true)
    // A pending handoff request is cleared by the transfer.
    expect(rows.find((row) => row.id === 't-waiting')?.transfer_requested_to).toBeNull()
    // Historical rows are untouched.
    expect(rows.find((row) => row.id === 't-done')?.status).toBe('DONE')
    expect(rows.find((row) => row.id === 't-cancelled')?.status).toBe('CANCELLED')

    const events = (fake.tables.task_events ?? []).filter((row) => row.event_type === 'TASK_REASSIGNED')
    expect(events).toHaveLength(3)
    expect(events.every((row) => row.metadata.new_assignee_rep_id === 'rep-to')).toBe(true)

    const second = await applyTransfer(input)
    expect(second.transferred).toBe(0)
    expect(second.preview.count).toBe(0)
    expect(
      (fake.tables.task_events ?? []).filter((row) => row.event_type === 'TASK_REASSIGNED'),
    ).toHaveLength(3)
  })

  it('refuses an inactive target', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-from', true), rep('rep-to', false)],
      assigned_tasks: [task({ id: 't-open', status: 'OPEN' })],
    })
    await expect(
      applyTransfer({ client: asClient(fake), auth: auth(), fromRepId: 'rep-from', toRepId: 'rep-to' }),
    ).rejects.toThrow(/inactive/i)
    expect((fake.tables.assigned_tasks ?? [])[0].assignee_rep_id).toBe('rep-from')
  })

  it('transfers an explicit taskIds subset', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-from', true), rep('rep-to', true)],
      assigned_tasks: [task({ id: 't-1', status: 'OPEN' }), task({ id: 't-2', status: 'OPEN' })],
    })
    const result = await applyTransfer({
      client: asClient(fake),
      auth: auth(),
      fromRepId: 'rep-from',
      toRepId: 'rep-to',
      taskIds: ['t-2'],
    })
    expect(result.transferred).toBe(1)
    const rows = fake.tables.assigned_tasks ?? []
    expect(rows.find((row) => row.id === 't-1')?.assignee_rep_id).toBe('rep-from')
    expect(rows.find((row) => row.id === 't-2')?.assignee_rep_id).toBe('rep-to')
  })
})

describe('loader enforcement (source contracts)', () => {
  it('loadTeamDay excludes inactive reps from the board', () => {
    const source = read('src/lib/rep-day/team.ts')
    const query = source.slice(source.indexOf("from('reps')"))
    expect(query).toMatch(/\.eq\('active', true\)/)
  })

  it('coverage marks inactive reps unavailable and drops their seats/coverage/shifts', () => {
    const source = read('src/lib/coverage/load.ts')
    expect(source).toMatch(/isActiveRep/)
    expect(source).toMatch(/activeRepIds/)
    expect(source).toMatch(/'UNAVAILABLE'/)
    expect(source).toMatch(/activeRepIds\.has\(row\.covering_rep_id\)/)
    expect(source).toMatch(/activeRepIds\.has\(seat\.repId\)/)
    expect(source).toMatch(/activeRepIds\.has\(row\.rep_id\)/)
  })

  it('unassigned-open counts a deactivated assignee as unassigned', () => {
    const source = read('src/lib/tasks/assigned-tasks.ts')
    const fn = source.slice(source.indexOf('export async function countUnassignedOpenTasks'))
    const body = fn.slice(0, fn.indexOf('\n}'))
    expect(body).toMatch(/select\('id, active'\)/)
    expect(body).toMatch(/isActiveRep/)
  })

  it('recurring materialization reads active reps and filters pairs', () => {
    const source = read('src/lib/tasks/assignment.ts')
    const fn = source.slice(source.indexOf('export async function materializeRecurringTasks'))
    const body = fn.slice(0, fn.indexOf('\nexport function dueDateParts'))
    expect(body).toMatch(/select\('id, active'\)/)
    expect(body).toMatch(/isActiveRep/)
    expect(body).toMatch(/activeRepIds\.has\(repId\)/)
  })

  it('the transfer route is manager/admin/owner only and previews before applying', () => {
    const route = read('src/app/api/team/assignments/transfer/route.ts')
    expect(route).toMatch(/!ctx\.isManager && !ctx\.isAdmin && !ctx\.isOwner/)
    expect(route).toMatch(/previewTransfer\(/)
    expect(route).toMatch(/applyTransfer\(/)
    expect(route).toMatch(/body\.preview === true/)
  })
})

describe('remaining inactive-target write guards', () => {
  function handoffInput(toRepId: string): HandoffInput {
    return {
      organizationId: 'org-active',
      fromRepId: 'rep-from',
      toRepId,
      actorRepId: 'mgr-1',
      coverage: [],
      identities: [],
      allocations: [],
      leads: [],
      tasks: [{ id: 't-1', title: 'Open work', kind: 'CUSTOM', status: 'OPEN', dueAt: null }],
      applications: [],
      preparedJobs: [],
      pendingAcknowledgements: [],
      accessIssues: [],
      effortByKey: {},
      replacementExistingMinutes: 0,
    }
  }

  const IDENTITY = {
    id: 'id-1',
    organization_id: 'org-active',
    profile_id: 'p-1',
    identity_name: 'Aneeb · LinkedIn',
    channel: 'linkedin',
    status: 'active',
  }

  it('executeHandoff refuses an inactive replacement before writing anything', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-from', true), rep('rep-to', false)],
    })
    const result = await executeHandoff(asClient(fake), handoffInput('rep-to'))
    expect(result.status).toBe('failed')
    expect(result.error).toMatch(/not active/i)
    expect(fake.tables.identity_assignments ?? []).toHaveLength(0)
    expect(fake.tables.assigned_tasks ?? []).toHaveLength(0)
    expect(fake.tables.responsibility_handoffs ?? []).toHaveLength(0)
  })

  it('executeHandoff still runs for an active replacement', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-from', true), rep('rep-to', true)],
      assigned_tasks: [task({ id: 't-1', assignee_rep_id: 'rep-from', status: 'OPEN' })],
    })
    const result = await executeHandoff(asClient(fake), handoffInput('rep-to'))
    expect(result.status).toBe('completed')
    expect(result.transferred.tasks).toBe(1)
    expect((fake.tables.assigned_tasks ?? [])[0].assignee_rep_id).toBe('rep-to')
  })

  it('saveResponsibilityChain refuses an inactive seat and writes nothing', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-a', false)],
      revenue_identities: [IDENTITY],
    })
    const result = await saveResponsibilityChain(asClient(fake), {
      orgId: 'org-active',
      profileId: 'p-1',
      identityId: 'id-1',
      primaryRepId: 'rep-a',
      operators: [],
      backups: [],
      actorRepId: 'mgr-1',
      auditEventType: 'identity_assigned',
    })
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/not active/i)
    expect(fake.tables.identity_assignments ?? []).toHaveLength(0)
  })

  it('saveResponsibilityChain still writes an active seat', async () => {
    const fake = createFakeSupabase({
      reps: [rep('rep-a', true)],
      revenue_identities: [IDENTITY],
    })
    const result = await saveResponsibilityChain(asClient(fake), {
      orgId: 'org-active',
      profileId: 'p-1',
      identityId: 'id-1',
      primaryRepId: 'rep-a',
      operators: [],
      backups: [],
      actorRepId: 'mgr-1',
      auditEventType: 'identity_assigned',
    })
    expect(result.ok).toBe(true)
    expect(fake.tables.identity_assignments ?? []).toHaveLength(1)
  })

  it('saveResponsibilityChain allows emptying a chain (no seats to check)', async () => {
    const fake = createFakeSupabase({ revenue_identities: [IDENTITY] })
    const result = await saveResponsibilityChain(asClient(fake), {
      orgId: 'org-active',
      profileId: 'p-1',
      identityId: 'id-1',
      primaryRepId: null,
      operators: [],
      backups: [],
      actorRepId: 'mgr-1',
      auditEventType: 'identity_operator_removed',
    })
    expect(result.ok).toBe(true)
    expect(result.unchanged).toBe(true)
  })

  it('the admin responsibilities route surfaces the inactive refusal as 400, not a 500', () => {
    const route = read('src/app/api/admin/responsibilities/route.ts')
    expect(route).toMatch(/inactive|not active/i)
    expect(route).toMatch(/status: 400/)
  })
})
