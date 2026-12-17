import { createServerSupabase } from '@/lib/supabase/server'
import type { DbClient } from '@/lib/db/types'
import type { RevenueIdentityChannel } from '@/lib/domain/types'
import { isMissingRelation } from '@/lib/operations/db-errors'
import { currentInstant, isOrgWorkingDay, orgDate } from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { normalizeChannel } from '@/lib/profiles/assigned-profiles'
import { collapseProfileChain, resolveIdentityChain, type IdentityChain } from '@/lib/profiles/chain'
import { isActiveRep, isCoverageActiveOn } from '@/lib/coverage/access'
import { listAcknowledgementsForRep, type ResponsibilityAcknowledgementView } from '@/lib/responsibility/load'
import { emitDueAcknowledgementNotifications, listAdminRepIds } from '@/lib/responsibility/notify'
import { personNameFromProfile } from '@/lib/profiles/person-name'
import type { ScheduleInput } from '@/lib/schedules/model'
import { deriveConversationRow, loadConversationIntents } from '@/lib/operations/conversations'
import {
  buildCoverageStatusSummary,
  DEFAULT_MAX_PROFILES_PER_REP,
  evaluateDailyCoverage,
  fallbackAvailability,
  labelForAvailability,
  resolveAvailability,
  type ActiveCoverageInput,
  type AvailabilityState,
  type CoverageAssignmentInput,
  type CoverageConfigInput,
  type CoverageEngineInput,
  type CoveragePlan,
  type CoverageProfileResult,
  type ProfileWorkInput,
  type RepAvailabilityInput,
  type RepWorkloadInput,
} from './engine'

/**
 * The canonical coverage loader.
 *
 * Bounded reads only: availability, profile assignments, backup
 * configuration, today's aggregates, open assigned work and canonical Inbox
 * counts. No message or task history, and no query per profile.
 */

export interface CoverageRepRow {
  repId: string
  name: string
}

export interface CoverageFacts {
  businessDate: string
  isWorkingDay: boolean
  /** The instant schedules were resolved at, ISO. */
  now: string
  timezone: string
  coveragePolicy: 'AUTO_COVER' | 'APPROVAL_REQUIRED' | 'MANUAL_ONLY'
  maxProfilesPerRep: number
  reps: CoverageRepRow[]
  availability: RepAvailabilityInput[]
  profiles: Array<{ profileId: string; personId: string | null; name: string; channels: RevenueIdentityChannel[]; channelIds?: string[]; identityIds: string[] }>
  assignments: CoverageAssignmentInput[]
  coverage: CoverageConfigInput[]
  activeCoverage: ActiveCoverageInput[]
  readiness: Array<{ profileId: string; repId: string }>
  workloads: RepWorkloadInput[]
  profileWork: Record<string, ProfileWorkInput>
  schedules: ScheduleInput[]
}

const OPEN_LEAD_STATUSES = ['new', 'contacted', 'followed_up', 'replied', 'meeting', 'proposal']

function isMissing(error: { code?: string; message?: string } | null): boolean {
  return isMissingRelation(error)
}

interface PolicyRow {
  timezone: string
  coverage_policy?: string | null
  coverage_limits?: { maxProfilesPerRep?: number } | null
}

export async function loadCoverageFacts(
  orgId: string,
  options: { date?: string; client?: DbClient } = {},
): Promise<CoverageFacts> {
  const supabase = options.client ?? (await createServerSupabase())
  // Forward the caller's client so a service/test caller never falls back to a
  // request-scoped client (which throws outside a request once the TTL expires).
  const policy = await loadOperatingPolicy(orgId, options.client)
  const now = currentInstant()
  const today = orgDate(now, policy.timezone, policy.dailyResetTime)
  const businessDate = options.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date) ? options.date : today
  const isWorkingDay = isOrgWorkingDay(policy, businessDate)

  const [repsRes, profilesRes, identitiesRes, assignmentsRes, seatsRes, coverageRes, availabilityRes, dayRes, activeCoverageRes, readinessRes, leadsRes, tasksRes, policyRes, schedulesRes] =
    await Promise.all([
      supabase.from('reps').select('id, name, active').eq('organization_id', orgId).limit(2000),
      supabase.from('profiles').select('id, display_name, full_name, label, person_id').eq('organization_id', orgId).limit(2000),
      supabase.from('revenue_identities').select('id, profile_id, channel, channel_id, status').eq('organization_id', orgId).eq('status', 'active').limit(4000),
      supabase.from('identity_assignments').select('rep_id, revenue_identity_id').eq('organization_id', orgId).limit(4000),
      supabase.from('identity_assignments').select('rep_id, revenue_identity_id, role, priority').eq('organization_id', orgId).limit(4000),
      supabase.from('profile_coverage').select('profile_id, rep_id, role, priority, active').eq('organization_id', orgId).eq('active', true).limit(4000),
      supabase.from('rep_availability').select('rep_id, state').eq('organization_id', orgId).eq('business_date', businessDate).limit(2000),
      supabase.from('rep_day').select('rep_id, check_in_at, closed_at').eq('organization_id', orgId).eq('business_date', businessDate).limit(2000),
      supabase.from('coverage_assignments').select('id, profile_id, primary_rep_id, covering_rep_id, effective_from, effective_until, coverage_mode').eq('organization_id', orgId).eq('status', 'ACTIVE').limit(2000),
      supabase.from('profile_readiness').select('profile_id, rep_id').eq('organization_id', orgId).limit(4000),
      supabase.from('leads').select('id, owner_rep_id, revenue_identity_id, status').eq('organization_id', orgId).eq('archived', false).in('status', [...OPEN_LEAD_STATUSES]).limit(5000),
      supabase.from('assigned_tasks').select('assignee_rep_id, profile_id, status, due_at').eq('organization_id', orgId).in('status', ['OPEN', 'IN_PROGRESS', 'WAITING']).limit(5000),
      supabase.from('organization_operating_policy').select('timezone, coverage_policy, coverage_limits').eq('organization_id', orgId).maybeSingle(),
      supabase.from('responsibility_schedules').select('id, profile_id, rep_id, start_time, end_time, days_of_week, timezone, effective_from, effective_until, active').eq('organization_id', orgId).eq('active', true).limit(4000),
    ])

  if (repsRes.error && !isMissing(repsRes.error)) throw repsRes.error
  if (profilesRes.error && !isMissing(profilesRes.error)) throw profilesRes.error
  if (identitiesRes.error && !isMissing(identitiesRes.error)) throw identitiesRes.error
  if (assignmentsRes.error && !isMissing(assignmentsRes.error)) throw assignmentsRes.error

  const repRows = (repsRes.data ?? []) as Array<{ id: string; name: string; active?: boolean | null }>
  const reps = repRows.map((row) => ({
    repId: row.id,
    name: row.name ?? 'Unknown',
  }))
  // A deactivated rep is never working and never available for coverage. The
  // roster is kept whole for name/attribution lookups, but the availability
  // authority below pins an inactive rep to UNAVAILABLE and the seat/coverage
  // inputs drop them, so they cannot be recommended or shown as executing.
  const activeRepIds = new Set(repRows.filter(isActiveRep).map((row) => row.id))
  const profiles = (profilesRes.data ?? []) as Array<{
    id: string
    display_name: string | null
    full_name: string | null
    label: string | null
    person_id: string | null
  }>
  const profileNameById = new Map(
    profiles.map((profile) => [profile.id, personNameFromProfile(profile)]),
  )

  const identities = (identitiesRes.data ?? []) as Array<{
    id: string
    profile_id: string | null
    channel: string
    channel_id?: string | null
  }>
  const identityById = new Map(identities.map((identity) => [identity.id, identity]))
  const activeIdentityIds = new Set(identities.map((identity) => identity.id))

  const profileIds = new Set(
    identities.map((identity) => identity.profile_id).filter((id): id is string => Boolean(id)),
  )

  // Availability: explicit row wins; otherwise the canonical rep_day state.
  const explicit = new Map<string, AvailabilityState>()
  for (const row of (availabilityRes.data ?? []) as Array<{ rep_id: string; state: AvailabilityState }>) {
    explicit.set(row.rep_id, row.state)
  }
  const dayByRep = new Map(
    ((dayRes.data ?? []) as Array<{ rep_id: string; check_in_at: string | null; closed_at: string | null }>).map((row) => [row.rep_id, row]),
  )
  // Availability authority: the one rule Admin coverage and Rep Home share.
  const availability: RepAvailabilityInput[] = reps.map((rep) => {
    if (!activeRepIds.has(rep.repId)) return { repId: rep.repId, state: 'UNAVAILABLE' }
    const row = dayByRep.get(rep.repId)
    return {
      repId: rep.repId,
      state: resolveAvailability({
        explicit: explicit.get(rep.repId) ?? null,
        checkInAt: row?.check_in_at ?? null,
        closedAt: row?.closed_at ?? null,
        isWorkingDay,
      }),
    }
  })
  // Eligibility: an assignment grants the channels of its active identity.
  const channelsByProfileRep = new Map<string, Set<RevenueIdentityChannel>>()
  for (const row of (assignmentsRes.data ?? []) as Array<{ rep_id: string; revenue_identity_id: string }>) {
    const identity = identityById.get(row.revenue_identity_id)
    if (!identity || !identity.profile_id || !activeIdentityIds.has(identity.id)) continue
    const key = `${identity.profile_id}:${row.rep_id}`
    const set = channelsByProfileRep.get(key) ?? new Set<RevenueIdentityChannel>()
    set.add(normalizeChannel(identity.channel))
    channelsByProfileRep.set(key, set)
  }

  const assignmentsByProfile = new Map<string, CoverageAssignmentInput[]>()
  for (const [key, channels] of channelsByProfileRep) {
    const [profileId, repId] = key.split(':')
    const list = assignmentsByProfile.get(profileId) ?? []
    list.push({ profileId, repId, channels: [...channels] })
    assignmentsByProfile.set(profileId, list)
  }

  // Per-channel seats collapsed to the profile-level chain the coverage engine
  // consumes. A channel with an explicit seat wins; otherwise the legacy
  // profile-level chain applies.
  const seatsByIdentity = new Map<string, Array<{ rep_id: string; role: string; priority: number }>>()
  for (const row of (seatsRes.data ?? []) as Array<{ revenue_identity_id: string; rep_id: string; role: string | null; priority: number }>) {
    if (row.role !== 'PRIMARY' && row.role !== 'OPERATOR' && row.role !== 'BACKUP') continue
    const list = seatsByIdentity.get(row.revenue_identity_id) ?? []
    list.push({ rep_id: row.rep_id, role: row.role, priority: row.priority })
    seatsByIdentity.set(row.revenue_identity_id, list)
  }
  const legacyByProfile = new Map<string, Array<{ profile_id: string; rep_id: string; role: string; priority: number }>>()
  for (const row of (coverageRes.data ?? []) as Array<{ profile_id: string; rep_id: string; role: string; priority: number }>) {
    const list = legacyByProfile.get(row.profile_id) ?? []
    list.push(row)
    legacyByProfile.set(row.profile_id, list)
  }
  const identitiesByProfileForChain = new Map<string, IdentityChain[]>()
  for (const identity of identities) {
    const profileId = identity.profile_id
    if (!profileId) continue
    const chain = resolveIdentityChain({
      identity: { id: identity.id, profile_id: profileId, channel: identity.channel },
      seats: (seatsByIdentity.get(identity.id) ?? []).map((row) => ({
        revenue_identity_id: identity.id,
        rep_id: row.rep_id,
        role: row.role,
        priority: row.priority,
      })),
      legacy: legacyByProfile.get(profileId) ?? [],
    })
    const list = identitiesByProfileForChain.get(profileId) ?? []
    list.push(chain)
    identitiesByProfileForChain.set(profileId, list)
  }
  const coverage: CoverageConfigInput[] = []
  for (const [profileId, chains] of identitiesByProfileForChain) {
    const collapsed = collapseProfileChain(profileId, chains)
    if (collapsed.primaryRepId && activeRepIds.has(collapsed.primaryRepId)) {
      coverage.push({ profileId, repId: collapsed.primaryRepId, role: 'PRIMARY', priority: 1 })
    }
    for (const seat of collapsed.operators) {
      if (activeRepIds.has(seat.repId)) {
        coverage.push({ profileId, repId: seat.repId, role: 'OPERATOR', priority: seat.priority })
      }
    }
    for (const seat of collapsed.backups) {
      if (activeRepIds.has(seat.repId)) {
        coverage.push({ profileId, repId: seat.repId, role: 'BACKUP', priority: seat.priority })
      }
    }
  }

  const activeCoverage: ActiveCoverageInput[] = ((activeCoverageRes.data ?? []) as Array<{
    id: string
    profile_id: string
    primary_rep_id: string
    covering_rep_id: string
    effective_from: string
    effective_until: string | null
    coverage_mode: string | null
  }>).filter((row) => activeRepIds.has(row.covering_rep_id)).map((row) => ({
    id: row.id,
    profileId: row.profile_id,
    primaryRepId: row.primary_rep_id,
    coveringRepId: row.covering_rep_id,
    effectiveFrom: row.effective_from,
    effectiveUntil: row.effective_until,
    mode: row.coverage_mode === 'SHARED' || row.coverage_mode === 'REPLACE' ? row.coverage_mode : null,
    expired: !isCoverageActiveOn(
      { effectiveFrom: row.effective_from, effectiveUntil: row.effective_until },
      businessDate,
    ),
  }))

  const readiness = ((readinessRes.data ?? []) as Array<{ profile_id: string; rep_id: string }>)
    .filter((row) => activeRepIds.has(row.rep_id))
    .map((row) => ({
      profileId: row.profile_id,
      repId: row.rep_id,
    }))

  // Per-profile open work: canonical Inbox waiting state + profile-bound tasks.
  const profileByIdentity = new Map<string, string>()
  for (const identity of identities) {
    if (!identity.profile_id) continue
    profileByIdentity.set(identity.id, identity.profile_id)
  }
  const profileWork: Record<string, ProfileWorkInput> = {}
  for (const profileId of profileIds) profileWork[profileId] = { replies: 0, followUps: 0, tasks: 0 }

  const tasksByProfile = new Map<string, number>()
  const tasksByRep = new Map<string, { open: number; overdue: number }>()
  const personalTasksByRep = new Map<string, number>()
  for (const row of (tasksRes.data ?? []) as Array<{
    assignee_rep_id: string
    profile_id: string | null
    due_at: string | null
  }>) {
    if (row.profile_id) {
      tasksByProfile.set(row.profile_id, (tasksByProfile.get(row.profile_id) ?? 0) + 1)
    } else {
      personalTasksByRep.set(row.assignee_rep_id, (personalTasksByRep.get(row.assignee_rep_id) ?? 0) + 1)
    }
    const entry = tasksByRep.get(row.assignee_rep_id) ?? { open: 0, overdue: 0 }
    entry.open += 1
    if (row.due_at && row.due_at < now.toISOString()) entry.overdue += 1
    tasksByRep.set(row.assignee_rep_id, entry)
  }

  // Canonical per-lead Inbox state for the coverage work package. Lead status
  // alone is not the Inbox truth; the conversation timestamps decide.
  const leadRows = (leadsRes.data ?? []) as Array<{
    id: string
    owner_rep_id: string | null
    revenue_identity_id: string | null
    status: string
  }>
  const leadStateResult = leadRows.length > 0
    ? await supabase
        .from('conversation_states')
        .select('lead_id, stage, last_sent_at, last_reply_at, next_followup_at, followup_count, won_at, lost_at')
        .eq('organization_id', orgId)
        .in('lead_id', leadRows.map((row) => row.id))
        .limit(5000)
    : { data: [], error: null }
  const stateByLead = new Map(
    ((leadStateResult.data ?? []) as Array<{
      lead_id: string
      stage: string | null
      last_sent_at: string | null
      last_reply_at: string | null
      next_followup_at: string | null
      followup_count: number | null
      won_at: string | null
      lost_at: string | null
    }>).map((row) => [row.lead_id, row]),
  )

  const intents = await loadConversationIntents(supabase, orgId, leadRows.map((row) => row.id))
  const openByRep = new Map<string, number>()
  const repliesByRep = new Map<string, number>()
  const followUpsByRep = new Map<string, number>()
  for (const row of leadRows) {
    if (row.owner_rep_id) {
      openByRep.set(row.owner_rep_id, (openByRep.get(row.owner_rep_id) ?? 0) + 1)
    }
    const profileId = row.revenue_identity_id ? profileByIdentity.get(row.revenue_identity_id) : undefined
    const state = stateByLead.get(row.id)
    const derived = deriveConversationRow(
      {
        id: row.id,
        contactName: null,
        company: null,
        companyKey: null,
        ownerRepId: row.owner_rep_id,
        profileName: null,
        status: row.status,
      },
      state
        ? {
            stage: state.stage,
            lastSentAt: state.last_sent_at,
            lastReplyAt: state.last_reply_at,
            nextFollowupAt: state.next_followup_at,
            followupCount: state.followup_count,
            wonAt: state.won_at,
            lostAt: state.lost_at,
          }
        : null,
      null,
      now.getTime(),
      intents.get(row.id),
    )
    if (derived?.state === 'waiting_on_rep') {
      if (row.owner_rep_id) repliesByRep.set(row.owner_rep_id, (repliesByRep.get(row.owner_rep_id) ?? 0) + 1)
      if (profileId && profileWork[profileId]) profileWork[profileId].replies += 1
    }
    if (derived?.state === 'follow_up_due') {
      if (row.owner_rep_id) followUpsByRep.set(row.owner_rep_id, (followUpsByRep.get(row.owner_rep_id) ?? 0) + 1)
      if (profileId && profileWork[profileId]) profileWork[profileId].followUps += 1
    }
  }
  for (const [profileId, count] of tasksByProfile) {
    if (profileWork[profileId]) profileWork[profileId].tasks = count
  }

  // Workload: own assigned profiles + active coverage, then canonical counts.
  const assignedProfilesByRep = new Map<string, Set<string>>()
  for (const [key] of channelsByProfileRep) {
    const [profileId, repId] = key.split(':')
    const set = assignedProfilesByRep.get(repId) ?? new Set<string>()
    set.add(profileId)
    assignedProfilesByRep.set(repId, set)
  }
  const coverageByRep = new Map<string, number>()
  for (const row of activeCoverage) {
    coverageByRep.set(row.coveringRepId, (coverageByRep.get(row.coveringRepId) ?? 0) + 1)
  }

  const workloads: RepWorkloadInput[] = reps.map((rep) => {
    const tasks = tasksByRep.get(rep.repId)
    const owned = coverage.filter((row) => row.repId === rep.repId && row.role === 'PRIMARY').length
    return {
      repId: rep.repId,
      name: rep.name,
      assignedProfileCount: assignedProfilesByRep.get(rep.repId)?.size ?? 0,
      primaryProfileCount: owned,
      openCount: openByRep.get(rep.repId) ?? 0,
      replies: repliesByRep.get(rep.repId) ?? 0,
      followUps: followUpsByRep.get(rep.repId) ?? 0,
      overdue: tasks?.overdue ?? 0,
      activeCoverageCount: coverageByRep.get(rep.repId) ?? 0,
      personalTaskCount: personalTasksByRep.get(rep.repId) ?? 0,
    }
  })

  const policyRow = (policyRes.data ?? null) as PolicyRow | null
  const coveragePolicy = (policyRow?.coverage_policy ?? 'APPROVAL_REQUIRED') as CoverageFacts['coveragePolicy']
  const maxProfilesPerRep =
    policyRow?.coverage_limits?.maxProfilesPerRep ?? DEFAULT_MAX_PROFILES_PER_REP

  // Operator shifts. A missing table (pre-migration) is treated as "no shifts"
  // rather than an error, so the coverage page still renders.
  const schedules: ScheduleInput[] = isMissing(schedulesRes.error)
    ? []
    : ((schedulesRes.data ?? []) as Array<{
        id: string
        profile_id: string
        rep_id: string
        start_time: string
        end_time: string
        days_of_week: number[]
        timezone: string
        effective_from: string
        effective_until: string | null
        active: boolean
      }>).filter((row) => activeRepIds.has(row.rep_id)).map((row) => ({
        id: row.id,
        profileId: row.profile_id,
        repId: row.rep_id,
        startTime: row.start_time,
        endTime: row.end_time,
        daysOfWeek: Array.isArray(row.days_of_week) ? row.days_of_week : [0, 1, 2, 3, 4, 5, 6],
        timezone: row.timezone || policy.timezone,
        effectiveFrom: row.effective_from,
        effectiveUntil: row.effective_until,
        active: row.active,
      }))

  return {
    businessDate,
    isWorkingDay,
    now: now.toISOString(),
    timezone: policy.timezone,
    coveragePolicy,
    maxProfilesPerRep,
    reps,
    availability,
    profiles: [...profileIds].map((profileId) => ({
      profileId,
      personId: profiles.find((profile) => profile.id === profileId)?.person_id ?? null,
      name: profileNameById.get(profileId) ?? 'Unnamed',
      channels: [...new Set(
        identities
          .filter((identity) => identity.profile_id === profileId)
          .map((identity) => normalizeChannel(identity.channel)),
      )].sort(),
      channelIds: [...new Set(
        identities
          .filter((identity) => identity.profile_id === profileId)
          .map((identity) => identity.channel_id)
          .filter((channelId): channelId is string => Boolean(channelId)),
      )],
      identityIds: identities
        .filter((identity) => identity.profile_id === profileId)
        .map((identity) => identity.id),
    })),
    assignments: [...assignmentsByProfile.values()].flat(),
    coverage,
    activeCoverage,
    readiness,
    workloads,
    profileWork,
    schedules,
  }
}

export async function loadCoveragePlan(
  orgId: string,
  options: { date?: string; client?: DbClient } = {},
  facts?: CoverageFacts,
): Promise<CoveragePlan> {
  // Callers that already loaded facts (Admin Home, the plan API) pass them in —
  // otherwise this would read the same twelve tables twice.
  const resolved = facts ?? (await loadCoverageFacts(orgId, options))
  const input: CoverageEngineInput = {
    businessDate: resolved.businessDate,
    isWorkingDay: resolved.isWorkingDay,
    now: resolved.now,
    timezone: resolved.timezone,
    coveragePolicy: resolved.coveragePolicy,
    maxProfilesPerRep: resolved.maxProfilesPerRep,
    profiles: resolved.profiles,
    assignments: resolved.assignments,
    coverage: resolved.coverage,
    availability: resolved.availability,
    workloads: resolved.workloads,
    activeCoverage: resolved.activeCoverage,
    readiness: resolved.readiness,
    schedules: resolved.schedules,
    profileWork: resolved.profileWork,
  }
  return evaluateDailyCoverage(input)
}

export interface CoverageStatusView {
  plan: CoveragePlan
  summary: ReturnType<typeof buildCoverageStatusSummary>
  availability: RepAvailabilityInput[]
  coveragePolicy: 'AUTO_COVER' | 'APPROVAL_REQUIRED' | 'MANUAL_ONLY'
  maxProfilesPerRep: number
  businessDate: string
  isWorkingDay: boolean
}

/** The Admin Home operational block: team status + profile coverage + exceptions. */
export async function loadCoverageStatus(
  orgId: string,
  options: { date?: string; client?: DbClient } = {},
): Promise<CoverageStatusView> {
  const facts = await loadCoverageFacts(orgId, options)
  const plan = await loadCoveragePlan(orgId, options, facts)
  const summary = buildCoverageStatusSummary({
    availability: facts.availability,
    plan,
  })
  return {
    plan,
    summary,
    availability: facts.availability,
    coveragePolicy: facts.coveragePolicy,
    maxProfilesPerRep: facts.maxProfilesPerRep,
    businessDate: facts.businessDate,
    isWorkingDay: facts.isWorkingDay,
  }
}

/**
 * One card per person: merge the channel profiles that share a `person_id`,
 * union their channels/identities, and keep the canonical profile's name and
 * ownership (the canonical profile is the one whose id equals its personId).
 */
function groupProfilesByPerson(profiles: CoverageProfileResult[]): CoverageProfileResult[] {
  const byPerson = new Map<string, CoverageProfileResult>()
  for (const profile of profiles) {
    const key = profile.personId ?? profile.profileId
    const existing = byPerson.get(key)
    if (!existing) {
      byPerson.set(key, {
        ...profile,
        profileId: key,
        channels: [...profile.channels],
        channelIds: [...(profile.channelIds ?? [])],
        identityIds: [...profile.identityIds],
      })
      continue
    }
    existing.channels = [...new Set([...existing.channels, ...profile.channels])]
    existing.channelIds = [...new Set([...(existing.channelIds ?? []), ...(profile.channelIds ?? [])])]
    existing.identityIds = [...new Set([...existing.identityIds, ...profile.identityIds])]
    existing.operatorRepIds = [...new Set([...existing.operatorRepIds, ...profile.operatorRepIds])]
    const profileIsCanonical = profile.personId === null || profile.personId === profile.profileId
    const existingIsCanonical = existing.personId === null || existing.personId === existing.profileId
    if (profileIsCanonical && !existingIsCanonical) {
      existing.name = profile.name
      existing.primaryRepId = profile.primaryRepId
      existing.primaryRepName = profile.primaryRepName
      existing.primaryAvailability = profile.primaryAvailability
      existing.primaryIsAvailable = profile.primaryIsAvailable
      existing.backups = profile.backups
      existing.status = profile.status
    }
  }
  return [...byPerson.values()]
}

export interface RepReturningCoverage {
  profileId: string
  profileName: string
  coveringRepName: string
  effectiveUntil: string | null
}

export interface RepCoverageView {
  businessDate: string
  isWorkingDay: boolean
  repId: string
  repName: string
  availability: AvailabilityState
  own: CoverageProfileResult[]
  covering: CoverageProfileResult[]
  /** Profiles where this rep is an active OPERATOR — Rep Home shows them as such. */
  operatorProfileIds: string[]
  /** Ownership retained while a REPLACE coverage excludes the rep from execution. */
  replaced: CoverageProfileResult[]
  requiresApproval: number
  readiness: Array<{ profileId: string; repId: string; ready: boolean }>
  /** Unacknowledged responsibilities for this rep — drives the persistent banner. */
  acknowledgements: ResponsibilityAcknowledgementView[]
  /** Coverage that ended in the last week — the return-to-work summary. */
  returning: RepReturningCoverage[]
}

/**
 * Coverage that ended in the past week for this rep — the return-to-work
 * summary. Historical attribution stays with the covering rep; this only
 * tells the primary what they missed.
 */
async function loadRecentReturningCoverage(
  orgId: string,
  repId: string,
  options: { date?: string; client?: DbClient },
): Promise<RepReturningCoverage[]> {
  const supabase = options.client ?? (await createServerSupabase())
  const policy = await loadOperatingPolicy(orgId, options.client)
  const now = currentInstant()
  const today = orgDate(now, policy.timezone, policy.dailyResetTime)
  const businessDate = options.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date) ? options.date : today
  const since = new Date(`${businessDate}T00:00:00Z`)
  since.setUTCDate(since.getUTCDate() - 7)
  const sinceDate = since.toISOString().slice(0, 10)

  const { data: rows, error } = await supabase
    .from('coverage_assignments')
    .select('profile_id, covering_rep_id, effective_until')
    .eq('organization_id', orgId)
    .eq('primary_rep_id', repId)
    .eq('status', 'COMPLETED')
    .gte('effective_until', sinceDate)
    .order('effective_until', { ascending: false })
    .limit(10)
  if (error) return []
  if (!rows || rows.length === 0) return []

  const profileIds = [...new Set((rows as Array<{ profile_id: string }>).map((row) => row.profile_id))]
  const repIds = [...new Set((rows as Array<{ covering_rep_id: string }>).map((row) => row.covering_rep_id))]

  const [profileRes, repRes] = await Promise.all([
    supabase.from('profiles').select('id, display_name, full_name, label').eq('organization_id', orgId).in('id', profileIds).limit(50),
    supabase.from('reps').select('id, name').eq('organization_id', orgId).in('id', repIds).limit(50),
  ])
  const profileName = new Map(
    (profileRes.data ?? []).map((row) => [
      row.id as string,
      personNameFromProfile(row),
    ]),
  )
  const repName = new Map((repRes.data ?? []).map((row) => [row.id as string, row.name as string]))

  return (rows as Array<{ profile_id: string; covering_rep_id: string; effective_until: string | null }>).map((row) => ({
    profileId: row.profile_id,
    profileName: profileName.get(row.profile_id) ?? 'Unnamed',
    coveringRepName: repName.get(row.covering_rep_id) ?? 'Unknown',
    effectiveUntil: row.effective_until,
  }))
}

/**
 * Rep Home's operational responsibility view: what is mine today, what I am
 * temporarily covering, why, and whether I have confirmed device access.
 */
export async function loadRepCoverage(
  orgId: string,
  repId: string,
  options: { date?: string; client?: DbClient } = {},
): Promise<RepCoverageView> {
  const [facts, returningRows] = await Promise.all([
    loadCoverageFacts(orgId, options),
    loadRecentReturningCoverage(orgId, repId, options),
  ])
  const plan = evaluateDailyCoverage({
    businessDate: facts.businessDate,
    isWorkingDay: facts.isWorkingDay,
    now: facts.now,
    timezone: facts.timezone,
    coveragePolicy: facts.coveragePolicy,
    maxProfilesPerRep: facts.maxProfilesPerRep,
    profiles: facts.profiles,
    assignments: facts.assignments,
    coverage: facts.coverage,
    availability: facts.availability,
    workloads: facts.workloads,
    activeCoverage: facts.activeCoverage,
    readiness: facts.readiness,
    schedules: facts.schedules,
    profileWork: facts.profileWork,
  })

  const repName = facts.reps.find((rep) => rep.repId === repId)?.name ?? 'Unknown'
  const availability = facts.availability.find((row) => row.repId === repId)?.state
    ?? fallbackAvailability(facts.isWorkingDay)

  // `own` is canonical ownership from the coverage plan — never the raw
  // assignment table, which may still carry backup eligibility. An active
  // OPERATOR seat is also a working profile, so it belongs here too; the UI
  // labels it separately from ownership. Profiles are grouped by person, so a
  // two-channel person renders once on Rep Home.
  const operatorProfileIds = new Set(
    facts.coverage
      .filter((row) => row.repId === repId && row.role === 'OPERATOR')
      .map((row) => row.profileId),
  )
  const ownedProfiles = plan.profiles.filter(
    (profile) => profile.primaryRepId === repId || operatorProfileIds.has(profile.profileId),
  )
  // Cards are grouped by person, so the operator marker must be keyed the same
  // way or a channel seat would never match its grouped card.
  const operatorPersonKeys = new Set(
    facts.profiles
      .filter((profile) => operatorProfileIds.has(profile.profileId))
      .map((profile) => profile.personId ?? profile.profileId),
  )
  // REPLACE removes the primary from execution; ownership is retained and
  // surfaced separately so it never looks like a transfer.
  const own = groupProfilesByPerson(ownedProfiles.filter((profile) => profile.activeCoverageMode !== 'REPLACE'))
  const replaced = groupProfilesByPerson(ownedProfiles.filter((profile) => profile.activeCoverageMode === 'REPLACE'))
  const ownIds = new Set(own.map((profile) => profile.profileId))
  // Expired coverage is not execution: Rep Home must not keep offering a
  // profile whose cover window has passed.
  const coveringIds = new Set(
    facts.activeCoverage
      .filter((row) => row.coveringRepId === repId && !row.expired)
      .map((row) => row.profileId),
  )

  const byId = new Map(plan.profiles.map((profile) => [profile.profileId, profile]))
  const covering = groupProfilesByPerson(
    [...coveringIds]
      .map((id) => byId.get(id))
      .filter((p): p is CoverageProfileResult => Boolean(p)),
  )

  const readiness = [...new Set([...ownIds, ...coveringIds])].map((profileId) => ({
    profileId,
    repId,
    ready: facts.readiness.some((row) => row.profileId === profileId && row.repId === repId),
  }))

  const now = currentInstant().toISOString()
  const modeByAssignment = new Map(facts.activeCoverage.map((row) => [row.id, row.mode]))
  const supabase = options.client ?? (await createServerSupabase())
  const acknowledgements = await listAcknowledgementsForRep(supabase, orgId, repId, now, {
    modeByAssignment,
  })
  // Lazy escalation: emit any due stage once, deduped per assignment+stage.
  await emitDueAcknowledgementNotifications({
    client: supabase,
    orgId,
    acknowledgements,
    now,
    adminRepIds: await listAdminRepIds(supabase, orgId).catch(() => []),
  })

  return {
    businessDate: facts.businessDate,
    isWorkingDay: facts.isWorkingDay,
    repId,
    repName,
    availability,
    own: own.sort((a, b) => a.name.localeCompare(b.name)),
    covering: covering.sort((a, b) => a.name.localeCompare(b.name)),
    operatorProfileIds: [...operatorPersonKeys],
    replaced: replaced.sort((a, b) => a.name.localeCompare(b.name)),
    requiresApproval: plan.requiresApproval.length,
    readiness,
    acknowledgements,
    returning: returningRows,
  }
}

export interface CoverageReviewRow {
  profileId: string
  profileName: string
  channels: RevenueIdentityChannel[]
  primaryRepId: string
  primaryRepName: string
  coveringRepId: string
  coveringRepName: string
  status: string
  activatedAt: string
  effectiveUntil: string | null
  reason: string | null
}

export interface CoverageReview {
  businessDate: string
  from: string
  to: string
  rows: CoverageReviewRow[]
  totals: {
    activations: number
    restores: number
    revocations: number
    uncoveredNow: number
    backupActiveNow: number
  }
  /** Reps most often carrying coverage — the overload signal. */
  coverageLoad: Array<{ repId: string; name: string; active: number; handled: number }>
}

/**
 * Weekly coverage review: gaps, leave coverage events, repeated overload and
 * frequently used backups. Deterministic aggregates over the audit trail.
 */
export async function loadCoverageReview(
  orgId: string,
  options: { from?: string; to?: string } = {},
): Promise<CoverageReview> {
  const supabase = await createServerSupabase()
  const policy = await loadOperatingPolicy(orgId)
  const now = currentInstant()
  const today = orgDate(now, policy.timezone, policy.dailyResetTime)
  const to = options.to ?? today
  const from = options.from ?? to

  const [eventsRes, assignmentsRes, plan] = await Promise.all([
    supabase
      .from('coverage_events')
      .select('event_type, profile_id, primary_rep_id, covering_rep_id, reason, effective_from, effective_until, created_at')
      .eq('organization_id', orgId)
      .gte('created_at', from)
      .lte('created_at', `${to}T23:59:59.999Z`)
      .limit(5000),
    supabase
      .from('coverage_assignments')
      .select('profile_id, primary_rep_id, covering_rep_id, status, reason, effective_from, effective_until, created_at')
      .eq('organization_id', orgId)
      .limit(5000),
    loadCoveragePlan(orgId, { date: to }),
  ])

  const facts = await loadCoverageFacts(orgId, { date: to })
  const nameByRep = new Map(facts.reps.map((rep) => [rep.repId, rep.name]))
  const nameByProfile = new Map(facts.profiles.map((profile) => [profile.profileId, profile.name]))

  const events = (eventsRes.data ?? []) as Array<{
    event_type: string
    profile_id: string
    primary_rep_id: string | null
    covering_rep_id: string | null
    reason: string | null
    effective_from: string | null
    effective_until: string | null
    created_at: string
  }>

  const rows: CoverageReviewRow[] = (assignmentsRes.data ?? []).map((row) => {
    const profileId = row.profile_id as string
    return {
      profileId,
      profileName: nameByProfile.get(profileId) ?? 'Unnamed',
      channels: plan.profiles.find((profile) => profile.profileId === profileId)?.channels ?? [],
      primaryRepId: row.primary_rep_id as string,
      primaryRepName: nameByRep.get(row.primary_rep_id as string) ?? 'Unknown',
      coveringRepId: row.covering_rep_id as string,
      coveringRepName: nameByRep.get(row.covering_rep_id as string) ?? 'Unknown',
      status: row.status as string,
      activatedAt: row.created_at as string,
      effectiveUntil: (row.effective_until as string | null) ?? null,
      reason: (row.reason as string | null) ?? null,
    }
  })

  const handledByRep = new Map<string, number>()
  for (const event of events) {
    if (event.event_type === 'COVERAGE_ACTIVATED' && event.covering_rep_id) {
      handledByRep.set(event.covering_rep_id, (handledByRep.get(event.covering_rep_id) ?? 0) + 1)
    }
  }
  const activeByRep = new Map<string, number>()
  for (const row of rows) {
    if (row.status === 'ACTIVE') {
      activeByRep.set(row.coveringRepId, (activeByRep.get(row.coveringRepId) ?? 0) + 1)
    }
  }

  const coverageLoad = [...new Set([...handledByRep.keys(), ...activeByRep.keys()])].map((repId) => ({
    repId,
    name: nameByRep.get(repId) ?? 'Unknown',
    active: activeByRep.get(repId) ?? 0,
    handled: handledByRep.get(repId) ?? 0,
  }))

  return {
    businessDate: facts.businessDate,
    from,
    to,
    rows: rows.sort((a, b) => b.activatedAt.localeCompare(a.activatedAt)),
    totals: {
      activations: events.filter((event) => event.event_type === 'COVERAGE_ACTIVATED').length,
      restores: events.filter((event) => event.event_type === 'COVERAGE_RESTORED').length,
      revocations: events.filter((event) => event.event_type === 'COVERAGE_REVOKED').length,
      uncoveredNow: plan.counts.UNCOVERED,
      backupActiveNow: plan.counts.BACKUP_ACTIVE,
    },
    coverageLoad: coverageLoad.sort((a, b) => b.handled - a.handled || a.name.localeCompare(b.name)),
  }
}

/** Compact label for a rep's availability, used by the UI and tests. */
export function availabilityLabel(state: AvailabilityState): string {
  return labelForAvailability(state)
}
