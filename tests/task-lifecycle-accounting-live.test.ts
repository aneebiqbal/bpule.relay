/**
 * ACCT-D10 — current task state vs immutable history.
 *
 * Two semantics, one source each:
 *   current  — `assigned_tasks.status` / `completed_at` (Admin, Team, Dashboard)
 *   history  — `task_events` (Performance, Activity History), never rewritten
 *
 * A completion counts in a window NET of reopenings in that same window, so a
 * completed-then-reopened task stops inflating "completed today" without
 * deleting the event that records what happened.
 *
 * Requires the disposable live database. Never production.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, dbClientFor, serviceDbClient } from '@/lib/db/client'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'
import { completeAssignedTask, reopenAssignedTask } from '@/lib/tasks/assigned-tasks'
import type { AuthContext } from '@/lib/auth/organization'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const ORG = 'fafafafa-0000-4000-8000-000000000001'
const ORG_B = 'fafafafa-0000-4000-8000-000000000002'
const REP = 'fafafafa-0000-4000-8000-000000000011'
const REP_B = 'fafafafa-0000-4000-8000-000000000012'
const REP_AUTH = 'fafafafa-0000-4000-8000-000000000021'
const REP_B_AUTH = 'fafafafa-0000-4000-8000-000000000022'
const TASK = 'fafafafa-0000-4000-8000-000000000031'

let service: ReturnType<typeof serviceDbClient>

const authFor = (repId: string): AuthContext => ({
  repId,
  orgId: ORG,
  orgName: 'task-lifecycle',
  organizationRole: 'MEMBER',
  teamMemberships: [],
  managedTeamIds: [],
  memberTeamIds: [],
  capabilities: new Set(['VIEW_OWN_WORK', 'EXECUTE_OWN_WORK']),
  isOwner: false,
  isAdmin: false,
  isManager: false,
  isMember: true,
})

const ctx = () => authFor(REP)

async function resetTask(): Promise<void> {
  await service.raw(`delete from task_events where task_id = $1`, [TASK])
  await service.raw(`delete from assigned_tasks where id = $1`, [TASK])
  await service.raw(
    `insert into assigned_tasks (id, organization_id, assignee_rep_id, created_by_rep_id, kind, title, status)
     values ($1,$2,$3,$3,'REVIEW','Task lifecycle ${RUN}','OPEN')`,
    [TASK, ORG, REP],
  )
}

async function taskRow() {
  const { data } = await service
    .from('assigned_tasks')
    .select('status, completed_at, assignee_rep_id')
    .eq('id', TASK)
    .maybeSingle()
  return data as { status: string; completed_at: string | null; assignee_rep_id: string } | null
}

async function events(): Promise<Array<{ event_type: string; actor_rep_id: string | null; created_at: string }>> {
  const { data } = await service
    .from('task_events')
    .select('event_type, actor_rep_id, created_at')
    .eq('task_id', TASK)
    .order('created_at', { ascending: true })
  return (data ?? []) as Array<{ event_type: string; actor_rep_id: string | null; created_at: string }>
}

/** Current-state completion count for a window — the Admin/Dashboard truth. */
async function currentStateCompleted(start: string, end: string): Promise<number> {
  const { data } = await service
    .from('assigned_tasks')
    .select('id')
    .eq('organization_id', ORG)
    .eq('status', 'DONE')
    .gte('completed_at', start)
    .lt('completed_at', end)
  return (data ?? []).length
}

/** Performance's window truth: completions net of reopenings in the window. */
async function performanceWindowCompleted(start: string, end: string): Promise<number> {
  const { data } = await service
    .from('task_events')
    .select('event_type')
    .eq('organization_id', ORG)
    .in('event_type', ['TASK_COMPLETED', 'TASK_REOPENED'])
    .gte('created_at', start)
    .lt('created_at', end)
  const rows = (data ?? []) as Array<{ event_type: string }>
  const completed = rows.filter((row) => row.event_type === 'TASK_COMPLETED').length
  const reopened = rows.filter((row) => row.event_type === 'TASK_REOPENED').length
  return Math.max(0, completed - reopened)
}

const DAY = (offset: number) => {
  const start = new Date(Date.UTC(2026, 11, 1 + offset, 0, 0, 0))
  const end = new Date(Date.UTC(2026, 11, 2 + offset, 0, 0, 0))
  return { start: start.toISOString(), end: end.toISOString() }
}

describeLive('task lifecycle: current state vs history (ACCT-D10)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    service = serviceDbClient()

    for (const org of [ORG, ORG_B]) {
      await service.raw(
        `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
         values ($1, 'task-lifecycle', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
         on conflict (id) do nothing`,
        [org],
      )
    }
    for (const [repId, org, authId] of [[REP, ORG, REP_AUTH], [REP_B, ORG_B, REP_B_AUTH]] as const) {
      await service.raw(
        `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
         values ($1, $2, $3, true, now(), now()) on conflict (id) do nothing`,
        [authId, repId, `${repId}-${RUN}@task-lifecycle.test`],
      )
      await service.raw(
        `insert into reps (id, organization_id, name, role, timezone, auth_user_id)
         values ($1, $2, 'Rep', 'rep', 'UTC', $3) on conflict (id) do nothing`,
        [repId, org, authId],
      )
    }
  })

  afterAll(async () => {
    await service.raw(`delete from task_events where task_id = $1`, [TASK])
    await service.raw(`delete from assigned_tasks where id = $1`, [TASK])
    await service.raw(`delete from reps where id = any($1)`, [[REP, REP_B]])
    await service.raw(`delete from neon_auth."user" where id = any($1)`, [[REP_AUTH, REP_B_AUTH]])
    await service.raw(`delete from organizations where id = any($1)`, [[ORG, ORG_B]])
    await closeDbPool()
  })

  it('1. open → completed sets current state and appends exactly one event', async () => {
    await resetTask()
    await completeAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    expect((await taskRow())?.status).toBe('DONE')
    expect((await events()).map((event) => event.event_type)).toEqual(['TASK_COMPLETED'])
  })

  it('2. completed → reopened clears current state and keeps the completion event', async () => {
    await completeAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    await reopenAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    const row = await taskRow()
    expect(row?.status).toBe('OPEN')
    expect(row?.completed_at).toBeNull()
    const types = (await events()).map((event) => event.event_type)
    expect(types).toEqual(['TASK_COMPLETED', 'TASK_REOPENED'])
  })

  it('3. reopened → completed again appends a second completion', async () => {
    await resetTask()

    await completeAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    await reopenAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    await completeAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    expect((await taskRow())?.status).toBe('DONE')
    expect((await events()).filter((event) => event.event_type === 'TASK_COMPLETED')).toHaveLength(2)
  })

  it('4. a repeated completion request is a no-op', async () => {
    await resetTask()

    await completeAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    await completeAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    expect((await events()).filter((event) => event.event_type === 'TASK_COMPLETED')).toHaveLength(1)
  })

  it('5. concurrent completion and reopening leave a consistent state and history', async () => {
    await resetTask()
    const client = dbClientFor(REP_AUTH)
    await Promise.allSettled([
      completeAssignedTask(client, ctx(), TASK).catch(() => undefined),
      reopenAssignedTask(client, ctx(), TASK).catch(() => undefined),
    ])
    const types = (await events()).map((event) => event.event_type)
    expect(types.filter((type) => type === 'TASK_COMPLETED')).toHaveLength(1)
    expect(types.filter((type) => type === 'TASK_REOPENED').length).toBeLessThanOrEqual(1)
    // The last event always matches the stored status.
    const row = await taskRow()
    const last = types.at(-1)
    expect(row?.status).toBe(last === 'TASK_REOPENED' ? 'OPEN' : 'DONE')
  })

  it('6. completion and reopening on different business days stay in their own windows', async () => {
    await resetTask()
    // Backdate the completion into yesterday's window, then reopen today.
    await completeAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    const yesterday = DAY(-1)
    const today = DAY(0)
    await service.raw(`update task_events set created_at = $1 where task_id = $2 and event_type = 'TASK_COMPLETED'`, [
      yesterday.start,
      TASK,
    ])
    await service.raw(`update assigned_tasks set completed_at = $1 where id = $2`, [yesterday.start, TASK])
    await reopenAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)

    expect(await currentStateCompleted(today.start, today.end)).toBe(0)
    expect(await performanceWindowCompleted(today.start, today.end)).toBe(0)
    // History is preserved in the window it happened in.
    expect(await performanceWindowCompleted(yesterday.start, yesterday.end)).toBe(1)
    expect((await events()).filter((event) => event.event_type === 'TASK_COMPLETED')).toHaveLength(1)
    expect((await events()).filter((event) => event.event_type === 'TASK_REOPENED')).toHaveLength(1)
  })

  it('7. a task with history cannot be deleted (history is preserved)', async () => {
    await resetTask()
    // Create history first, then try to remove the task row.
    await completeAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    expect((await events()).length).toBeGreaterThan(0)

    // `raw` resolves with {error} rather than rejecting.
    const result = await service.raw(`delete from assigned_tasks where id = $1`, [TASK])
    expect(result.error).not.toBeNull()
    expect(await taskRow()).not.toBeNull()
    expect((await events()).length).toBeGreaterThan(0)
  })

  it('8. cross-organization completion is denied and writes nothing', async () => {
    await resetTask()

    const before = (await events()).length
    await expect(completeAssignedTask(dbClientFor(REP_B_AUTH), authFor(REP_B), TASK)).rejects.toThrow()
    expect((await events()).length).toBe(before)
  })

  it('9. reopening never rewrites historical events', async () => {
    await resetTask()

    await resetTask()
    await completeAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    const before = await events()
    await reopenAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    const after = await events()
    expect(after.slice(0, before.length)).toEqual(before)
  })

  it('10. current-state counts and Performance window counts agree', async () => {
    await resetTask()

    await resetTask()
    await completeAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    const { start, end } = DAY(0)
    await service.raw(`update task_events set created_at = $1 where task_id = $2`, [start, TASK])
    await service.raw(`update assigned_tasks set completed_at = $1 where id = $2`, [start, TASK])

    expect(await currentStateCompleted(start, end)).toBe(1)
    expect(await performanceWindowCompleted(start, end)).toBe(1)

    await reopenAssignedTask(dbClientFor(REP_AUTH), ctx(), TASK)
    const reopenAt = new Date(Date.UTC(2026, 11, 1, 12, 0, 0)).toISOString()
    await service.raw(`update task_events set created_at = $1 where task_id = $2 and event_type = 'TASK_REOPENED'`, [
      reopenAt,
      TASK,
    ])
    // The reopen happened inside the same window: net completions are 0 and the
    // current state is OPEN — the two truths agree.
    expect(await currentStateCompleted(start, end)).toBe(0)
    expect(await performanceWindowCompleted(start, end)).toBe(0)
  })
})
