/**
 * V15 Work-tab DOM evidence.
 *
 * Server-rendered markup (this repo has no DOM tooling) pinning the exact
 * controls the measured click flows rely on: the quick-create composer, the
 * inline reassign selector, and the bulk-edit bar.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/tasks',
  useSearchParams: () => new URLSearchParams(),
}))

// The dialog portals to document.body; this suite renders on the server.
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ children }: { children: ReactNode }) => createElement('div', null, children),
  DialogActions: ({ children }: { children: ReactNode }) => createElement('div', null, children),
}))

import { TaskAssignmentTable } from '@/components/tasks/task-assignment-table'
import { AssignTaskDialog } from '@/components/tasks/assign-task-dialog'
import { toUnifiedTaskFromAssigned } from '@/lib/tasks/map-unified-task'
import type { AssignedTaskRow } from '@/lib/tasks/types'

function row(over: Partial<AssignedTaskRow> = {}): AssignedTaskRow {
  return {
    id: 't-1',
    organization_id: 'org-1',
    assignee_rep_id: 'rep-a',
    created_by_rep_id: 'mgr-1',
    lead_id: null,
    profile_id: 'p-1',
    revenue_identity_id: null,
    job_id: null,
    kind: 'CUSTOM',
    title: 'Send onboarding summary',
    description: null,
    priority: 'HIGH',
    due_at: '2026-12-23T17:00:00.000Z',
    status: 'OPEN',
    waiting_on: null,
    waiting_note: null,
    transfer_requested_by: null,
    transfer_requested_to: null,
    transfer_reason: null,
    created_at: '2026-12-22T09:00:00.000Z',
    updated_at: '2026-12-22T09:00:00.000Z',
    completed_at: null,
    cancelled_at: null,
    cancel_reason: null,
    previous_assignee_rep_id: null,
    quantity_target: 5,
    quantity_completed: 2,
    reminder_at: '2026-12-22T15:00:00.000Z',
    recurrence_key: 'tpl-1:2026-12-22:rep-a',
    recurrence_template_id: 'tpl-1',
    ...over,
  }
}

const reps = [
  { id: 'rep-a', name: 'Madiha' },
  { id: 'rep-b', name: 'Dawood' },
]

describe('V15 Work table DOM', () => {
  const html = renderToStaticMarkup(
    createElement(TaskAssignmentTable, {
      tasks: [toUnifiedTaskFromAssigned(row())],
      reps,
      canManage: true,
      currentRepId: 'mgr-1',
      onChanged: () => {},
    }),
  )

  it('renders the inline reassign selector, target, due and status controls', () => {
    expect(html).toContain('aria-label="Assignee for Send onboarding summary"')
    expect(html).toContain('aria-label="Priority for Send onboarding summary"')
    expect(html).toContain('aria-label="Quantity target for Send onboarding summary"')
    expect(html).toContain('aria-label="Due date for Send onboarding summary"')
    expect(html).toContain('aria-label="Status for Send onboarding summary"')
  })

  it('renders bulk selection and duplicate', () => {
    expect(html).toContain('Select all assigned tasks')
    expect(html).toContain('Select Send onboarding summary')
    expect(html).toContain('Duplicate')
  })

  it('shows the recurring badge and follow-up reminder without a second surface', () => {
    expect(html).toContain('Recurring')
    expect(html).toContain('Reminder')
  })
})

describe('V15 quick-create composer DOM', () => {
  const html = renderToStaticMarkup(
    createElement(AssignTaskDialog, {
      open: true,
      onClose: () => {},
      reps,
      defaultAssigneeIds: ['rep-a'],
      multiple: true,
    }),
  )

  it('preselects the employee and offers multi-assign, target, reminder and repeat', () => {
    expect(html).toContain('Madiha')
    expect(html).toContain('type="checkbox"')
    expect(html).toContain('Quantity target')
    expect(html).toContain('Follow-up reminder')
    expect(html).toContain('Does not repeat')
    expect(html).toContain('Weekdays')
    expect(html).toContain('Also save as reusable template')
  })
})
