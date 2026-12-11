import type { DbClient } from '@/lib/db/types'
import type { RevenueIdentityChannel } from '@/lib/domain/types'
import { normalizeChannel } from '@/lib/profiles/channel'
import { getAccountabilityLedger, reconcilePopulations } from '@/lib/execution/accountability'
import {
  capacityActivitiesForRep,
  projectRepCapacity,
} from '@/lib/execution/capacity-projection'
import { loadCanonicalProfileAssignments } from '@/lib/profiles/canonical'
import { defaultTargetsForChannel, type DefaultDailyTarget } from '@/lib/accountability/default-targets'
import { countOverdueAssignedByRep } from '@/lib/tasks/assigned-tasks'
import { loadTeamDay } from '@/lib/rep-day/team'
import { CanonicalActivityResolver, loadActivityCatalog, type ActivityCatalog } from '@/lib/execution/activity-catalog'
import type { TargetOverride } from '@/lib/targets/schedule'

/**
 * Admin → Work Setup read model.
 *
 * One row per real account/channel. Every number comes from the canonical
 * accountability projection (`getAccountabilityLedger`) and every seat from the
 * canonical assignment read model (`loadCanonicalProfileAssignments`), so the
 * screen cannot disagree with Team Today, Rep Today or the command center.
 *
 * This is the ONE place an admin configures who works what and how much is
 * expected. Other surfaces link here with the account preselected.
 */

export interface WorkSetupLane {
  planId: string
  activityType: string
  targetCount: number
  targetable: boolean
  completed: number
  allocated: number
  /** Effective estimated minutes per unit from the canonical catalog. */
  effortMinutes: number
  /** Explicit canonical channel used to resolve effort. */
  channelId: string | null
  allocations: Array<{ repId: string; repName: string; targetCount: number }>
}

export interface WorkSetupRow {
  identityId: string
  identityName: string
  channel: RevenueIdentityChannel
  /** Explicit canonical channel; null means the legacy enum decided. */
  channelId: string | null
  profileId: string | null
  profileName: string | null
  status: string
  primaryRepId: string | null
  primaryRepName: string | null
  operators: Array<{ repId: string; repName: string }>
  backups: Array<{ repId: string; repName: string }>
  /** Targetable requirement for this account. */
  requirement: number
  /** Requirement plus tracked-only lanes. */
  tracked: number
  allocated: number
  unallocated: number
  completed: number
  remaining: number
  /** Σ(targetable requirement × effective estimated minutes). */
  estimatedEffortMinutes: number
  lanes: WorkSetupLane[]
  /**
   * Every stored dated override (pause / one-day exception) for this identity,
   * including future dates, so the editor round-trips exactly what it saved.
   */
  overrides: TargetOverride[]
  issues: string[]
  /** Compare-and-set token: POST this back as `expectedRevision`. */
  revision?: string
}

export interface WorkSetupTotals {
  plannedRequirement: number
  allocatedTarget: number
  unallocatedTarget: number
  completedActions: number
  remainingAllocated: number
  remainingOrganization: number
  estimatedEffortMinutes: number
  overdueTasks: number
  activePeople: number
  activeAccounts: number
}

export interface WorkSetupPayload {
  businessDate: string
  timezone: string
  reps: Array<{ id: string; name: string }>
  rows: WorkSetupRow[]
  totals: WorkSetupTotals
  presets: Record<RevenueIdentityChannel, DefaultDailyTarget[]>
  /** Canonical catalog so custom channels render without code changes. */
  catalog: ActivityCatalog
  /** Per-rep personal workload from the same canonical projection. */
  people: WorkSetupPerson[]
}

export interface WorkSetupPerson {
  repId: string
  repName: string
  identities: number
  assignedUnits: number
  completedUnits: number
  remainingUnits: number
  /** Null when there is no personal target — never an invented 100%. */
  completionPct: number | null
  estimatedEffortMinutes: number
  /** Configured available minutes; null means "Capacity not configured". */
  availableMinutes: number | null
  /** Null until availability is configured — never an invented percentage. */
  utilizationPct: number | null
  capacityStatus: 'available' | 'near_capacity' | 'overloaded' | 'not_configured'
  overdueTasks: number
  sharedTarget: number
}

interface IdentityFact {
  id: string
  identityName: string
  channel: RevenueIdentityChannel
  channelId: string | null
  profileId: string | null
  status: string
}

/**
 * Pure row assembly. Exposed separately so the reconciliation tests can pin
 * the population arithmetic without a database.
 */
export function assembleWorkSetup(input: {
  businessDate: string
  timezone: string
  reps: Array<{ id: string; name: string }>
  identities: IdentityFact[]
  lanes: Array<{
    identityId: string
    planId: string
    activityType: string
    targetCount: number
    targetable: boolean
    completed: number
    allocations: Array<{ repId: string; repName: string; targetCount: number }>
    /** Active seats on the lane; needed so a solo-lane owner is counted. */
    seats?: string[]
    /** Explicit canonical channel for effort resolution. */
    channelId?: string | null
  }>
  /** Stored dated overrides per identity, returned for editor round-tripping. */
  overridesByIdentity?: Map<string, TargetOverride[]>
  profiles: Array<{
    profileId: string
    profileName: string
    identityIds: string[]
    primaryRepId: string | null
    primaryRepName: string | null
    operators: Array<{ repId: string; repName: string }>
    backups: Array<{ repId: string; repName: string }>
  }>
  populations: ReturnType<typeof reconcilePopulations>
  overdueTasks: number
  overdueByRep?: Map<string, number>
  revisions: Map<string, string>
  /** Optional for small reconciliation fixtures; production always passes it. */
  repSummaries?: Array<{ repId: string; repName: string; assigned: number; completed: number; remaining: number; sharedTarget: number }>
  /** Configured available minutes per rep; absent means not configured. */
  capacityByRep?: Record<string, number | null>
  /** Optional so pure reconciliation fixtures stay small; production always passes it. */
  catalog?: ActivityCatalog
}): WorkSetupPayload {
  const catalog = input.catalog ?? { channels: [], definitions: [], aliases: [] }
  const resolver = new CanonicalActivityResolver(catalog)
  const effortFor = (lane: { activityType: string; channelId?: string | null }): number =>
    resolver.resolveActivityEffort(lane.activityType, lane.channelId ?? undefined)

  const lanesByIdentity = new Map<string, WorkSetupLane[]>()
  for (const lane of input.lanes) {
    const list = lanesByIdentity.get(lane.identityId) ?? []
    list.push({
      planId: lane.planId,
      activityType: lane.activityType,
      targetCount: lane.targetCount,
      targetable: lane.targetable,
      completed: lane.completed,
      allocated: lane.allocations.reduce((sum, row) => sum + row.targetCount, 0),
      effortMinutes: effortFor(lane),
      channelId: lane.channelId ?? null,
      allocations: lane.allocations,
    })
    lanesByIdentity.set(lane.identityId, list)
  }

  // Per-rep personal workload. Uses the canonical assigned/completed figures;
  // completion % is null when there is no personal target, never invented.
  const people: WorkSetupPerson[] = (input.repSummaries ?? []).map((rep) => {
    // Canonical capacity projection: personal expectation (solo lane or
    // allocation) × catalog effort, against configured available minutes.
    const projection = projectRepCapacity({
      repId: rep.repId,
      availableMinutes: input.capacityByRep?.[rep.repId] ?? null,
      activities: capacityActivitiesForRep(input.lanes, rep.repId, effortFor),
    })
    const assignedUnits = rep.assigned
    const estimatedEffortMinutes = projection.plannedMinutes
    const availableMinutes = projection.availableMinutes
    const utilizationPct = projection.utilizationPct
    const capacityStatus = projection.status
    return {
      repId: rep.repId,
      repName: rep.repName,
      identities: new Set(
        input.lanes.filter((lane) => (lane.seats ?? []).includes(rep.repId)).map((lane) => lane.identityId),
      ).size,
      assignedUnits,
      completedUnits: rep.completed,
      remainingUnits: Math.max(0, rep.remaining),
      completionPct: rep.assigned > 0 ? Math.min(100, Math.round((rep.completed / rep.assigned) * 100)) : null,
      estimatedEffortMinutes,
      availableMinutes,
      utilizationPct,
      capacityStatus,
      overdueTasks: input.overdueByRep?.get(rep.repId) ?? 0,
      sharedTarget: rep.sharedTarget,
    }
  })

  const profileByIdentity = new Map<string, (typeof input.profiles)[number]>()
  for (const profile of input.profiles) {
    for (const identityId of profile.identityIds) profileByIdentity.set(identityId, profile)
  }

  const rows: WorkSetupRow[] = input.identities.map((identity) => {
    const profile = profileByIdentity.get(identity.id) ?? null
    const lanes = lanesByIdentity.get(identity.id) ?? []
    const requirement = lanes.filter((lane) => lane.targetable).reduce((sum, lane) => sum + lane.targetCount, 0)
    const tracked = lanes.reduce((sum, lane) => sum + lane.targetCount, 0)
    // `allocated` counts only seated operators, matching the canonical
    // `requirementAssigned` population. An allocation whose rep holds no seat is
    // drift, not a personal expectation, and is surfaced as an issue instead.
    const seated = new Set(
      [profile?.primaryRepId, ...(profile?.operators ?? []).map((seat) => seat.repId)].filter((repId): repId is string => Boolean(repId)),
    )
    const allocated = lanes.reduce(
      (sum, lane) => sum + lane.allocations.filter((row) => seated.has(row.repId)).reduce((inner, row) => inner + row.targetCount, 0),
      0,
    )
    const unseatedAllocation = lanes.reduce(
      (sum, lane) => sum + lane.allocations.filter((row) => !seated.has(row.repId)).reduce((inner, row) => inner + row.targetCount, 0),
      0,
    )
    const completed = lanes.reduce((sum, lane) => sum + lane.completed, 0)

    const issues: string[] = []
    if (identity.status === 'archived') issues.push('archived')
    if (!profile?.primaryRepId) issues.push('unassigned')
    if (requirement === 0) issues.push('missing-target')
    if (allocated > requirement) issues.push('over-allocated')
    if (unseatedAllocation > 0) issues.push('allocation-without-seat')

    return {
      identityId: identity.id,
      identityName: identity.identityName,
      channel: identity.channel,
      channelId: identity.channelId,
      profileId: identity.profileId ?? profile?.profileId ?? null,
      profileName: profile?.profileName ?? identity.profileId ?? null,
      status: identity.status,
      primaryRepId: profile?.primaryRepId ?? null,
      primaryRepName: profile?.primaryRepName ?? null,
      operators: profile?.operators ?? [],
      backups: profile?.backups ?? [],
      requirement,
      tracked,
      allocated,
      unallocated: Math.max(0, requirement - allocated),
      completed,
      remaining: Math.max(0, requirement - completed),
      estimatedEffortMinutes: lanes
        .filter((lane) => lane.targetable)
        .reduce((sum, lane) => sum + lane.targetCount * effortFor(lane), 0),
      lanes,
      overrides: input.overridesByIdentity?.get(identity.id) ?? [],
      issues,
      revision: input.revisions.get(identity.id),
    }
  })

  rows.sort(
    (a, b) =>
      (a.profileName ?? '').localeCompare(b.profileName ?? '') ||
      a.identityName.localeCompare(b.identityName) ||
      a.channel.localeCompare(b.channel),
  )

  const assignedRepIds = new Set<string>()
  for (const row of rows) {
    if (row.primaryRepId) assignedRepIds.add(row.primaryRepId)
    for (const operator of row.operators) assignedRepIds.add(operator.repId)
  }

  const totals: WorkSetupTotals = {
    plannedRequirement: input.populations.requirement,
    allocatedTarget: input.populations.requirementAssigned,
    unallocatedTarget: input.populations.requirementUnallocated,
    completedActions: input.populations.completed,
    remainingAllocated: Math.max(0, input.populations.requirementAssigned - input.populations.completed),
    remainingOrganization: Math.max(0, input.populations.tracked - input.populations.completed),
    estimatedEffortMinutes: rows.reduce((sum, row) => sum + row.estimatedEffortMinutes, 0),
    overdueTasks: input.overdueTasks,
    activePeople: assignedRepIds.size,
    activeAccounts: rows.filter((row) => row.status === 'active').length,
  }

  return {
    businessDate: input.businessDate,
    timezone: input.timezone,
    reps: input.reps,
    rows,
    totals,
    presets: {
      linkedin: defaultTargetsForChannel('linkedin'),
      upwork: defaultTargetsForChannel('upwork'),
      email: defaultTargetsForChannel('email'),
      direct_apply: defaultTargetsForChannel('direct_apply'),
      easy_apply: defaultTargetsForChannel('easy_apply'),
      other: defaultTargetsForChannel('other'),
    },
    catalog,
    people,
  }
}

/** Server loader. One bounded read set, all canonical. */
export async function loadWorkSetup(
  client: DbClient,
  input: { orgId: string; businessDate?: string; timezone?: string },
): Promise<WorkSetupPayload> {
  const team = await loadTeamDay()
  const businessDate = input.businessDate ?? team.businessDate
  const catalog = await loadActivityCatalog(client).catch(() => ({ channels: [], definitions: [], aliases: [] }) as ActivityCatalog)
  const [ledger, canonical, repRows, identityRows, overdueByRep, revisionRows, capacityRows, overrideRows] = await Promise.all([
    getAccountabilityLedger(client, { orgId: input.orgId, businessDate }),
    loadCanonicalProfileAssignments(input.orgId, { client }),
    client.from('reps').select('id, name').eq('organization_id', input.orgId).order('name').limit(2000),
    client
      .from('revenue_identities')
      .select('id, identity_name, channel, channel_id, profile_id, status')
      .eq('organization_id', input.orgId)
      .limit(5000),
    countOverdueAssignedByRep(client, input.orgId, null).catch(() => new Map<string, number>()),
    client.raw
      ? client.raw(
          `SELECT ri.id AS identity_id, GREATEST(
             COALESCE((SELECT MAX(pc.updated_at) FROM profile_coverage pc WHERE pc.organization_id = ri.organization_id AND pc.profile_id = ri.profile_id), to_timestamp(0)),
             COALESCE((SELECT MAX(p.updated_at) FROM daily_target_plans p WHERE p.organization_id = ri.organization_id AND p.revenue_identity_id = ri.id), to_timestamp(0)),
             COALESCE((SELECT MAX(a.updated_at) FROM daily_plan_allocations a JOIN daily_target_plans p ON p.id = a.plan_id WHERE p.organization_id = ri.organization_id AND p.revenue_identity_id = ri.id), to_timestamp(0)),
             CASE WHEN to_regclass('public.schedule_overrides') IS NULL THEN to_timestamp(0)
                  ELSE COALESCE((SELECT MAX(so.updated_at) FROM schedule_overrides so WHERE so.organization_id = ri.organization_id AND so.revenue_identity_id = ri.id), to_timestamp(0)) END,
             -- Assignments are deleted and re-inserted, never updated, so created_at is the revision clock.
             COALESCE((SELECT MAX(ia.created_at) FROM identity_assignments ia WHERE ia.organization_id = ri.organization_id AND ia.revenue_identity_id = ri.id), to_timestamp(0))
           )::text AS revision
           FROM revenue_identities ri WHERE ri.organization_id = $1`,
          [input.orgId],
        )
      : Promise.resolve({ data: [], error: null }),
    Promise.resolve(
      client.from('rep_capacity_settings').select('rep_id, available_minutes').eq('organization_id', input.orgId).limit(500),
    ).catch(() => ({ data: [], error: null })),
    // Stored overrides, all dates: the editor must see future pauses too.
    Promise.resolve(
      client
        .from('schedule_overrides')
        .select('revenue_identity_id, activity_type, effective_from, effective_until, target_count, reason')
        .eq('organization_id', input.orgId)
        .limit(5000),
    ).catch(() => ({ data: [], error: null })),
  ])
  if (repRows.error) throw repRows.error
  if (identityRows.error) throw identityRows.error
  if (revisionRows.error) throw revisionRows.error
  const revisions = new Map<string, string>(
    (((revisionRows.data ?? []) as Array<{ identity_id: string; revision: string }>) ?? []).map((row) => [
      row.identity_id,
      row.revision,
    ]),
  )

  // One intent per stored row; the writer stores one row per business date, so
  // this is an exact round-trip of what the editor posted.
  const overridesByIdentity = new Map<string, TargetOverride[]>()
  for (const row of ((overrideRows?.data ?? []) as Array<{
    revenue_identity_id: string
    activity_type: string
    effective_from: string
    target_count: number | null
    reason: string | null
  }>)) {
    const list = overridesByIdentity.get(row.revenue_identity_id) ?? []
    list.push({
      activityType: row.activity_type,
      date: row.effective_from,
      targetCount: row.target_count,
      reason: row.reason ?? undefined,
    })
    overridesByIdentity.set(row.revenue_identity_id, list)
  }

  const identities: IdentityFact[] = ((identityRows.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: row.id as string,
    identityName: (row.identity_name as string) || 'Unnamed account',
    channel: normalizeChannel(row.channel as string),
    channelId: (row.channel_id as string | null) ?? null,
    profileId: (row.profile_id as string | null) ?? null,
    status: (row.status as string) || 'active',
  }))

  const overdueTasks = [...overdueByRep.values()].reduce((sum, value) => sum + value, 0)

  return assembleWorkSetup({
    businessDate,
    timezone: input.timezone ?? team.timezone,
    reps: ((repRows.data ?? []) as Array<{ id: string; name: string }>).map((row) => ({
      id: row.id,
      name: row.name,
    })),
    identities,
    lanes: ledger.rows.map((lane) => ({
      identityId: lane.identityId,
      planId: lane.planId,
      activityType: lane.activityType,
      targetCount: lane.targetCount,
      targetable: lane.targetable,
      completed: lane.completed,
      allocations: lane.allocations,
      seats: lane.seats,
      channelId: lane.channelId,
    })),
    profiles: canonical.profiles.map((profile) => ({
      profileId: profile.profileId,
      profileName: profile.profileName,
      identityIds: profile.identityIds,
      primaryRepId: profile.primaryRepId,
      primaryRepName: profile.primaryRepName,
      operators: profile.operators,
      backups: profile.backups,
    })),
    populations: ledger.populations,
    overdueTasks,
    overdueByRep,
    revisions,
    repSummaries: ((repRows.data ?? []) as Array<{ id: string; name: string }>).map((row) => {
      // Every assignable rep appears, including those with no lanes, so an
      // unassigned rep shows "not configured" instead of disappearing.
      const summary = ledger.reps.find((entry) => entry.repId === row.id)
      return {
        repId: row.id,
        repName: row.name,
        assigned: summary?.assigned ?? 0,
        completed: summary?.completed ?? 0,
        remaining: summary?.remaining ?? 0,
        sharedTarget: summary?.sharedTarget ?? 0,
      }
    }),
    capacityByRep: Object.fromEntries(
      ((capacityRows?.data ?? []) as Array<{ rep_id: string; available_minutes: number | null }>).map((row) => [row.rep_id, row.available_minutes]),
    ),
    catalog,
    overridesByIdentity,
  })
}
