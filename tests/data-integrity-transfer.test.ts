/**
 * Data integrity: responsibility transfers are atomic and conflict-aware.
 *
 * The canonical writer is one database procedure. These tests pin the service
 * contract against the fake's faithful procedure emulation:
 *   - conflicting open REVIEWs are detected before confirmation;
 *   - ABORT changes nothing (no partial success);
 *   - SKIP moves only the non-conflicting work and reports the skipped rows;
 *   - a retry is a no-op and never double-audits.
 */
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'
import { createFakeSupabase } from './helpers/fake-supabase'
import { applyTransfer, previewTransfer } from '@/lib/tasks/transfer'
import type { AssignedTaskRow } from '@/lib/tasks/types'

function asClient(fake: ReturnType<typeof createFakeSupabase>): DbClient {
  return fake.client as unknown as DbClient
}

function auth(): AuthContext {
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
  }
}

const rep = (id: string, active = true) => ({ id, organization_id: 'org-active', name: id, active })

function task(over: Partial<AssignedTaskRow> = {}): AssignedTaskRow {
  return {
    id: 't-1',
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

function fixture() {
  const fake = createFakeSupabase({
    reps: [rep('rep-from'), rep('rep-to')],
    assigned_tasks: [
      task({ id: 't-review-a', kind: 'REVIEW', title: 'Review A' }),
      task({ id: 't-review-b', kind: 'REVIEW', title: 'Review B' }),
      task({ id: 't-custom', kind: 'CUSTOM', title: 'Custom work' }),
      // Target already holds an open review with the same title: a hard conflict.
      task({ id: 't-existing', kind: 'REVIEW', title: 'Review B', assignee_rep_id: 'rep-to' }),
      // Historical rows are never touched.
      task({ id: 't-done', kind: 'REVIEW', title: 'Review C', status: 'DONE' }),
    ],
  })
  return fake
}

describe('atomic responsibility transfer', () => {
  it('previews the conflict before any confirmation', async () => {
    const fake = fixture()
    const preview = await previewTransfer({ client: asClient(fake), auth: auth(), fromRepId: 'rep-from', toRepId: 'rep-to' })
    expect(preview.conflicts).toEqual([{ id: 't-review-b', title: 'Review B', reason: 'open_review_exists' }])
    expect(fake.tables.assigned_tasks.every((row) => row.assignee_rep_id !== 'rep-to' || row.id === 't-existing')).toBe(true)
  })

  it('ABORT leaves every original record unchanged', async () => {
    const fake = fixture()
    const result = await applyTransfer({ client: asClient(fake), auth: auth(), fromRepId: 'rep-from', toRepId: 'rep-to' })
    expect(result.status).toBe('conflict')
    expect(result.transferred).toBe(0)
    expect(result.conflicts).toHaveLength(1)
    const rows = fake.tables.assigned_tasks
    expect(rows.find((row) => row.id === 't-review-a')?.assignee_rep_id).toBe('rep-from')
    expect(rows.find((row) => row.id === 't-review-b')?.assignee_rep_id).toBe('rep-from')
    expect(rows.find((row) => row.id === 't-custom')?.assignee_rep_id).toBe('rep-from')
    expect(rows.find((row) => row.id === 't-done')?.status).toBe('DONE')
    expect(fake.tables.task_events ?? []).toHaveLength(0)
  })

  it('SKIP moves only the non-conflicting work, reports the skip, and is idempotent on retry', async () => {
    const fake = fixture()
    const input = { client: asClient(fake), auth: auth(), fromRepId: 'rep-from' as const, toRepId: 'rep-to' as const, conflictPolicy: 'SKIP' as const }
    const result = await applyTransfer(input)
    expect(result.status).toBe('applied')
    expect(result.transferred).toBe(2)
    expect(result.conflicts).toEqual([{ id: 't-review-b', title: 'Review B', reason: 'open_review_exists' }])

    const rows = fake.tables.assigned_tasks
    expect(rows.find((row) => row.id === 't-review-a')?.assignee_rep_id).toBe('rep-to')
    expect(rows.find((row) => row.id === 't-review-a')?.previous_assignee_rep_id).toBe('rep-from')
    expect(rows.find((row) => row.id === 't-custom')?.assignee_rep_id).toBe('rep-to')
    expect(rows.find((row) => row.id === 't-review-b')?.assignee_rep_id).toBe('rep-from')
    expect(rows.find((row) => row.id === 't-done')?.status).toBe('DONE')

    const events = (fake.tables.task_events ?? []).filter((row) => row.event_type === 'TASK_REASSIGNED')
    expect(events).toHaveLength(2)
    expect(events.every((row) => row.metadata.new_assignee_rep_id === 'rep-to')).toBe(true)

    const retry = await applyTransfer(input)
    expect(retry.transferred).toBe(0)
    expect((fake.tables.task_events ?? []).filter((row) => row.event_type === 'TASK_REASSIGNED')).toHaveLength(2)
  })

  it('calls the canonical procedure with the approved conflict policy', async () => {
    const fake = fixture()
    await previewTransfer({ client: asClient(fake), auth: auth(), fromRepId: 'rep-from', toRepId: 'rep-to', conflictPolicy: 'SKIP' })
    const call = fake.rpcCalls.find((entry) => entry.fn === 'transfer_assigned_tasks')
    expect(call?.args).toMatchObject({ p_org: 'org-active', p_from: 'rep-from', p_to: 'rep-to', p_dry_run: true, p_conflict_policy: 'SKIP' })
  })
})
