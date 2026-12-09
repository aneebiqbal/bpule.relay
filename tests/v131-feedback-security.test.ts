/**
 * V13.1 feedback security — immutable review history + tenant/team/ownership.
 *
 * Deterministic stubs cover the service-level contracts (tenant scoping, team
 * scope, rep ownership, idempotent coaching, review transitions). The real
 * database behavior — concurrent inserts/approvals, RLS policy enforcement and
 * the audit table's append-only guarantee — is exercised directly against a
 * scratch Postgres in docs/RELAY_V13.1_SECURITY.md.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { DbClient } from '@/lib/db/types'

const scopeMock = vi.hoisted(() => ({
  resolveOperationalScope: vi.fn(),
  repInScope: vi.fn(),
  canOpenLead: vi.fn(),
}))
const tasksMock = vi.hoisted(() => ({ createAssignedTask: vi.fn() }))

vi.mock('@/lib/operations/scope', () => scopeMock)
vi.mock('@/lib/tasks/assigned-tasks', () => tasksMock)

import {
  listFeedbackReviews,
  recordFeedbackReview,
} from '@/lib/relay/feedback-audit'
import {
  flagWeakMessage,
  reviewFeedback,
} from '@/lib/relay/feedback'

type Row = Record<string, unknown>

interface Stub {
  client: DbClient
  inserts: Array<{ table: string; row: Row }>
  updates: Array<{ table: string; row: Row }>
}

/** Minimal query-builder engine: eq/in filters, order/limit, insert/update. */
function stub(tables: Record<string, Row[]>, insertError?: { message: string; code?: string }): Stub {
  const db = new Map<string, Row[]>()
  for (const [table, rows] of Object.entries(tables)) db.set(table, rows.map((row) => ({ ...row })))
  const inserts: Stub['inserts'] = []
  const updates: Stub['updates'] = []

  const makeChain = (table: string) => {
    if (!db.has(table)) db.set(table, [])
    const filters: Array<(row: Row) => boolean> = []
    let inserted: Row | null = null
    let updatePayload: Row | null = null
    let orderCol: string | null = null
    let ascending = true
    let limitValue: number | null = null

    const matching = () => {
      let rows = (db.get(table) ?? []).filter((row) => filters.every((fn) => fn(row)))
      if (orderCol) {
        rows = [...rows].sort((a, b) => {
          const av = String(a[orderCol!] ?? '')
          const bv = String(b[orderCol!] ?? '')
          return ascending ? av.localeCompare(bv) : bv.localeCompare(av)
        })
      }
      if (limitValue !== null) rows = rows.slice(0, limitValue)
      return rows
    }
    const materialize = () => {
      const rows = matching()
      if (updatePayload) {
        for (const row of rows) Object.assign(row, updatePayload)
        updates.push({ table, row: updatePayload })
      }
      return rows
    }

    const chain: Record<string, unknown> = {}
    chain.select = () => chain
    chain.eq = (col: string, val: unknown) => {
      filters.push((row) => row[col] === val)
      return chain
    }
    chain.in = (col: string, vals: unknown[]) => {
      filters.push((row) => vals.includes(row[col]))
      return chain
    }
    chain.order = (col: string, opts?: { ascending?: boolean }) => {
      orderCol = col
      ascending = opts?.ascending !== false
      return chain
    }
    chain.limit = (count: number) => {
      limitValue = count
      return chain
    }
    chain.insert = (payload: Row) => {
      if (insertError) {
        insertErrorHit = true
        return chain
      }
      inserted = { id: `new-${table}-${inserts.length + 1}`, ...payload }
      db.get(table)!.push(inserted)
      inserts.push({ table, row: inserted })
      return chain
    }
    let insertErrorHit = false
    chain.update = (payload: Row) => {
      updatePayload = payload
      return chain
    }
    chain.maybeSingle = async () => {
      if (insertErrorHit && !inserted) return { data: null, error: insertError }
      if (insertErrorHit) return { data: null, error: insertError }
      return { data: inserted ?? materialize()[0] ?? null, error: null }
    }
    chain.single = async () => {
      if (insertErrorHit && !inserted) return { data: null, error: insertError }
      const row = inserted ?? materialize()[0] ?? null
      return { data: row, error: row ? null : { message: 'no rows' } }
    }
    chain.then = (resolve: (value: unknown) => void) => {
      if (insertErrorHit) return resolve({ data: null, error: insertError })
      return resolve({ data: materialize(), error: null })
    }
    return chain
  }

  return { client: { from: (table: string) => makeChain(table) } as unknown as DbClient, inserts, updates }
}

function auth(overrides: Row = {}) {
  return {
    repId: 'rep-1',
    orgId: 'org-1',
    orgName: 'Org',
    organizationRole: 'MEMBER',
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set<string>(),
    isOwner: false,
    isAdmin: false,
    isManager: false,
    isMember: true,
    ...overrides,
  }
}

const MESSAGE: Row = {
  id: 'msg-1',
  organization_id: 'org-1',
  lead_id: 'lead-1',
  rep_id: 'rep-1',
  type: 'dm',
  direction: 'outbound',
  draft_text: 'Hey, saw your post…',
  sent_text: 'Hey, saw your post…',
}

const FEEDBACK: Row = {
  id: 'fb-1',
  organization_id: 'org-1',
  message_id: 'msg-1',
  lead_id: 'lead-1',
  rep_id: 'rep-1',
  signal_type: 'HUMAN_PREFERENCE',
  reason: 'Too generic',
  status: 'OPEN',
  approved_text: null,
  coaching_note: null,
  reviewed_by: null,
  created_at: '2026-12-01T10:00:00.000Z',
  reviewed_at: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  scopeMock.resolveOperationalScope.mockResolvedValue({
    mode: 'org',
    orgId: 'org-1',
    actorRepId: 'rep-manager',
    repIds: null,
  })
  scopeMock.repInScope.mockReturnValue(true)
  scopeMock.canOpenLead.mockReturnValue(true)
  tasksMock.createAssignedTask.mockResolvedValue({ id: 'task-1' })
})

describe('message_feedback_reviews migration contract', () => {
  const sql = readFileSync('supabase/migrations/20261216000000_v131_feedback_audit.sql', 'utf8')

  it('creates an append-only review-event table keyed by feedback', () => {
    expect(sql).toContain('create table if not exists message_feedback_reviews')
    expect(sql).toContain("check (action in ('APPROVED', 'DISMISSED'))")
    expect(sql).toContain('feedback_id uuid not null references message_feedback(id) on delete cascade')
    expect(sql).toContain('actor_id uuid references reps(id) on delete set null')
  })

  it('is org-scoped for reads and self-attributed for writes', () => {
    expect(sql).toContain('alter table message_feedback_reviews enable row level security')
    expect(sql).toContain('to authenticated using (organization_id = current_org_id())')
    expect(sql).toContain('and actor_id = current_rep_id()')
  })

  it('never allows update or delete', () => {
    expect(sql).not.toContain('for update')
    expect(sql).not.toContain('for delete')
    expect(sql).not.toContain('create policy message_feedback_reviews_update')
    expect(sql).not.toContain('create policy message_feedback_reviews_delete')
  })

  it('keeps the V13 dedupe key and no-delete guarantee', () => {
    const v13 = readFileSync('supabase/migrations/20261215000000_v13_feedback.sql', 'utf8')
    expect(v13).toContain('unique (organization_id, message_id)')
    expect(v13).not.toContain('for delete')
  })
})

describe('recordFeedbackReview', () => {
  it('appends a transition attributed to the acting manager', async () => {
    const db = stub({ message_feedback_reviews: [] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const row = await recordFeedbackReview(db.client, manager, {
      feedbackId: 'fb-1',
      action: 'APPROVED',
      approvedText: 'Better alternative',
      coachingNote: 'Open with the prospect’s goal.',
    })
    expect(row).toMatchObject({
      feedback_id: 'fb-1',
      action: 'APPROVED',
      approved_text: 'Better alternative',
      coaching_note: 'Open with the prospect’s goal.',
      actor_id: 'rep-manager',
    })
    expect(db.inserts).toHaveLength(1)
  })

  it('stores DISMISSED without an approved alternative', async () => {
    const db = stub({ message_feedback_reviews: [] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const row = await recordFeedbackReview(db.client, manager, {
      feedbackId: 'fb-1',
      action: 'DISMISSED',
    })
    expect(row).toMatchObject({ action: 'DISMISSED', approved_text: null })
  })

  it('returns null instead of throwing when the append is rejected', async () => {
    const db = stub(
      { message_feedback_reviews: [] },
      { message: 'new row violates row-level security policy', code: '42501' },
    )
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const row = await recordFeedbackReview(db.client, manager, {
      feedbackId: 'fb-1',
      action: 'APPROVED',
      approvedText: 'Better',
    })
    expect(row).toBeNull()
  })
})

describe('listFeedbackReviews', () => {
  const HISTORY: Row[] = [
    {
      id: 'rev-1',
      organization_id: 'org-1',
      feedback_id: 'fb-1',
      action: 'APPROVED',
      approved_text: 'Alt A',
      coaching_note: 'Note A',
      actor_id: 'rep-manager',
      created_at: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'rev-2',
      organization_id: 'org-1',
      feedback_id: 'fb-1',
      action: 'DISMISSED',
      approved_text: null,
      coaching_note: null,
      actor_id: 'rep-manager-2',
      created_at: '2026-12-02T10:00:00.000Z',
    },
    {
      id: 'rev-other-org',
      organization_id: 'org-2',
      feedback_id: 'fb-1',
      action: 'APPROVED',
      approved_text: 'Leak',
      coaching_note: null,
      actor_id: 'rep-other',
      created_at: '2026-12-03T10:00:00.000Z',
    },
  ]

  it('returns every transition oldest-first within the tenant', async () => {
    const db = stub({ message_feedback_reviews: HISTORY })
    const rows = await listFeedbackReviews(db.client, auth(), 'fb-1')
    expect(rows.map((row) => row.id)).toEqual(['rev-1', 'rev-2'])
    expect(rows.map((row) => row.action)).toEqual(['APPROVED', 'DISMISSED'])
  })

  it('never returns another organization’s history', async () => {
    const db = stub({ message_feedback_reviews: HISTORY })
    const rows = await listFeedbackReviews(db.client, auth({ orgId: 'org-2' }), 'fb-1')
    expect(rows.map((row) => row.id)).toEqual(['rev-other-org'])
    expect(rows.some((row) => row.organization_id === 'org-1')).toBe(false)
  })

  it('ignores events for other feedback rows', async () => {
    const db = stub({
      message_feedback_reviews: [...HISTORY, { ...HISTORY[0], id: 'rev-x', feedback_id: 'fb-9' }],
    })
    const rows = await listFeedbackReviews(db.client, auth(), 'fb-1')
    expect(rows.map((row) => row.id)).toEqual(['rev-1', 'rev-2'])
  })
})

describe('review state transitions and history', () => {
  it('allows a later review to overwrite the latest state (history lives in the audit table)', async () => {
    const db = stub({ messages: [MESSAGE], message_feedback: [{ ...FEEDBACK }] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })

    const first = await reviewFeedback(db.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: 'Alt A',
      coachingNote: 'Note A',
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.feedback.status).toBe('APPROVED')
    expect(first.feedback.approved_text).toBe('Alt A')

    const second = await reviewFeedback(db.client, manager, {
      feedbackId: 'fb-1',
      action: 'dismiss',
    })
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.feedback.status).toBe('DISMISSED')
    // Latest-state row keeps only the final decision; the audit trail keeps both.
    expect(second.feedback.approved_text).toBeNull()

    const audit = stub({ message_feedback_reviews: [] })
    await recordFeedbackReview(audit.client, manager, {
      feedbackId: 'fb-1',
      action: 'APPROVED',
      approvedText: 'Alt A',
      coachingNote: 'Note A',
    })
    await recordFeedbackReview(audit.client, manager, { feedbackId: 'fb-1', action: 'DISMISSED' })
    const history = await listFeedbackReviews(audit.client, manager, 'fb-1')
    expect(history.map((row) => row.action)).toEqual(['APPROVED', 'DISMISSED'])
    expect(history[0].approved_text).toBe('Alt A')
  })

  it('rejects a missing approved alternative before any write', async () => {
    const db = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(db.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: '   ',
    })
    expect(result).toMatchObject({ ok: false, status: 400 })
    expect(db.updates).toHaveLength(0)
  })
})

describe('team scope and rep ownership', () => {
  it('forbids a rep flagging a message owned by someone else', async () => {
    const db = stub({ messages: [MESSAGE], message_feedback: [] })
    const result = await flagWeakMessage(db.client, auth({ repId: 'rep-2' }), {
      leadId: 'lead-1',
      messageId: 'msg-1',
      reason: 'Weak',
    })
    expect(result).toMatchObject({ ok: false, status: 403 })
    expect(db.inserts).toHaveLength(0)
  })

  it('binds the flag subject to the message owner, not the caller', async () => {
    const db = stub({ messages: [MESSAGE], message_feedback: [] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await flagWeakMessage(db.client, manager, {
      leadId: 'lead-1',
      messageId: 'msg-1',
      reason: 'Weak',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.feedback.rep_id).toBe('rep-1')
  })

  it('404s a message outside the caller’s organization', async () => {
    const db = stub({ messages: [], message_feedback: [] })
    const result = await flagWeakMessage(db.client, auth(), {
      leadId: 'lead-1',
      messageId: 'msg-other-org',
      reason: 'Weak',
    })
    expect(result).toMatchObject({ ok: false, status: 404 })
  })

  it('forbids a manager reviewing a rep outside their team scope', async () => {
    scopeMock.repInScope.mockReturnValue(false)
    const db = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(db.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: 'Better',
    })
    expect(result).toMatchObject({ ok: false, status: 403 })
    expect(db.updates).toHaveLength(0)
  })

  it('403s a plain rep on the review path even inside their organization', async () => {
    const db = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    const result = await reviewFeedback(db.client, auth(), {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: 'Better',
    })
    expect(result).toMatchObject({ ok: false, status: 403 })
    expect(db.updates).toHaveLength(0)
  })
})

describe('idempotent coaching creation', () => {
  const OPEN_TASK: Row = {
    id: 'task-existing',
    organization_id: 'org-1',
    assignee_rep_id: 'rep-1',
    kind: 'REVIEW',
    title: 'Coach — weak outreach message msg-1',
    status: 'OPEN',
  }

  it('opens one REVIEW task when none is open', async () => {
    const db = stub({
      messages: [MESSAGE],
      message_feedback: [FEEDBACK],
      assigned_tasks: [],
    })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(db.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: 'Better',
      coachingNote: 'Note A',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.coaching).toMatchObject({ taskId: 'task-1', created: true })
    expect(tasksMock.createAssignedTask).toHaveBeenCalledTimes(1)
    expect(tasksMock.createAssignedTask.mock.calls[0][2]).toMatchObject({
      kind: 'REVIEW',
      assigneeRepId: 'rep-1',
    })
  })

  it('does not open a second REVIEW task while one is already open', async () => {
    const db = stub({
      messages: [MESSAGE],
      message_feedback: [FEEDBACK],
      assigned_tasks: [OPEN_TASK],
    })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(db.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: 'Better',
      coachingNote: 'Note A',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.coaching).toMatchObject({ taskId: 'task-existing', created: false })
    expect(tasksMock.createAssignedTask).not.toHaveBeenCalled()
  })

  it('opens a fresh task once the previous one left the open set', async () => {
    const completed = { ...OPEN_TASK, status: 'COMPLETED' }
    const db = stub({
      messages: [MESSAGE],
      message_feedback: [FEEDBACK],
      assigned_tasks: [completed],
    })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(db.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: 'Better',
      coachingNote: 'Note A',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.coaching).toMatchObject({ created: true })
    expect(tasksMock.createAssignedTask).toHaveBeenCalledTimes(1)
  })
})
