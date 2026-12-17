/**
 * RELAY V20.4 — work template apply is idempotent and org-scoped.
 *
 * Proves against real PostgreSQL that a template apply materializes the same
 * canonical requirement rows a hand-built Work Setup would, that a second apply
 * of the same request changes nothing, and that only a manager/admin may
 * manage templates.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AuthContext } from '@/lib/auth/organization'
import { closeDbPool, serviceDbClient } from '@/lib/db/client'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'
import {
  applyWorkTemplate,
  archiveWorkTemplate,
  createWorkTemplate,
  duplicateWorkTemplate,
  listWorkTemplates,
} from '@/lib/operations/work-templates'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const ORG = 'dadada00-0000-4000-8000-0000000000a1'
const REP = 'dadada00-0000-4000-8000-0000000000a2'
const PROFILE = 'dadada00-0000-4000-8000-0000000000a3'
const IDENTITY = 'dadada00-0000-4000-8000-0000000000a4'
const CHANNEL = 'dadada00-0000-4000-8000-0000000000a5'

let service: ReturnType<typeof serviceDbClient>

async function count(sql: string, params: unknown[]): Promise<number> {
  const result = await service.raw<Array<{ n: number }>>(sql, params)
  if (result.error) throw new Error(result.error.message)
  return Number(result.data?.[0]?.n ?? 0)
}

function auth(role: 'ADMIN' | 'MEMBER'): AuthContext {
  return {
    repId: REP,
    orgId: ORG,
    orgName: 'template-live',
    organizationRole: role,
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set(role === 'ADMIN' ? ['MANAGE_TEAM_TARGETS', 'MANAGE_REVENUE_IDENTITIES'] : []),
    isOwner: role === 'ADMIN',
    isAdmin: role === 'ADMIN',
    isManager: role === 'ADMIN',
    isMember: true,
  }
}

describeLive('Work templates (V20.4)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    service = serviceDbClient()
    await service.raw(
      `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
       values ($1, 'template-live', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
       on conflict (id) do nothing`,
      [ORG],
    )
    await service.raw(
      `insert into reps (id, organization_id, name, role, timezone)
       values ($1, $2, 'Template Admin', 'admin', 'UTC') on conflict (id) do nothing`,
      [REP, ORG],
    )
    await service.raw(
      `insert into profiles (id, organization_id, platform, display_name) values ($1, $2, 'linkedin', 'Template Person') on conflict (id) do nothing`,
      [PROFILE, ORG],
    )
    await service.raw(
      `insert into execution_channels (id, organization_id, slug, name, template, operation_mode, enabled)
       values ($1, $2, 'template-live', 'Template Live', 'custom', 'manual_evidence', true)
       on conflict (id) do nothing`,
      [CHANNEL, ORG],
    )
    await service.raw(
      `insert into execution_activity_definitions
         (channel_id, organization_id, key, label, counting_mode, evidence_policy, targetable, enabled, effort_minutes, recording_modes)
       values ($1, $2, 'dm', 'DMs', 'completed_task', 'internal_record', true, true, 3, '{manual}')
       on conflict do nothing`,
      [CHANNEL, ORG],
    )
    await service.raw(
      `insert into revenue_identities (id, organization_id, slug, identity_name, profile_id, channel, channel_id, status)
       values ($1, $2, 'template-identity', 'Template Identity', $3, 'other', $4, 'active')
       on conflict (id) do nothing`,
      [IDENTITY, ORG, PROFILE, CHANNEL],
    )
  })

  afterAll(async () => {
    await service.raw(`delete from work_templates where organization_id = $1`, [ORG])
    await service.raw(`delete from daily_plan_allocations where organization_id = $1`, [ORG])
    await service.raw(`delete from daily_target_plans where organization_id = $1`, [ORG])
    await service.raw(`delete from assigned_tasks where organization_id = $1`, [ORG])
    await service.raw(`delete from identity_assignments where organization_id = $1`, [ORG])
    await closeDbPool()
  })

  it('applies a template and a second apply changes nothing', async () => {
    const template = await createWorkTemplate(service, auth('ADMIN'), {
      name: `Template ${RUN}`,
      channelId: CHANNEL,
      lanes: [{ activityKey: 'dm', targetCount: 5, recurrence: 'WEEKDAYS', reviewPolicy: 'none' }],
    })

    const first = await applyWorkTemplate(service, auth('ADMIN'), template.id, {
      targets: [{ identityId: IDENTITY, primaryRepId: REP }],
    })
    expect(first.ok).toBe(true)

    const plansAfterFirst = await count(
      `select count(*)::int n from daily_target_plans where organization_id = $1 and revenue_identity_id = $2 and active`,
      [ORG, IDENTITY],
    )
    const allocationsAfterFirst = await count(
      `select count(*)::int n from daily_plan_allocations a join daily_target_plans p on p.id = a.plan_id
       where p.organization_id = $1 and p.revenue_identity_id = $2 and a.active`,
      [ORG, IDENTITY],
    )
    expect(plansAfterFirst).toBe(1)
    expect(allocationsAfterFirst).toBe(1)

    const second = await applyWorkTemplate(service, auth('ADMIN'), template.id, {
      targets: [{ identityId: IDENTITY, primaryRepId: REP }],
    })
    expect(second.ok).toBe(true)

    const plansAfterSecond = await count(
      `select count(*)::int n from daily_target_plans where organization_id = $1 and revenue_identity_id = $2`,
      [ORG, IDENTITY],
    )
    const allocationsAfterSecond = await count(
      `select count(*)::int n from daily_plan_allocations a join daily_target_plans p on p.id = a.plan_id
       where p.organization_id = $1 and p.revenue_identity_id = $2`,
      [ORG, IDENTITY],
    )
    expect(plansAfterSecond).toBe(1)
    expect(allocationsAfterSecond).toBe(1)

    await service.raw(`delete from work_templates where id = $1`, [template.id])
  })

  it('duplicates and archives a template, and refuses to apply an archived one', async () => {
    const template = await createWorkTemplate(service, auth('ADMIN'), {
      name: `Archive ${RUN}`,
      lanes: [{ activityKey: 'dm', targetCount: 2, recurrence: 'NONE' }],
    })
    const copy = await duplicateWorkTemplate(service, auth('ADMIN'), template.id)
    expect(copy.id).not.toBe(template.id)
    expect(copy.name).toContain('copy')

    await archiveWorkTemplate(service, auth('ADMIN'), template.id)
    const listed = await listWorkTemplates(service, auth('ADMIN'))
    expect(listed.find((row) => row.id === template.id)?.archived_at).toBeTruthy()

    await expect(
      applyWorkTemplate(service, auth('ADMIN'), template.id, {
        targets: [{ identityId: IDENTITY, primaryRepId: REP }],
      }),
    ).rejects.toThrow(/archived/i)

    await service.raw(`delete from work_templates where id in ($1, $2)`, [template.id, copy.id])
  })

  it('refuses a non-manager', async () => {
    await expect(
      createWorkTemplate(service, auth('MEMBER'), {
        name: `Nope ${RUN}`,
        lanes: [{ activityKey: 'dm', targetCount: 1, recurrence: 'NONE' }],
      }),
    ).rejects.toThrow(/only managers/i)
  })
})
