/**
 * Atomic responsibility transfer against real PostgreSQL.
 *
 * The service contract tests emulate the procedure; these tests execute the
 * shipped `transfer_assigned_tasks` function in a disposable database and pin
 * the integrity boundaries the mission requires:
 *   - conflicting open REVIEWs are identified before confirmation;
 *   - ABORT changes nothing (no partial transfer);
 *   - a successful transfer is atomic and preserves attribution;
 *   - a retry moves nothing and never double-audits;
 *   - historical (DONE) rows are never touched;
 *   - a foreign organization cannot move rows.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { closeDbPool, serviceDbClient } from '@/lib/db/client'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const ORG = 'e2e2e2e2-0000-4000-8000-0000000000a1'
const ORG2 = 'e2e2e2e2-0000-4000-8000-0000000000a2'
const FROM = 'e2e2e2e2-0000-4000-8000-0000000000b1'
const TO = 'e2e2e2e2-0000-4000-8000-0000000000b2'
const ACTOR = 'e2e2e2e2-0000-4000-8000-0000000000b3'

let service: ReturnType<typeof serviceDbClient>

interface FnResult {
  status: string
  tasks?: Array<Record<string, unknown>>
  conflicts?: Array<{ id: string; title: string; reason: string }>
  count?: number
  transferred?: number
}

async function transfer(args: {
  org?: string
  from?: string | null
  to?: string
  actor?: string
  taskIds?: string[] | null
  profileId?: string | null
  dryRun?: boolean
  conflictPolicy?: string
}): Promise<FnResult> {
  const { data, error } = await service.raw(
    `select public.transfer_assigned_tasks($1,$2,$3,$4,$5,$6,$7,$8,$9) as result`,
    [
      args.org ?? ORG,
      args.from ?? FROM,
      args.to ?? TO,
      args.actor ?? ACTOR,
      args.taskIds ?? null,
      null,
      args.profileId ?? null,
      args.dryRun ?? false,
      args.conflictPolicy ?? 'ABORT',
    ],
  )
  if (error) throw new Error(error.message)
  return (data as Array<{ result: FnResult }>)[0].result
}

async function seedTasks(): Promise<Record<string, string>> {
  const ids: Record<string, string> = {}
  const rows: Array<[string, string, string | null, string]> = [
    ['t-review-a', 'REVIEW', 'Review A', FROM],
    ['t-review-b', 'REVIEW', 'Review B', FROM],
    ['t-custom', 'CUSTOM', 'Custom work', FROM],
    ['t-existing', 'REVIEW', 'Review B', TO],
    ['t-done', 'REVIEW', 'Review C', FROM],
  ]
  for (const [id, kind, title, assignee] of rows) {
    const { data, error } = await service
      .from('assigned_tasks')
      .insert({
        organization_id: ORG,
        assignee_rep_id: assignee,
        created_by_rep_id: ACTOR,
        kind,
        title,
        status: id === 't-done' ? 'DONE' : 'OPEN',
      })
      .select('id')
      .single()
    if (error) throw new Error(error.message)
    ids[id] = (data as { id: string }).id
  }
  return ids
}

describeLive('atomic responsibility transfer (live PostgreSQL)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    service = serviceDbClient()
    for (const org of [ORG, ORG2]) {
      const { error: orgError } = await service.raw(
        `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
         values ($1, 'transfer-live', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
         on conflict (id) do nothing`,
        [org],
      )
      if (orgError) throw new Error(orgError.message)
    }
    for (const rep of [FROM, TO, ACTOR]) {
      const { error: repError } = await service.raw(
        `insert into reps (id, organization_id, name, role, timezone, auth_user_id, active)
         values ($1, $2, $3, 'rep', 'UTC', null, true) on conflict (id) do nothing`,
        [rep, ORG, rep],
      )
      if (repError) throw new Error(repError.message)
    }
  }, 120_000)

  beforeEach(async () => {
    await service.raw(`delete from task_events where organization_id = $1`, [ORG])
    await service.raw(`delete from assigned_tasks where organization_id = $1`, [ORG])
  })

  afterAll(async () => {
    await service.raw(`delete from task_events where organization_id = $1`, [ORG])
    await service.raw(`delete from assigned_tasks where organization_id = $1`, [ORG])
    await service.raw(`delete from reps where id = any($1)`, [[FROM, TO, ACTOR]])
    await service.raw(`delete from organizations where id = any($1)`, [[ORG, ORG2]])
    await closeDbPool()
  })

  it('previews the conflicting open REVIEW without moving anything', async () => {
    const ids = await seedTasks()
    const result = await transfer({ dryRun: true })
    // ABORT surfaces the conflict up front (no mutable rows, no partial preview).
    expect(result.status).toBe('conflict')
    expect(result.conflicts).toEqual([{ id: ids['t-review-b'], title: 'Review B', reason: 'open_review_exists' }])
    const { data } = await service.from('assigned_tasks').select('id, assignee_rep_id').eq('organization_id', ORG)
    const moved = (data ?? []).filter((row) => row.assignee_rep_id === TO && row.id !== ids['t-existing'])
    expect(moved).toHaveLength(0)
  })

  it('ABORT leaves every original assignment unchanged', async () => {
    const ids = await seedTasks()
    const result = await transfer({ dryRun: false, conflictPolicy: 'ABORT' })
    expect(result.status).toBe('conflict')
    expect(result.transferred).toBe(0)
    const { data } = await service.from('assigned_tasks').select('id, assignee_rep_id, status').eq('organization_id', ORG)
    const byId = new Map((data ?? []).map((row) => [row.id, row]))
    expect(byId.get(ids['t-review-a'])?.assignee_rep_id).toBe(FROM)
    expect(byId.get(ids['t-review-b'])?.assignee_rep_id).toBe(FROM)
    expect(byId.get(ids['t-custom'])?.assignee_rep_id).toBe(FROM)
    expect(byId.get(ids['t-done'])?.status).toBe('DONE')
    const events = await service.from('task_events').select('id').eq('organization_id', ORG)
    expect(events.data ?? []).toHaveLength(0)
  })

  it('SKIP moves only non-conflicting work, preserves attribution and is idempotent', async () => {
    const ids = await seedTasks()
    const input = { dryRun: false, conflictPolicy: 'SKIP' as const }
    const result = await transfer(input)
    expect(result.status).toBe('applied')
    expect(result.transferred).toBe(2)
    expect(result.conflicts).toEqual([{ id: ids['t-review-b'], title: 'Review B', reason: 'open_review_exists' }])

    const { data } = await service.from('assigned_tasks').select('*').eq('organization_id', ORG)
    const byId = new Map((data ?? []).map((row) => [row.id, row]))
    expect(byId.get(ids['t-review-a'])?.assignee_rep_id).toBe(TO)
    expect(byId.get(ids['t-review-a'])?.previous_assignee_rep_id).toBe(FROM)
    expect(byId.get(ids['t-custom'])?.assignee_rep_id).toBe(TO)
    expect(byId.get(ids['t-review-b'])?.assignee_rep_id).toBe(FROM)
    expect(byId.get(ids['t-done'])?.status).toBe('DONE')

    const events = await service.from('task_events').select('*').eq('organization_id', ORG)
    const reassigned = (events.data ?? []).filter((row) => row.event_type === 'TASK_REASSIGNED')
    expect(reassigned).toHaveLength(2)
    expect(reassigned.every((row) => (row.metadata as { new_assignee_rep_id?: string }).new_assignee_rep_id === TO)).toBe(true)

    const retry = await transfer(input)
    expect(retry.transferred).toBe(0)
    const after = await service.from('task_events').select('id').eq('organization_id', ORG)
    expect(after.data).toHaveLength(reassigned.length)
  })

  it('a foreign organization cannot move rows', async () => {
    const ids = await seedTasks()
    const result = await transfer({ org: ORG2, dryRun: false, conflictPolicy: 'SKIP' })
    expect(result.transferred).toBe(0)
    const { data } = await service.from('assigned_tasks').select('assignee_rep_id').eq('id', ids['t-review-a'])
    expect(data?.[0]?.assignee_rep_id).toBe(FROM)
  })
})
