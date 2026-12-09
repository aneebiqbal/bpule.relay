/**
 * V13 communication audit — rep weak-message flags + manager review.
 *
 * Deterministic: the database is a stub query engine, so tenant scoping,
 * authorization and the one-flag-per-message dedupe are asserted without a
 * live database. The migration contract is asserted from the SQL file.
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
const learningMock = vi.hoisted(() => ({ recordCommunicationPreference: vi.fn() }))
const notifyMock = vi.hoisted(() => ({ notifyOnce: vi.fn() }))
const serverMock = vi.hoisted(() => ({ auth: vi.fn(), client: null as unknown }))

vi.mock('@/lib/operations/scope', () => scopeMock)
vi.mock('@/lib/tasks/assigned-tasks', () => tasksMock)
vi.mock('@/lib/relay/learning-bridge', () => learningMock)
vi.mock('@/lib/notifications/deliver', () => notifyMock)
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => serverMock.client,
}))
vi.mock('@/lib/auth/organization', () => ({
  getAuthContext: serverMock.auth,
}))

import {
  deriveBusinessOutcome,
  flagWeakMessage,
  listLeadFeedback,
  listManagerFeedback,
  reviewFeedback,
  type ManagerFeedbackItem,
} from '@/lib/relay/feedback'

type Row = Record<string, unknown>

interface Stub {
  client: DbClient
  inserts: Array<{ table: string; row: Row }>
  updates: Array<{ table: string; row: Row }>
}

/** Minimal query-builder engine: eq/in filters, insert/update mutate stubs. */
function stub(tables: Record<string, Row[]>): Stub {
  const db = new Map<string, Row[]>()
  for (const [table, rows] of Object.entries(tables)) db.set(table, rows.map((row) => ({ ...row })))
  const inserts: Stub['inserts'] = []
  const updates: Stub['updates'] = []

  const makeChain = (table: string) => {
    if (!db.has(table)) db.set(table, [])
    const filters: Array<(row: Row) => boolean> = []
    let inserted: Row | null = null
    let updatePayload: Row | null = null
    const matching = () => (db.get(table) ?? []).filter((row) => filters.every((fn) => fn(row)))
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
    chain.order = () => chain
    chain.limit = () => chain
    chain.insert = (payload: Row) => {
      inserted = { id: `new-${table}-${inserts.length + 1}`, ...payload }
      db.get(table)!.push(inserted)
      inserts.push({ table, row: inserted })
      return chain
    }
    chain.update = (payload: Row) => {
      updatePayload = payload
      return chain
    }
    chain.maybeSingle = async () => {
      if (inserted) return { data: inserted, error: null }
      return { data: materialize()[0] ?? null, error: null }
    }
    chain.single = async () => {
      const row = inserted ?? materialize()[0] ?? null
      return { data: row, error: row ? null : { message: 'no rows' } }
    }
    chain.then = (resolve: (value: unknown) => void) => resolve({ data: materialize(), error: null })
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
  sender_profile_id: 'prof-1',
}

const FEEDBACK: Row = {
  id: 'fb-1',
  organization_id: 'org-1',
  message_id: 'msg-1',
  lead_id: 'lead-1',
  rep_id: 'rep-1',
  signal_type: 'HUMAN_PREFERENCE',
  category: 'generic',
  reason: 'Too generic',
  status: 'OPEN',
  approved_text: null,
  coaching_note: null,
  reviewed_by: null,
  created_at: '2026-12-01T10:00:00.000Z',
  reviewed_at: null,
}

const LEAD: Row = {
  id: 'lead-1',
  organization_id: 'org-1',
  company: 'Acme',
  status: 'won',
  owner_rep_id: 'rep-1',
  sender_profile_id: 'prof-1',
  commercial_state: { objective: 'technical_collaboration' },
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
  learningMock.recordCommunicationPreference.mockResolvedValue({ ok: true })
  notifyMock.notifyOnce.mockResolvedValue(true)
  serverMock.auth.mockResolvedValue(auth())
  serverMock.client = null
})

describe('deriveBusinessOutcome', () => {
  it('maps lead status to the recorded outcome without inferring from feedback', () => {
    expect(deriveBusinessOutcome('won')).toBe('won')
    expect(deriveBusinessOutcome('lost')).toBe('lost')
    expect(deriveBusinessOutcome('dead')).toBe('lost')
    expect(deriveBusinessOutcome('no')).toBe('lost')
    expect(deriveBusinessOutcome('replied')).toBe('replied')
    expect(deriveBusinessOutcome('contacted')).toBe('open')
    expect(deriveBusinessOutcome(null)).toBe('open')
  })
})

describe('flagWeakMessage', () => {
  it('records a HUMAN_PREFERENCE OPEN flag', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [] })
    const result = await flagWeakMessage(stubDb.client, auth(), {
      leadId: 'lead-1',
      messageId: 'msg-1',
      reason: 'Too generic',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.created).toBe(true)
    expect(result.feedback.signal_type).toBe('HUMAN_PREFERENCE')
    expect(result.feedback.status).toBe('OPEN')
    expect(result.feedback.reason).toBe('Too generic')
    expect(stubDb.inserts).toHaveLength(1)
  })

  it('dedupes: a repeat flag returns the stored row and inserts nothing', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    const result = await flagWeakMessage(stubDb.client, auth(), {
      leadId: 'lead-1',
      messageId: 'msg-1',
      reason: 'Too generic',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.created).toBe(false)
    expect(result.feedback.id).toBe('fb-1')
    expect(stubDb.inserts).toHaveLength(0)
  })

  it('forbids a rep flagging someone else’s message', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [] })
    const result = await flagWeakMessage(stubDb.client, auth({ repId: 'rep-2' }), {
      leadId: 'lead-1',
      messageId: 'msg-1',
      reason: 'Weak',
    })
    expect(result).toMatchObject({ ok: false, status: 403 })
    expect(stubDb.inserts).toHaveLength(0)
  })

  it('lets a manager flag a rep message and stores the rep as the subject', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [] })
    const result = await flagWeakMessage(
      stubDb.client,
      auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' }),
      { leadId: 'lead-1', messageId: 'msg-1', reason: 'Weak' },
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.feedback.rep_id).toBe('rep-1')
  })

  it('rejects an inbound or empty message', async () => {
    const inbound = stub({
      messages: [{ ...MESSAGE, direction: 'inbound' }],
      message_feedback: [],
    })
    const blocked = await flagWeakMessage(inbound.client, auth(), {
      leadId: 'lead-1',
      messageId: 'msg-1',
      reason: 'Weak',
    })
    expect(blocked).toMatchObject({ ok: false, status: 400 })

    const empty = stub({
      messages: [{ ...MESSAGE, draft_text: null, sent_text: null }],
      message_feedback: [],
    })
    const rejected = await flagWeakMessage(empty.client, auth(), {
      leadId: 'lead-1',
      messageId: 'msg-1',
      reason: 'Weak',
    })
    expect(rejected).toMatchObject({ ok: false, status: 400 })
  })

  it('404s a message outside the organization', async () => {
    const stubDb = stub({ messages: [], message_feedback: [] })
    const result = await flagWeakMessage(stubDb.client, auth(), {
      leadId: 'lead-1',
      messageId: 'msg-other',
      reason: 'Weak',
    })
    expect(result).toMatchObject({ ok: false, status: 404 })
  })

  it('stores the chosen category', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [] })
    const result = await flagWeakMessage(stubDb.client, auth(), {
      leadId: 'lead-1',
      messageId: 'msg-1',
      reason: 'Too generic',
      category: 'generic',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.feedback.category).toBe('generic')
    expect(stubDb.inserts[0].row.category).toBe('generic')
  })

  it('ignores an unknown category rather than storing it', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [] })
    const result = await flagWeakMessage(stubDb.client, auth(), {
      leadId: 'lead-1',
      messageId: 'msg-1',
      reason: 'Weak',
      category: 'not-a-category',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.feedback.category).toBeNull()
  })
})

describe('reviewFeedback', () => {
  it('forbids a rep from reviewing', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    const result = await reviewFeedback(stubDb.client, auth(), {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: 'Better',
    })
    expect(result).toMatchObject({ ok: false, status: 403 })
    expect(stubDb.updates).toHaveLength(0)
  })

  it('approves an alternative, records coaching and opens one task', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(stubDb.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: 'Better alternative',
      coachingNote: 'Open with the prospect’s goal.',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.feedback.status).toBe('APPROVED')
    expect(result.feedback.approved_text).toBe('Better alternative')
    expect(result.feedback.coaching_note).toBe('Open with the prospect’s goal.')
    expect(result.feedback.reviewed_by).toBe('rep-manager')
    expect(result.coaching).toMatchObject({ taskId: 'task-1', created: true })
    expect(tasksMock.createAssignedTask).toHaveBeenCalledTimes(1)
    expect(tasksMock.createAssignedTask.mock.calls[0][2]).toMatchObject({
      kind: 'REVIEW',
      assigneeRepId: 'rep-1',
    })
  })

  it('requires an approved alternative', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(stubDb.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: '   ',
    })
    expect(result).toMatchObject({ ok: false, status: 400 })
  })

  it('records a bounded communication preference on approval and notifies the rep', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK], leads: [LEAD] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const approvedText = 'Better alternative '.repeat(40) // > 500 chars
    const result = await reviewFeedback(stubDb.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText,
      coachingNote: 'Open with the prospect’s goal.',
    })
    expect(result.ok).toBe(true)
    expect(learningMock.recordCommunicationPreference).toHaveBeenCalledTimes(1)
    const [, scopeAuth, input] = learningMock.recordCommunicationPreference.mock.calls[0]
    expect(scopeAuth.repId).toBe('rep-manager')
    expect(input).toMatchObject({
      profileId: 'prof-1',
      channel: 'linkedin',
      objective: 'technical_collaboration',
      category: 'generic',
      sourceFeedbackId: 'fb-1',
    })
    expect(input.preference.length).toBeLessThanOrEqual(500)
    expect(notifyMock.notifyOnce).toHaveBeenCalledWith(
      stubDb.client,
      expect.objectContaining({
        organizationId: 'org-1',
        recipientId: 'rep-1',
        link: '/leads/lead-1',
        dedupeKey: 'feedback_reviewed:fb-1',
      }),
    )
  })

  it('does not record a preference when the flag has no category', async () => {
    const stubDb = stub({
      messages: [MESSAGE],
      message_feedback: [{ ...FEEDBACK, category: null }],
      leads: [LEAD],
    })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(stubDb.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: 'Better alternative',
    })
    expect(result.ok).toBe(true)
    expect(learningMock.recordCommunicationPreference).not.toHaveBeenCalled()
  })

  it('still succeeds when the learning module is unavailable', async () => {
    learningMock.recordCommunicationPreference.mockResolvedValue({ ok: false, error: 'learning module unavailable' })
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK], leads: [LEAD] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(stubDb.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: 'Better alternative',
    })
    expect(result.ok).toBe(true)
  })

  it('notifies the rep on dismissal too', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK], leads: [LEAD] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(stubDb.client, manager, {
      feedbackId: 'fb-1',
      action: 'dismiss',
    })
    expect(result.ok).toBe(true)
    expect(learningMock.recordCommunicationPreference).not.toHaveBeenCalled()
    expect(notifyMock.notifyOnce).toHaveBeenCalledWith(
      stubDb.client,
      expect.objectContaining({ recipientId: 'rep-1', dedupeKey: 'feedback_reviewed:fb-1' }),
    )
  })

  it('dismisses without a coaching task', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(stubDb.client, manager, {
      feedbackId: 'fb-1',
      action: 'dismiss',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.feedback.status).toBe('DISMISSED')
    expect(result.coaching).toBeNull()
    expect(tasksMock.createAssignedTask).not.toHaveBeenCalled()
  })

  it('forbids a manager reviewing outside their team scope', async () => {
    scopeMock.repInScope.mockReturnValue(false)
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(stubDb.client, manager, {
      feedbackId: 'fb-1',
      action: 'approve',
      approvedText: 'Better',
    })
    expect(result).toMatchObject({ ok: false, status: 403 })
  })

  it('404s feedback that does not belong to the lead in the URL', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const result = await reviewFeedback(stubDb.client, manager, {
      feedbackId: 'fb-1',
      leadId: 'lead-2',
      action: 'approve',
      approvedText: 'Better',
    })
    expect(result).toMatchObject({ ok: false, status: 404 })
  })
})

describe('listManagerFeedback', () => {
  it('narrows to the manager’s scope and attaches the business outcome separately', async () => {
    scopeMock.resolveOperationalScope.mockResolvedValue({
      mode: 'team',
      orgId: 'org-1',
      actorRepId: 'rep-manager',
      repIds: ['rep-1'],
    })
    const stubDb = stub({
      message_feedback: [FEEDBACK, { ...FEEDBACK, id: 'fb-2', rep_id: 'rep-2' }],
      messages: [{ ...MESSAGE, organization_id: 'org-1' }],
      leads: [{ id: 'lead-1', organization_id: 'org-1', company: 'Acme', status: 'won' }],
      reps: [{ id: 'rep-1', organization_id: 'org-1', name: 'Rita' }],
    })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const items: ManagerFeedbackItem[] = await listManagerFeedback(stubDb.client, manager)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      repId: 'rep-1',
      repName: 'Rita',
      leadCompany: 'Acme',
      signalType: 'HUMAN_PREFERENCE',
      businessOutcome: 'won',
      category: 'generic',
    })
  })

  it('returns the full original message for the review queue', async () => {
    const body = 'Full original message body.'.repeat(40)
    const stubDb = stub({
      message_feedback: [FEEDBACK],
      messages: [{ ...MESSAGE, sent_text: body, draft_text: body }],
      leads: [LEAD],
      reps: [{ id: 'rep-1', organization_id: 'org-1', name: 'Rita' }],
    })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const items = await listManagerFeedback(stubDb.client, manager)
    expect(items[0].messageText.length).toBe(body.length)
    expect(items[0].messageText).toBe(body)
  })

  it('keeps reviewed flags as append-only history', async () => {
    const stubDb = stub({
      message_feedback: [
        FEEDBACK,
        {
          ...FEEDBACK,
          id: 'fb-2',
          status: 'APPROVED',
          approved_text: 'Better',
          coaching_note: 'Coach this',
          reviewed_by: 'rep-manager',
          reviewed_at: '2026-12-02T10:00:00.000Z',
        },
      ],
      messages: [MESSAGE],
      leads: [LEAD],
      reps: [{ id: 'rep-1', organization_id: 'org-1', name: 'Rita' }],
    })
    const manager = auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' })
    const items = await listManagerFeedback(stubDb.client, manager)
    const reviewed = items.find((item) => item.id === 'fb-2')
    expect(reviewed).toMatchObject({
      status: 'APPROVED',
      approvedText: 'Better',
      coachingNote: 'Coach this',
      reviewedBy: 'rep-manager',
    })
  })
})

describe('listLeadFeedback', () => {
  it('returns the rep’s flags with category, approved text and the coaching task', async () => {
    const stubDb = stub({
      leads: [LEAD],
      message_feedback: [
        {
          ...FEEDBACK,
          status: 'APPROVED',
          approved_text: 'Better alternative',
          coaching_note: 'Open with the goal.',
        },
      ],
      assigned_tasks: [
        { id: 'task-9', organization_id: 'org-1', lead_id: 'lead-1', kind: 'REVIEW', title: 'Coach — weak outreach message msg-1', status: 'OPEN' },
      ],
    })
    const items = await listLeadFeedback(stubDb.client, auth(), 'lead-1')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      message_id: 'msg-1',
      category: 'generic',
      status: 'APPROVED',
      approved_text: 'Better alternative',
      coaching_note: 'Open with the goal.',
      coachingTask: { id: 'task-9', status: 'OPEN' },
    })
  })

  it('returns nothing when the viewer cannot open the lead', async () => {
    scopeMock.canOpenLead.mockReturnValue(false)
    const stubDb = stub({ leads: [LEAD], message_feedback: [FEEDBACK], assigned_tasks: [] })
    const items = await listLeadFeedback(stubDb.client, auth(), 'lead-1')
    expect(items).toHaveLength(0)
  })
})

describe('feedback API routes', () => {
  async function postFlag(payload: Record<string, unknown>, leadId = 'lead-1') {
    const { POST } = await import('@/app/api/leads/[id]/feedback/route')
    const req = new Request(`http://localhost/api/leads/${leadId}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const res = await POST(req, { params: Promise.resolve({ id: leadId }) })
    return { status: res.status, body: (await res.json()) as Record<string, unknown> }
  }

  async function postReview(payload: Record<string, unknown>, leadId = 'lead-1') {
    const { POST } = await import('@/app/api/leads/[id]/feedback/review/route')
    const req = new Request(`http://localhost/api/leads/${leadId}/feedback/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const res = await POST(req, { params: Promise.resolve({ id: leadId }) })
    return { status: res.status, body: (await res.json()) as Record<string, unknown> }
  }

  it('401s an unauthenticated flag', async () => {
    serverMock.auth.mockResolvedValue(null)
    const { status } = await postFlag({ messageId: 'msg-1', reason: 'Weak' })
    expect(status).toBe(401)
  })

  it('400s a flag without a reason', async () => {
    const { status } = await postFlag({ messageId: 'msg-1' })
    expect(status).toBe(400)
  })

  it('400s an unknown category', async () => {
    const { status } = await postFlag({ messageId: 'msg-1', reason: 'Weak', category: 'bogus' })
    expect(status).toBe(400)
  })

  it('creates once (201) then dedupes (200)', async () => {
    const stubDb = stub({ messages: [MESSAGE], message_feedback: [] })
    serverMock.client = stubDb.client
    const first = await postFlag({ messageId: 'msg-1', reason: 'Too generic' })
    expect(first.status).toBe(201)
    expect(first.body.created).toBe(true)

    const second = await postFlag({ messageId: 'msg-1', reason: 'Too generic' })
    expect(second.status).toBe(200)
    expect(second.body.created).toBe(false)
    expect(stubDb.inserts).toHaveLength(1)
  })

  it('403s a rep reviewing and allows a manager', async () => {
    const repDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    serverMock.client = repDb.client
    serverMock.auth.mockResolvedValue(auth())
    const rep = await postReview({ feedbackId: 'fb-1', action: 'approve', approvedText: 'Better' })
    expect(rep.status).toBe(403)

    const managerDb = stub({ messages: [MESSAGE], message_feedback: [FEEDBACK] })
    serverMock.client = managerDb.client
    serverMock.auth.mockResolvedValue(
      auth({ repId: 'rep-manager', isManager: true, organizationRole: 'MANAGER' }),
    )
    const manager = await postReview({ feedbackId: 'fb-1', action: 'approve', approvedText: 'Better' })
    expect(manager.status).toBe(200)
    expect(manager.body.feedback).toMatchObject({ status: 'APPROVED' })
  })

  it('403s a rep on the manager queue', async () => {
    const { GET } = await import('@/app/api/manager/feedback/route')
    serverMock.auth.mockResolvedValue(auth())
    const res = await GET()
    expect(res.status).toBe(403)
  })
})

describe('V13 feedback migration contract', () => {
  const sql = readFileSync('supabase/migrations/20261215000000_v13_feedback.sql', 'utf8')

  it('creates one table with the dedupe key and the human/outcome discriminator', () => {
    expect(sql).toContain('create table if not exists message_feedback')
    expect(sql).toContain('signal_type text not null default \'HUMAN_PREFERENCE\'')
    expect(sql).toContain("check (signal_type in ('HUMAN_PREFERENCE', 'BUSINESS_OUTCOME'))")
    expect(sql).toContain('unique (organization_id, message_id)')
  })

  it('enables org RLS and never allows delete', () => {
    expect(sql).toContain('alter table message_feedback enable row level security')
    expect(sql).toContain('organization_id = current_org_id()')
    expect(sql).not.toContain('for delete')
  })
})

describe('V13.1 feedback category migration contract', () => {
  const sql = readFileSync('supabase/migrations/20261215100000_v131_feedback_category.sql', 'utf8')

  it('adds the category column additively and constrains it to the ten categories', () => {
    expect(sql).toContain('add column if not exists category text')
    expect(sql).toContain('message_feedback_category_check')
    for (const category of [
      'wrong_identity', 'wrong_company', 'generic', 'poor_relevance',
      'unsupported_claim', 'missed_opportunity', 'unnecessary_pitch',
      'incorrect_tone', 'excessive_length', 'incorrect_next_action',
    ]) {
      expect(sql).toContain(`'${category}'`)
    }
  })
})
