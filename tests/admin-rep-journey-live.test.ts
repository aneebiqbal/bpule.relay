/**
 * Admin → Rep journey, end to end, against the disposable PostgreSQL.
 *
 * Every step drives a canonical writer or loader with a real RLS client
 * (`dbClientFor(authUserId)`), never a mock. The fixture is a disposable
 * profile + identity created for the run and removed afterwards, so the journey
 * cannot leave a real assignment or a real credit behind.
 *
 * Steps mirror the acceptance journey: admin assigns a profile, sets a target,
 * assigns a task; the rep sees the work, completes it, records one valid
 * activity; the ledger credits exactly one; every read surface reflects it;
 * a reassignment moves the follow-up; history survives; cross-org access is
 * denied; a concurrent edit is rejected; totals reconcile to SQL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, dbClientFor, serviceDbClient } from '@/lib/db/client'
import { businessDateForOrg } from '@/lib/org-clock/load'
import { configureCoverage } from '@/lib/coverage/actions'
import { listExecutableIdentitiesForRep } from '@/lib/coverage/access'
import { saveWorkSetup } from '@/lib/operations/work-setup-write'
import {
  completeAssignedTask,
  createAssignedTask,
  listAssignedTaskRows,
  reassignAssignedTask,
} from '@/lib/tasks/assigned-tasks'
import { getOrganizationDailySummary, getRepDailySummary } from '@/lib/execution/accountability'
import { loadDailyPlanProgress } from '@/lib/targets/load-plan-progress'
import { loadCanonicalProfileAssignments } from '@/lib/profiles/canonical'
import type { AuthContext } from '@/lib/auth/organization'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const ORG = '11111111-1111-1111-1111-111111111111'
const ORG_B = '0b000000-4000-8000-0000-000000000001'
const ADMIN_REP = 'aaaaaaaa-0000-0000-0000-000000000001' // Aneeb
const ADMIN_AUTH = '4803f9c8-48ef-4f9f-9ef3-c0a59c6414c6'
const REP = 'ec4f844d-24ca-4fb5-ae4f-4138244abace' // Dawood
const REP_AUTH = '02b2d1bc-346c-469c-86cd-a200e6b74a43'
const OTHER_REP = 'aaaaaaaa-0000-0000-0000-000000000004' // Ahmad
const FOREIGN_AUTH = '88888888-8888-8888-8888-888888888888'

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
let PROFILE = ''
let IDENTITY = ''
let TODAY = ''

let admin: ReturnType<typeof serviceDbClient>
let eventIdsBefore: string[] = []
let taskIds: string[] = []

function ctx(repId: string, manager: boolean): AuthContext {
  return {
    repId,
    orgId: ORG,
    orgName: 'bpulse',
    organizationRole: manager ? 'OWNER' : 'MEMBER',
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set(
      manager
        ? ['MANAGE_REVENUE_IDENTITIES', 'MANAGE_TEAM_TARGETS', 'ASSIGN_TEAM_WORK', 'VIEW_TEAM_WORK']
        : ['VIEW_OWN_WORK', 'EXECUTE_OWN_WORK'],
    ),
    isOwner: manager,
    isAdmin: manager,
    isManager: false,
    isMember: !manager,
  }
}

const adminCtx = () => ctx(ADMIN_REP, true)
const repCtx = () => ctx(REP, false)

beforeAll(async () => {
  admin = serviceDbClient()
  TODAY = await businessDateForOrg(ORG, admin)
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .insert({
      organization_id: ORG,
      rep_id: ADMIN_REP,
      platform: 'linkedin',
      display_name: `Journey fixture ${RUN}`,
      full_name: `Journey fixture ${RUN}`,
      label: `Journey ${RUN}`,
      person_id: null,
    })
    .select('id')
    .single()
  if (profileError) throw profileError
  PROFILE = profile.id as string

  const { data: identity, error: identityError } = await admin
    .from('revenue_identities')
    .insert({
      organization_id: ORG,
      profile_id: PROFILE,
      identity_name: `Journey fixture ${RUN}`,
      channel: 'linkedin',
      status: 'active',
      slug: `journey-fixture-${RUN}`,
    })
    .select('id')
    .single()
  if (identityError) throw identityError
  IDENTITY = identity.id as string

  const { data: events } = await admin.raw<{ id: string }>('select id from action_events where organization_id = ?', [ORG])
  eventIdsBefore = (events ?? []).map((row) => row.id)
})

afterAll(async () => {
  try {
    const { data: created } = await admin.raw<{ id: string }>('select id from action_events where organization_id = ?', [ORG])
    const fresh = (created ?? []).map((row) => row.id).filter((id) => !eventIdsBefore.includes(id))
    if (fresh.length > 0) await admin.raw('delete from action_events where id in (?)', [fresh]).catch(() => {})

    await admin.raw('delete from daily_accountability where organization_id = ? and revenue_identity_id = ?', [ORG, IDENTITY]).catch(() => {})
    await admin.raw('delete from daily_plan_allocations where plan_id in (select id from daily_target_plans where revenue_identity_id = ?)', [IDENTITY]).catch(() => {})
    await admin.raw('delete from daily_target_plans where organization_id = ? and revenue_identity_id = ?', [ORG, IDENTITY]).catch(() => {})
    await admin.raw('delete from assigned_tasks where organization_id = ? and revenue_identity_id = ?', [ORG, IDENTITY]).catch(() => {})
    await admin.raw('delete from responsibility_acknowledgements where organization_id = ? and profile_id = ?', [ORG, PROFILE]).catch(() => {})
    await admin.raw('delete from profile_coverage where organization_id = ? and profile_id = ?', [ORG, PROFILE]).catch(() => {})
    await admin.raw('delete from identity_assignments where organization_id = ? and revenue_identity_id = ?', [ORG, IDENTITY]).catch(() => {})
    await admin.raw('delete from revenue_identities where organization_id = ? and id = ?', [ORG, IDENTITY]).catch(() => {})
    await admin.raw('delete from profiles where organization_id = ? and id = ?', [ORG, PROFILE]).catch(() => {})
  } finally {
    await closeDbPool()
  }
})

describeLive('Admin → Rep journey (live Postgres)', () => {
  it('completes the 20-step journey with persisted, reconciled results', async () => {
    const adminClient = dbClientFor(ADMIN_AUTH)
    const repClient = dbClientFor(REP_AUTH)

    // 1–2. Admin opens the dashboard / team workload: baseline reads.
    const before = await getOrganizationDailySummary(adminClient, { orgId: ORG, businessDate: TODAY })
    const workloadBefore = await loadDailyPlanProgress(adminClient, { orgId: ORG, businessDate: TODAY })
    const baselineCompleted = before.reps.find((row) => row.repId === REP)?.completed ?? 0

    // 3–4. Admin selects the rep and assigns the profile (primary + operator).
    const assigned = await configureCoverage({
      organizationId: ORG,
      profileId: PROFILE,
      primaryRepId: REP,
      operators: [{ repId: OTHER_REP, priority: 1 }],
      backups: [],
      actorRepId: ADMIN_REP,
      client: admin,
    })
    expect(assigned.ok).toBe(true)

    const canonical = await loadCanonicalProfileAssignments(ORG, { client: adminClient })
    const seats = canonical.profiles.find((row) => row.profileId === PROFILE)
    expect(seats).toBeTruthy()

    // 5. Admin sets the rep's daily target and allocates the lane.
    const saved = await saveWorkSetup(adminClient, {
      orgId: ORG,
      identityId: IDENTITY,
      primaryRepId: REP,
      operators: [{ repId: OTHER_REP }],
      backups: [],
      actorRepId: ADMIN_REP,
      targets: [{ activityType: 'dm', targetCount: 5 }],
      allocations: [{ activityType: 'dm', repId: REP, targetCount: 5 }],
    })
    expect(saved.ok).toBe(true)

    // 6. Admin assigns a task to the rep.
    const task = await createAssignedTask(adminClient, adminCtx(), {
      assigneeRepId: REP,
      kind: 'REVIEW',
      title: `Journey task ${RUN}`,
      profileId: PROFILE,
      revenueIdentityId: IDENTITY,
    })
    taskIds = [task.id]

    // 7–8. Rep signs in and sees the newly assigned profile.
    const repSees = await listExecutableIdentitiesForRep(repClient, ORG, REP, TODAY)
    expect(repSees.map((row) => row.id)).toContain(IDENTITY)

    const repTasks = await listAssignedTaskRows(repClient, repCtx())
    expect(repTasks.map((row) => row.id)).toContain(task.id)

    // 9. Rep completes the task.
    const completed = await completeAssignedTask(repClient, repCtx(), task.id)
    expect(completed.status).toBe('DONE')

    // 10. Rep records one valid activity.
    const recorded = await repClient.rpc<Record<string, unknown>>('record_activity_event', {
      p_rep_id: REP,
      p_identity_id: IDENTITY,
      p_activity_type: 'dm',
      p_org_id: ORG,
      p_source_event_id: null,
      p_date: TODAY,
    })
    const payload = Array.isArray(recorded.data) ? recorded.data[0] : recorded.data
    const result = (payload as Record<string, unknown>)?.record_activity_event ?? payload
    expect((result as { recorded?: boolean })?.recorded ?? true).toBe(true)

    // 11. The ledger credits exactly one action for this rep/date/type.
    const ledger = await admin.raw<{ n: number; completed: number }>(
      `select count(*)::int as n, coalesce(sum(completed_count), 0)::int as completed
         from daily_accountability
        where organization_id = ? and rep_id = ? and activity_type = ? and target_date = ?`,
      [ORG, REP, 'dm', TODAY],
    )
    expect(ledger.data?.[0]?.n).toBe(1)
    expect(ledger.data?.[0]?.completed).toBe(1)

    // 12. Admin dashboard reflects the update.
    const after = await getOrganizationDailySummary(adminClient, { orgId: ORG, businessDate: TODAY })
    const repAfter = after.reps.find((row) => row.repId === REP)
    expect((repAfter?.completed ?? 0) - baselineCompleted).toBe(1)

    // 13. Team workload reflects the update on the lane.
    const workloadAfter = await loadDailyPlanProgress(adminClient, { orgId: ORG, businessDate: TODAY })
    const lane = workloadAfter.find((row) => row.identityId === IDENTITY)
    expect(lane).toBeTruthy()
    expect(lane!.lanes.length).toBeGreaterThan(0)
    expect(lane!.completed).toBe(1)
    expect(workloadBefore.find((row) => row.identityId === IDENTITY)?.completed ?? 0).toBe(0)

    // 14. Rep performance reflects the update.
    const performance = await getRepDailySummary(adminClient, { orgId: ORG, repId: REP, businessDate: TODAY })
    expect(performance).not.toBeNull()
    expect(performance!.completed).toBeGreaterThanOrEqual(1)

    // 15. Admin reassigns a follow-up to another rep.
    const followUp = await createAssignedTask(adminClient, adminCtx(), {
      assigneeRepId: REP,
      kind: 'FOLLOW_UP',
      title: `Journey follow-up ${RUN}`,
      profileId: PROFILE,
      revenueIdentityId: IDENTITY,
    })
    taskIds = [task.id, followUp.id]
    const moved = await reassignAssignedTask(adminClient, adminCtx(), followUp.id, OTHER_REP, 'Rebalance the lane')
    expect(moved.assignee_rep_id).toBe(OTHER_REP)

    // 16. The affected rep dashboards update.
    const repAfterMove = await listAssignedTaskRows(repClient, repCtx())
    expect(repAfterMove.map((row) => row.id)).not.toContain(followUp.id)
    const otherSees = await listAssignedTaskRows(adminClient, ctx(OTHER_REP, false))
    expect(otherSees.map((row) => row.id)).toContain(followUp.id)

    // 17. Historical assignment records remain intact.
    const { data: coverageRows } = await admin.raw(
      'select rep_id, role from identity_assignments where organization_id = ? and revenue_identity_id = ? and role is not null order by role',
      [ORG, IDENTITY],
    )
    const roles = (coverageRows ?? []).map((row) => `${row.rep_id}:${row.role}`)
    expect(roles).toContain(`${REP}:PRIMARY`)
    expect(roles).toContain(`${OTHER_REP}:OPERATOR`)
    const { data: assignmentRows } = await admin.raw(
      'select rep_id from identity_assignments where organization_id = ? and revenue_identity_id = ?',
      [ORG, IDENTITY],
    )
    expect((assignmentRows ?? []).length).toBeGreaterThan(0)

    // 18. Cross-organization access is denied.
    const foreign = dbClientFor(FOREIGN_AUTH)
    const foreignSummary = await getOrganizationDailySummary(foreign, { orgId: ORG, businessDate: TODAY }).catch((error: unknown) => error as Error)
    if (foreignSummary instanceof Error) {
      expect(foreignSummary.message).toBeTruthy()
    } else {
      // RLS returns an empty org, never another organization's rows.
      expect(foreignSummary.reps.find((row) => row.repId === REP)).toBeUndefined()
    }
    const foreignTask = await foreign
      .from('assigned_tasks')
      .select('id')
      .eq('id', task.id)
      .eq('organization_id', ORG)
      .maybeSingle()
    expect(foreignTask.data ?? null).toBeNull()

    // 19. Concurrent edits are safely rejected.
    const revision = await admin.raw<{ revision: string }>(
      `select greatest(
         (select coalesce(max(updated_at), to_timestamp(0)) from daily_target_plans where organization_id = ? and revenue_identity_id = ?),
         (select coalesce(max(updated_at), to_timestamp(0)) from identity_assignments where organization_id = ? and revenue_identity_id = ?)
       )::text as revision`,
      [ORG, IDENTITY, ORG, IDENTITY],
    )
    await saveWorkSetup(adminClient, {
      orgId: ORG,
      identityId: IDENTITY,
      primaryRepId: REP,
      operators: [{ repId: OTHER_REP }],
      backups: [],
      actorRepId: ADMIN_REP,
      targets: [{ activityType: 'dm', targetCount: 6 }],
    })
    const stale = await saveWorkSetup(adminClient, {
      orgId: ORG,
      identityId: IDENTITY,
      primaryRepId: REP,
      operators: [{ repId: OTHER_REP }],
      backups: [],
      actorRepId: ADMIN_REP,
      targets: [{ activityType: 'dm', targetCount: 7 }],
      expectedRevision: revision.data?.[0]?.revision,
    })
    expect(stale.ok).toBe(false)
    expect(stale.code).toBe('CONFLICT')

    // 20. Totals match direct SQL.
    const summary = await getOrganizationDailySummary(adminClient, { orgId: ORG, businessDate: TODAY })
    const sql = await admin.raw<{ n: number }>(
      'select coalesce(sum(completed_count), 0)::int as n from daily_accountability where organization_id = ? and target_date = ?',
      [ORG, TODAY],
    )
    const laneRows = sql.data?.[0]?.n ?? 0
    const summaryCompleted = summary.reps.reduce((sum, row) => sum + row.completed, 0)
    expect(summaryCompleted).toBe(laneRows)
  }, 180_000)
})
