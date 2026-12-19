import { describe, expect, it } from 'vitest'
import { toUnifiedTaskFromAssigned } from '@/lib/tasks/map-unified-task'
import type { AssignedTaskRow } from '@/lib/tasks/types'

function row(partial: Partial<AssignedTaskRow> = {}): AssignedTaskRow {
  return {
    id: 't1',
    organization_id: 'org1',
    assignee_rep_id: 'rep1',
    created_by_rep_id: 'mgr1',
    lead_id: null,
    profile_id: null,
    revenue_identity_id: null,
    job_id: null,
    kind: 'RESEARCH',
    title: 'Research the client',
    description: null,
    priority: 'NORMAL',
    due_at: null,
    status: 'OPEN',
    waiting_on: null,
    waiting_note: null,
    transfer_requested_by: null,
    transfer_requested_to: null,
    transfer_reason: null,
    created_at: '2026-12-19T00:00:00Z',
    updated_at: '2026-12-19T00:00:00Z',
    completed_at: null,
    cancelled_at: null,
    cancel_reason: null,
    previous_assignee_rep_id: null,
    ...partial,
  }
}

describe('assigned task relation mapping', () => {
  it('surfaces the linked job and channel so the drawer can open real work', () => {
    const task = toUnifiedTaskFromAssigned(
      row({ job_id: 'job-9', revenue_identity_id: 'id-7' }),
      { channel: 'upwork', profileName: 'Aneeb · Upwork' },
    )
    expect(task.jobId).toBe('job-9')
    expect(task.channel).toBe('upwork')
    expect(task.profileName).toBe('Aneeb · Upwork')
  })

  it('leaves job and channel empty rather than inventing them', () => {
    const task = toUnifiedTaskFromAssigned(row())
    expect(task.jobId).toBeNull()
    expect(task.channel).toBeNull()
  })
})
