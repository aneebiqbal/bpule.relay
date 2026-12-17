/**
 * RELAY V20.4 — bulk task edits fail closed.
 *
 * A per-task loop reports partial success when one id is unknown, which reads as
 * a completed bulk action that silently skipped half the selection. The
 * pre-flight existence check must reject the whole request before any write.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AuthContext } from '@/lib/auth/organization'
import { closeDbPool, serviceDbClient } from '@/lib/db/client'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'
import { createAssignedTask } from '@/lib/tasks/assigned-tasks'
import { bulkEditAssignedTasks } from '@/lib/tasks/assignment'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const ORG = 'dadada00-0000-4000-8000-0000000000d1'
const ADMIN = 'dadada00-0000-4000-8000-0000000000d2'
const REP = 'dadada00-0000-4000-8000-0000000000d3'
const PROFILE = 'dadada00-0000-4000-8000-0000000000d4'

let service: ReturnType<typeof serviceDbClient>

const auth: AuthContext = {
  repId: ADMIN,
  orgId: ORG,
  orgName: 'bulk-live',
  organizationRole: 'ADMIN',
  teamMemberships: [],
  managedTeamIds: [],
  memberTeamIds: [],
  capabilities: new Set(['MANAGE_TEAM_TARGETS']),
  isOwner: false,
  isAdmin: true,
  isManager: true,
  isMember: true,
}

describeLive('bulk task edits fail closed (V20.4)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    service = serviceDbClient()
    await service.raw(
      `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
       values ($1, 'bulk-live', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}') on conflict (id) do nothing`,
      [ORG],
    )
    await service.raw(
      `insert into reps (id, organization_id, name, role, timezone) values ($1, $2, 'Bulk Admin', 'admin', 'UTC'), ($3, $2, 'Bulk Rep', 'rep', 'UTC') on conflict (id) do nothing`,
      [ADMIN, ORG, REP],
    )
    await service.raw(
      `insert into profiles (id, organization_id, platform, display_name) values ($1, $2, 'linkedin', 'Bulk Person') on conflict (id) do nothing`,
      [PROFILE, ORG],
    )
  })

  afterAll(async () => {
    await service.raw(`delete from task_events where organization_id = $1`, [ORG])
    await service.raw(`delete from assigned_tasks where organization_id = $1`, [ORG])
    await closeDbPool()
  })

  it('changes nothing when one selected task is unknown', async () => {
    const good = await createAssignedTask(service, auth, {
      assigneeRepId: REP,
      kind: 'ADMIN',
      title: 'Bulk target',
      profileId: PROFILE,
    })
    const before = await service.raw(`select title from assigned_tasks where id = $1`, [good.id])
    const missing = 'dadada00-0000-4000-8000-0000000000d9'

    const results = await bulkEditAssignedTasks(service, auth, [good.id, missing], { title: 'Bulk Renamed' })
    expect(results.every((row) => row.ok === false)).toBe(true)

    const after = await service.raw(`select title from assigned_tasks where id = $1`, [good.id])
    expect((after.data as Array<{ title: string }>)[0].title).toBe(
      (before.data as Array<{ title: string }>)[0].title,
    )
  })
})
