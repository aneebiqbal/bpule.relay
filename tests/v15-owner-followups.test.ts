import { describe, expect, it } from 'vitest'
import {
  buildOwnerFollowUpTask,
  isFollowUpRelationship,
  resolveFollowUpDueAt,
  submitOwnerFollowUp,
  toCreateAssignedTaskInput,
} from '@/lib/operations/followups'

const base = {
  assigneeRepId: 'rep-1',
  company: 'SonicVox',
  now: '2026-12-11T09:00:00.000Z',
}

describe('V15 owner follow-up builder', () => {
  it('builds a canonical FOLLOW_UP task for the assignee', () => {
    const task = buildOwnerFollowUpTask({ ...base, relationship: 'opportunity' })
    expect(task.kind).toBe('FOLLOW_UP')
    expect(task.assigneeRepId).toBe('rep-1')
    expect(task.priority).toBe('HIGH')
    expect(task.title).toBe('Follow up — SonicVox')
    expect(task.description).toContain('Relationship: Commercial opportunity.')
    expect(toCreateAssignedTaskInput(task)).toMatchObject({
      assigneeRepId: 'rep-1',
      kind: 'FOLLOW_UP',
      title: 'Follow up — SonicVox',
    })
  })

  it('never writes a talent, partnership or channel contact as a deal', () => {
    for (const relationship of ['talent', 'partnership', 'channel'] as const) {
      const task = buildOwnerFollowUpTask({ ...base, relationship })
      expect(task.description).not.toMatch(/\bdeal\b/i)
      expect(task.title).not.toMatch(/\bdeal\b/i)
      expect(task.description).toContain('Not a confirmed sales opportunity')
      expect(task.description).toContain(`owner-followup:${relationship}`)
    }
  })

  it('uses an explicit due date and falls back to +24h', () => {
    expect(resolveFollowUpDueAt('2026-12-12T17:00:00Z')).toBe('2026-12-12T17:00:00.000Z')
    expect(resolveFollowUpDueAt(null, new Date('2026-12-11T09:00:00Z'))).toBe('2026-12-12T09:00:00.000Z')
    const task = buildOwnerFollowUpTask({ ...base, relationship: 'channel', dueAt: '2026-12-15T09:00:00Z' })
    expect(task.dueAt).toBe('2026-12-15T09:00:00.000Z')
  })

  it('refuses anonymous or empty follow-ups', () => {
    expect(() => buildOwnerFollowUpTask({ ...base, assigneeRepId: '', relationship: 'opportunity' })).toThrow()
    expect(() => buildOwnerFollowUpTask({ ...base, company: '   ', relationship: 'opportunity' })).toThrow()
    expect(() => buildOwnerFollowUpTask({ ...base, relationship: 'nope' as never })).toThrow()
  })

  it('validates the relationship enum', () => {
    expect(isFollowUpRelationship('talent')).toBe(true)
    expect(isFollowUpRelationship('deal')).toBe(false)
  })
})

describe('V15 owner follow-up delivery', () => {
  it('posts the canonical task body to the canonical task API', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ task: { id: 'task-1' } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const result = await submitOwnerFollowUp(
      { ...base, relationship: 'partnership', note: 'Keep the intro swap warm' },
      fetchImpl,
    )

    expect(result.id).toBe('task-1')
    expect(result.task.assigneeRepId).toBe('rep-1')
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('/api/tasks')
    expect(calls[0].init.method).toBe('POST')
    const body = JSON.parse(String(calls[0].init.body))
    expect(body).toMatchObject({
      assigneeRepId: 'rep-1',
      kind: 'FOLLOW_UP',
      title: 'Nurture partnership — SonicVox',
      description: expect.stringContaining('owner-followup:partnership'),
    })
  })

  it('surfaces the canonical API error', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: 'Assignee outside your team scope' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch
    await expect(submitOwnerFollowUp({ ...base, relationship: 'opportunity' }, fetchImpl)).rejects.toThrow(
      'Assignee outside your team scope',
    )
  })
})
