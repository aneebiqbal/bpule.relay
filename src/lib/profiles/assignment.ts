import type { DbClient } from '@/lib/db/types'
import { isActiveRep } from '@/lib/coverage/access'
import { activityLabel } from '@/lib/accountability/default-targets'
import { normalizeChannel } from '@/lib/profiles/channel'
import { currentInstant, orgDate } from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { uniqueSeats, type Seat } from '@/lib/coverage/configure'
import { loadIdentityChains, loadProfileChains } from '@/lib/profiles/chain'
import { ensureOperatorAcknowledgement, ensurePrimaryAcknowledgement } from '@/lib/responsibility/load'
import { defaultTargetsForChannel } from '@/lib/accountability/default-targets'

/**
 * Responsibility assignment — the one write path for "who works which channel".
 *
 * THREE explicit actions, never one overloaded "assign":
 *
 *   setPrimaryOwner  — moves permanent ownership of ONE channel. Other channels
 *                      on the profile are untouched.
 *   addOperator      — grants an ongoing, executable seat on ONE channel.
 *   removeOperator   — ends future execution on ONE channel.
 *
 * A seat lives on the channel: `identity_assignments.role` / `.priority` for
 * the identity. `profile_coverage` is the legacy profile-level chain and only
 * applies to a channel that has no explicit seat, so a profile assigned before
 * per-channel seats existed keeps its owner.
 *
 * There is no multi-statement transaction in the Neon adapter, so each step is
 * idempotent and every write is org-scoped.
 */

export interface AssignInput {
  orgId: string
  identityId: string
  repId: string
  actorRepId: string
  /** Seed the channel's default pack when it has no plan. */
  ensureTargets?: boolean
}

export interface AssignResult {
  identityId: string
  profileId: string
  repId: string
  previousPrimaryRepId: string | null
  targetsTransferred: number
  targetsSeeded: number
}

export type ResponsibilityRole = 'PRIMARY' | 'OPERATOR' | 'BACKUP'

export interface ResponsibilityChain {
  primaryRepId: string | null
  operators: Array<{ repId: string; priority: number }>
  backups: Array<{ repId: string; priority: number }>
}

/** The current active chain for one channel identity. */
export async function readIdentityChain(
  client: DbClient,
  orgId: string,
  identityId: string,
): Promise<ResponsibilityChain & { profileId: string; channel: string }> {
  const chains = await loadIdentityChains(client, orgId, [identityId])
  const chain = chains.get(identityId)
  if (!chain) throw new Error('IDENTITY_NOT_FOUND')
  return {
    profileId: chain.profileId,
    channel: chain.channel,
    primaryRepId: chain.primaryRepId,
    operators: chain.operators,
    backups: chain.backups,
  }
}

/**
 * The current active chain for a profile, collapsed across its channels. Used by
 * profile-scoped callers that only know the profile; per-channel consumers must
 * read `readIdentityChain`.
 */
export async function readResponsibilityChain(
  client: DbClient,
  orgId: string,
  profileId: string,
): Promise<ResponsibilityChain> {
  const chains = await loadProfileChains(client, orgId, [profileId])
  const chain = chains.get(profileId)
  return {
    primaryRepId: chain?.primaryRepId ?? null,
    operators: chain?.operators ?? [],
    backups: chain?.backups ?? [],
  }
}

/**
 * Every named seat must belong to the actor's organization.
 *
 * RLS checks the row's `organization_id`, not that `rep_id` is a member of it,
 * so without this check a caller could write a foreign rep into
 * `identity_assignments` (cross-tenant seat pollution).
 */
export async function assertSeatsInOrg(
  client: DbClient,
  orgId: string,
  repIds: string[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const unique = [...new Set(repIds.filter(Boolean))]
  if (unique.length === 0) return { ok: true }
  const { data, error } = await client
    .from('reps')
    .select('id')
    .eq('organization_id', orgId)
    .in('id', unique)
    .limit(500)
  if (error) return { ok: false, error: error.message }
  const known = new Set(((data ?? []) as Array<{ id: string }>).map((row) => row.id))
  const foreign = unique.find((repId) => !known.has(repId))
  if (foreign) return { ok: false, error: 'A named rep is not in this organization.' }
  return { ok: true }
}

async function readIdentity(client: DbClient, orgId: string, identityId: string) {
  const { data, error } = await client
    .from('revenue_identities')
    .select('id, profile_id, identity_name, channel, status')
    .eq('id', identityId)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('IDENTITY_NOT_FOUND')
  if (!data.profile_id) throw new Error('IDENTITY_HAS_NO_PROFILE')
  if (data.status === 'archived') throw new Error('IDENTITY_ARCHIVED')
  return data as { id: string; profile_id: string; identity_name: string; channel: string; status: string }
}

/** The channel's plan, for notification copy. Never throws. */
async function planSummary(client: DbClient, orgId: string, identityId: string): Promise<string> {
  try {
    const { data } = await client
      .from('daily_target_plans')
      .select('activity_type, target_count')
      .eq('organization_id', orgId)
      .eq('revenue_identity_id', identityId)
      .eq('active', true)
      .limit(20)
    if (!data || data.length === 0) return 'No daily plan yet'
    return data
      .map((row) => `${activityLabel(row.activity_type as never)} ${row.target_count as number}`)
      .join(' · ')
  } catch {
    return 'No daily plan yet'
  }
}

async function orgBusinessDate(client: DbClient, orgId: string): Promise<string> {
  const policy = await loadOperatingPolicy(orgId, client)
  return orgDate(currentInstant(), policy.timezone, policy.dailyResetTime)
}

/**
 * The ONE write path for one channel's responsibility chain.
 *
 * Desired seats are upserted onto `identity_assignments` with their role and
 * priority; seats that disappeared are deleted, which also revokes their
 * eligibility. The channel's plan is never moved or duplicated.
 */
export async function saveResponsibilityChain(
  client: DbClient,
  input: {
    orgId: string
    profileId: string
    identityId: string
    primaryRepId: string | null
    operators: Array<{ repId: string; priority: number }>
    backups: Array<{ repId: string; priority: number }>
    actorRepId: string
    auditEventType: string
    auditDetail?: Record<string, unknown>
    ensureTargets?: boolean
  },
): Promise<{ ok: boolean; error?: string; seeded?: number; unchanged?: boolean }> {
  const identity = await readIdentity(client, input.orgId, input.identityId)
  const seats = uniqueSeats([
    ...(input.primaryRepId ? [{ repId: input.primaryRepId, role: 'PRIMARY' as const, priority: 1 }] : []),
    ...input.operators.map((seat) => ({ repId: seat.repId, role: 'OPERATOR' as const, priority: seat.priority })),
    ...input.backups.map((seat) => ({ repId: seat.repId, role: 'BACKUP' as const, priority: seat.priority })),
  ] satisfies Seat[])

  const membership = await assertSeatsInOrg(client, input.orgId, seats.map((seat) => seat.repId))
  if (!membership.ok) return membership

  // A deactivated rep cannot hold a responsibility seat: the coverage engine
  // would otherwise keep showing a stale chain. Seats are deactivated, never
  // deleted, so history and attribution survive.
  const desiredRepIds = [...new Set(seats.map((seat) => seat.repId))]
  if (desiredRepIds.length > 0) {
    const { data: seatRepRows, error: seatRepError } = await client
      .from('reps')
      .select('id, active')
      .eq('organization_id', input.orgId)
      .in('id', desiredRepIds)
      .limit(500)
    if (seatRepError) return { ok: false, error: seatRepError.message }
    const inactiveSeat = desiredRepIds.find((repId) => {
      const row = (seatRepRows ?? []).find((candidate) => candidate.id === repId)
      return !row || !isActiveRep(row)
    })
    if (inactiveSeat) return { ok: false, error: 'An assigned rep is not active in this organization.' }
  }

  const now = new Date().toISOString()
  let seeded = 0

  // Idempotence: an unchanged seat set is a no-op (BUG-42).
  const current = await readIdentityChain(client, input.orgId, input.identityId)
  const sameSeats =
    current.primaryRepId === (seats.find((seat) => seat.role === 'PRIMARY')?.repId ?? null) &&
    sameSeatList(current.operators, input.operators) &&
    sameSeatList(current.backups, input.backups)

  const seatRepIds = seats.map((seat) => seat.repId)
  const { data: existingRows } = await client
    .from('identity_assignments')
    .select('id, rep_id')
    .eq('organization_id', input.orgId)
    .eq('revenue_identity_id', input.identityId)
    .limit(200)
  const stale = ((existingRows ?? []) as Array<{ id: string; rep_id: string }>).filter(
    (row) => !seatRepIds.includes(row.rep_id),
  )
  if (stale.length > 0) {
    const { error } = await client
      .from('identity_assignments')
      .delete()
      .eq('organization_id', input.orgId)
      .in('id', stale.map((row) => row.id))
    if (error) return { ok: false, error: error.message }
    // Canonical seats are the authority. A removed operator's legacy
    // `profile_coverage` row must be deactivated in the same write, or the
    // read policies would let the stale row restore the revoked access.
    if (input.profileId) {
      const { error: coverageError } = await client
        .from('profile_coverage')
        .update({ active: false, updated_at: now })
        .eq('organization_id', input.orgId)
        .eq('profile_id', input.profileId)
        .in('rep_id', stale.map((row) => row.rep_id))
      if (coverageError) return { ok: false, error: coverageError.message }
    }
  }

  for (const seat of seats) {
    const { error } = await client
      .from('identity_assignments')
      .upsert(
        {
          organization_id: input.orgId,
          revenue_identity_id: input.identityId,
          rep_id: seat.repId,
          role: seat.role,
          priority: seat.priority,
          assigned_by: input.actorRepId,
          updated_at: now,
        },
        { onConflict: 'revenue_identity_id,rep_id' },
      )
    if (error) return { ok: false, error: error.message }
  }

  if (sameSeats) return { ok: true, unchanged: true, seeded: 0 }

  // Acknowledgements follow the seats. The assignment row id is the source, so
  // a genuinely new seat re-arms the banner and an unchanged one does not.
  const { data: seatRows } = await client
    .from('identity_assignments')
    .select('id, rep_id, role')
    .eq('organization_id', input.orgId)
    .eq('revenue_identity_id', input.identityId)
    .limit(200)
  const rows = (seatRows ?? []) as Array<{ id: string; rep_id: string; role: string | null }>
  for (const row of rows) {
    if (row.role === 'PRIMARY') {
      await ensurePrimaryAcknowledgement(client, {
        organizationId: input.orgId,
        profileId: input.profileId,
        repId: row.rep_id,
        sourceRowId: row.id,
        assignedAt: now,
      })
    } else if (row.role === 'OPERATOR') {
      await ensureOperatorAcknowledgement(client, {
        organizationId: input.orgId,
        profileId: input.profileId,
        repId: row.rep_id,
        sourceRowId: row.id,
        assignedAt: now,
      })
    }
  }
  // A removed operator's acknowledgement must not linger.
  const operatorRepIds = new Set(rows.filter((row) => row.role === 'OPERATOR').map((row) => row.rep_id))
  const { data: staleAcks } = await client
    .from('responsibility_acknowledgements')
    .select('id, rep_id')
    .eq('organization_id', input.orgId)
    .eq('profile_id', input.profileId)
    .eq('subject', 'OPERATOR')
    .limit(200)
  const ackIds = ((staleAcks ?? []) as Array<{ id: string; rep_id: string }>)
    .filter((row) => !operatorRepIds.has(row.rep_id))
    .map((row) => row.id)
  if (ackIds.length > 0) {
    await client.from('responsibility_acknowledgements').delete().eq('organization_id', input.orgId).in('id', ackIds)
  }

  const { error: auditError } = await client.from('accountability_audit_log').insert({
    organization_id: input.orgId,
    rep_id: input.actorRepId,
    actor_id: input.actorRepId,
    revenue_identity_id: input.identityId,
    event_type: input.auditEventType,
    detail: input.auditDetail ?? {},
  })
  if (auditError) return { ok: false, error: auditError.message }

  if (input.ensureTargets) {
    const { data: existingPlans } = await client
      .from('daily_target_plans')
      .select('id')
      .eq('organization_id', input.orgId)
      .eq('revenue_identity_id', input.identityId)
      .eq('active', true)
      .limit(1)
    if (!existingPlans || existingPlans.length === 0) {
      const pack = defaultTargetsForChannel(normalizeChannel(identity.channel))
      const { data: seededRows, error: seedError } = await client.from('daily_target_plans').insert(
        pack.map((row) => ({
          organization_id: input.orgId,
          revenue_identity_id: input.identityId,
          activity_type: row.activityType,
          target_count: row.targetCount,
          targetable: row.activityType !== 'proposal',
          active: true,
          created_by: input.actorRepId,
        })),
      ).select('id')
      if (seedError) return { ok: false, error: seedError.message }
      seeded = seededRows?.length ?? 0
    }
  }

  return { ok: true, seeded }
}

function sameSeatList(
  current: Array<{ repId: string; priority: number }>,
  desired: Array<{ repId: string; priority: number }>,
): boolean {
  if (current.length !== desired.length) return false
  const key = (row: { repId: string; priority: number }) => `${row.repId}|${row.priority}`
  const want = new Set(desired.map(key))
  return current.every((row) => want.has(key(row)))
}

/**
 * Legacy profile-wide eligibility sync, kept for the handoff flow (a rep's whole
 * profile set moves at once). New assignment writes are per channel and do not
 * call this — a channel seat is written on the identity itself.
 */
export async function syncChannelEligibility(
  client: DbClient,
  input: {
    orgId: string
    profileId: string
    seatRepIds: string[]
    removedRepIds: string[]
    actorRepId: string
  },
): Promise<void> {
  const { data: identityRows, error } = await client
    .from('revenue_identities')
    .select('id')
    .eq('organization_id', input.orgId)
    .eq('profile_id', input.profileId)
    .eq('status', 'active')
    .limit(50)
  if (error) throw error
  const identityIds = (identityRows ?? []).map((row) => row.id as string)
  if (identityIds.length === 0) return

  if (input.seatRepIds.length > 0) {
    const eligibility = input.seatRepIds.flatMap((repId) =>
      identityIds.map((identityId) => ({
        organization_id: input.orgId,
        revenue_identity_id: identityId,
        rep_id: repId,
        assigned_by: input.actorRepId,
        // A handoff carries the existing seat role; a null role keeps the row
        // eligibility-only, matching the legacy behaviour.
        role: null,
        priority: 1,
        updated_at: new Date().toISOString(),
      })),
    )
    const { error: upsertError } = await client
      .from('identity_assignments')
      .upsert(eligibility, { onConflict: 'revenue_identity_id,rep_id', ignoreDuplicates: true })
    if (upsertError) throw upsertError
  }

  if (input.removedRepIds.length > 0) {
    const { error: revokeError } = await client
      .from('identity_assignments')
      .delete()
      .eq('organization_id', input.orgId)
      .in('revenue_identity_id', identityIds)
      .in('rep_id', input.removedRepIds)
    if (revokeError) throw revokeError
    await client
      .from('responsibility_acknowledgements')
      .delete()
      .eq('organization_id', input.orgId)
      .eq('profile_id', input.profileId)
      .in('rep_id', input.removedRepIds)
      .eq('subject', 'OPERATOR')
  }
}

/**
 * Set the permanent PRIMARY owner of one channel. Ownership moves; the plan and
 * its completion history do not. Other channels on the profile are untouched.
 */
export async function assignPrimaryResponsibility(
  client: DbClient,
  input: AssignInput,
): Promise<AssignResult> {
  const identity = await readIdentity(client, input.orgId, input.identityId)
  const chain = await readIdentityChain(client, input.orgId, input.identityId)
  const previousPrimaryRepId = chain.primaryRepId
  const transferred = previousPrimaryRepId != null && previousPrimaryRepId !== input.repId

  const result = await saveResponsibilityChain(client, {
    orgId: input.orgId,
    profileId: identity.profile_id,
    identityId: input.identityId,
    primaryRepId: input.repId,
    operators: chain.operators.filter((seat) => seat.repId !== input.repId),
    backups: chain.backups.filter((seat) => seat.repId !== input.repId),
    actorRepId: input.actorRepId,
    auditEventType: transferred ? 'identity_transferred' : 'identity_assigned',
    auditDetail: { rep_id: input.repId, previous_primary_rep_id: previousPrimaryRepId },
    ensureTargets: input.ensureTargets !== false,
  })
  if (!result.ok) throw new Error(result.error ?? 'ASSIGN_FAILED')

  await client.from('coverage_events').insert({
    organization_id: input.orgId,
    profile_id: identity.profile_id,
    event_type: transferred ? 'COVERAGE_TRANSFERRED' : 'COVERAGE_ASSIGNED',
    primary_rep_id: input.repId,
    reason: previousPrimaryRepId ? `Transferred from ${previousPrimaryRepId}` : 'Assigned',
    actor_rep_id: input.actorRepId,
  })

  const targetsSeeded = result.seeded ?? 0

  await notifyAssigned(client, {
    orgId: input.orgId,
    identityId: input.identityId,
    identityName: identity.identity_name,
    channel: identity.channel,
    profileId: identity.profile_id,
    repId: input.repId,
    subject: 'PRIMARY',
    title: 'You now own this channel',
  })

  return { identityId: input.identityId, profileId: identity.profile_id, repId: input.repId, previousPrimaryRepId, targetsTransferred: 0, targetsSeeded }
}

/**
 * Add an active OPERATOR to one channel. This never moves ownership, never
 * removes the primary, and never creates a second plan.
 */
export async function addOperatorResponsibility(
  client: DbClient,
  input: AssignInput,
): Promise<AssignResult> {
  const identity = await readIdentity(client, input.orgId, input.identityId)
  const chain = await readIdentityChain(client, input.orgId, input.identityId)

  if (chain.primaryRepId === input.repId) {
    return {
      identityId: input.identityId,
      profileId: identity.profile_id,
      repId: input.repId,
      previousPrimaryRepId: input.repId,
      targetsTransferred: 0,
      targetsSeeded: 0,
    }
  }

  const existingOperator = chain.operators.find((seat) => seat.repId === input.repId)
  const operators = existingOperator
    ? chain.operators
    : [...chain.operators, { repId: input.repId, priority: (chain.operators.at(-1)?.priority ?? 0) + 1 }]
  const backups = chain.backups.filter((seat) => seat.repId !== input.repId)

  const result = await saveResponsibilityChain(client, {
    orgId: input.orgId,
    profileId: identity.profile_id,
    identityId: input.identityId,
    primaryRepId: chain.primaryRepId,
    operators,
    backups,
    actorRepId: input.actorRepId,
    auditEventType: 'identity_operator_added',
    auditDetail: { rep_id: input.repId },
  })
  if (!result.ok) throw new Error(result.error ?? 'ASSIGN_FAILED')

  await client.from('coverage_events').insert({
    organization_id: input.orgId,
    profile_id: identity.profile_id,
    event_type: 'OPERATOR_ADDED',
    primary_rep_id: input.repId,
    reason: 'Operator added',
    actor_rep_id: input.actorRepId,
  })

  await notifyAssigned(client, {
    orgId: input.orgId,
    identityId: input.identityId,
    identityName: identity.identity_name,
    channel: identity.channel,
    profileId: identity.profile_id,
    repId: input.repId,
    subject: 'OPERATOR',
    title: 'New channel assigned',
  })

  return {
    identityId: input.identityId,
    profileId: identity.profile_id,
    repId: input.repId,
    previousPrimaryRepId: null,
    targetsTransferred: 0,
    targetsSeeded: 0,
  }
}

/**
 * Remove an operator or backup seat from one channel. The PRIMARY is never
 * removable through this path — ownership moves only through an explicit
 * transfer.
 */
export async function removeOperatorResponsibility(
  client: DbClient,
  input: { orgId: string; identityId: string; repId: string; actorRepId: string },
): Promise<{ profileId: string | null }> {
  const { data: identity } = await client
    .from('revenue_identities')
    .select('id, profile_id')
    .eq('id', input.identityId)
    .eq('organization_id', input.orgId)
    .maybeSingle()
  if (!identity) throw new Error('IDENTITY_NOT_FOUND')
  const profileId = (identity.profile_id as string | null) ?? null
  if (!profileId) return { profileId: null }

  const chain = await readIdentityChain(client, input.orgId, input.identityId)
  if (chain.primaryRepId === input.repId) {
    throw new Error('CANNOT_REMOVE_PRIMARY')
  }

  const result = await saveResponsibilityChain(client, {
    orgId: input.orgId,
    profileId,
    identityId: input.identityId,
    primaryRepId: chain.primaryRepId,
    operators: chain.operators.filter((seat) => seat.repId !== input.repId),
    backups: chain.backups.filter((seat) => seat.repId !== input.repId),
    actorRepId: input.actorRepId,
    auditEventType: 'identity_operator_removed',
    auditDetail: { rep_id: input.repId },
  })
  if (!result.ok) throw new Error(result.error ?? 'REMOVE_FAILED')

  await client.from('coverage_events').insert({
    organization_id: input.orgId,
    profile_id: profileId,
    event_type: 'OPERATOR_REMOVED',
    primary_rep_id: input.repId,
    reason: 'Operator removed',
    actor_rep_id: input.actorRepId,
  })

  return { profileId }
}

/**
 * Add a rep as a backup on one channel: eligibility plus a BACKUP seat.
 * Backups never carry daily targets and never appear as current work until a
 * coverage assignment activates them.
 */
export async function assignBackupResponsibility(
  client: DbClient,
  input: { orgId: string; identityId: string; repId: string; actorRepId: string },
): Promise<{ profileId: string }> {
  const identity = await readIdentity(client, input.orgId, input.identityId)
  const membership = await assertSeatsInOrg(client, input.orgId, [input.repId])
  if (!membership.ok) throw new Error(membership.error)
  const chain = await readIdentityChain(client, input.orgId, input.identityId)

  // An existing PRIMARY or OPERATOR seat already outranks a backup: keep it.
  if (chain.primaryRepId === input.repId || chain.operators.some((seat) => seat.repId === input.repId)) {
    const { error } = await client
      .from('identity_assignments')
      .upsert(
        {
          organization_id: input.orgId,
          revenue_identity_id: input.identityId,
          rep_id: input.repId,
          role: chain.primaryRepId === input.repId ? 'PRIMARY' : 'OPERATOR',
          priority: 1,
          assigned_by: input.actorRepId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'revenue_identity_id,rep_id' },
      )
    if (error) throw new Error(error.message)
    return { profileId: identity.profile_id }
  }

  const existing = chain.backups.find((seat) => seat.repId === input.repId)
  const backups = existing
    ? chain.backups
    : [...chain.backups, { repId: input.repId, priority: (chain.backups.at(-1)?.priority ?? 1) + 1 }]

  const result = await saveResponsibilityChain(client, {
    orgId: input.orgId,
    profileId: identity.profile_id,
    identityId: input.identityId,
    primaryRepId: chain.primaryRepId,
    operators: chain.operators,
    backups,
    actorRepId: input.actorRepId,
    auditEventType: 'identity_backup_assigned',
    auditDetail: { rep_id: input.repId },
  })
  if (!result.ok) throw new Error(result.error ?? 'ASSIGN_FAILED')

  return { profileId: identity.profile_id }
}

/**
 * Remove a rep's eligibility for one channel. Refuses to remove the PRIMARY —
 * ownership moves only through an explicit transfer.
 */
export async function removeResponsibility(
  client: DbClient,
  input: { orgId: string; identityId: string; repId: string; actorRepId: string },
): Promise<{ profileId: string | null }> {
  const { data: identity } = await client
    .from('revenue_identities')
    .select('id, profile_id')
    .eq('id', input.identityId)
    .eq('organization_id', input.orgId)
    .maybeSingle()
  if (!identity) throw new Error('IDENTITY_NOT_FOUND')
  const profileId = (identity.profile_id as string | null) ?? null
  if (!profileId) return { profileId: null }

  const chain = await readIdentityChain(client, input.orgId, input.identityId)
  if (chain.primaryRepId === input.repId) {
    throw new Error('CANNOT_REMOVE_PRIMARY')
  }

  const result = await saveResponsibilityChain(client, {
    orgId: input.orgId,
    profileId,
    identityId: input.identityId,
    primaryRepId: chain.primaryRepId,
    operators: chain.operators.filter((seat) => seat.repId !== input.repId),
    backups: chain.backups.filter((seat) => seat.repId !== input.repId),
    actorRepId: input.actorRepId,
    auditEventType: 'identity_unassigned',
    auditDetail: { rep_id: input.repId },
  })
  if (!result.ok) throw new Error(result.error ?? 'REMOVE_FAILED')

  return { profileId }
}

/**
 * Move permanent ownership of one channel from one rep to another. Operators
 * and backups on the channel are untouched.
 */
export async function transferResponsibility(
  client: DbClient,
  input: { orgId: string; identityId: string; fromRepId: string; toRepId: string; actorRepId: string },
): Promise<AssignResult> {
  const identity = await readIdentity(client, input.orgId, input.identityId)
  const chain = await readIdentityChain(client, input.orgId, input.identityId)

  // A transfer can be opened from any rep's operating plan. If the source is
  // not the current owner, the real owner is an unrelated seat and must be
  // carried forward as an operator — otherwise the transfer silently strips
  // them of access.
  const carryPrimary =
    chain.primaryRepId && chain.primaryRepId !== input.fromRepId && chain.primaryRepId !== input.toRepId
      ? [{ repId: chain.primaryRepId, priority: 0 }]
      : []
  const operators = [...chain.operators, ...carryPrimary]
    .filter((seat, index, all) => seat.repId !== input.toRepId && all.findIndex((row) => row.repId === seat.repId) === index)
    .map((seat, index) => ({ repId: seat.repId, priority: index + 1 }))

  const result = await saveResponsibilityChain(client, {
    orgId: input.orgId,
    profileId: identity.profile_id,
    identityId: input.identityId,
    primaryRepId: input.toRepId,
    operators,
    backups: chain.backups.filter((seat) => seat.repId !== input.toRepId),
    actorRepId: input.actorRepId,
    auditEventType: 'identity_transferred',
    auditDetail: { from_rep_id: input.fromRepId, to_rep_id: input.toRepId },
  })
  if (!result.ok) throw new Error(result.error ?? 'TRANSFER_FAILED')

  await client.from('coverage_events').insert({
    organization_id: input.orgId,
    profile_id: identity.profile_id,
    event_type: 'COVERAGE_TRANSFERRED',
    primary_rep_id: input.toRepId,
    reason: `Transferred from ${input.fromRepId}`,
    actor_rep_id: input.actorRepId,
  })

  return {
    identityId: input.identityId,
    profileId: identity.profile_id,
    repId: input.toRepId,
    previousPrimaryRepId: chain.primaryRepId,
    targetsTransferred: 0,
    targetsSeeded: 0,
  }
}

/** The assignment notification, deduped per rep/channel/day. */
async function notifyAssigned(
  client: DbClient,
  input: {
    orgId: string
    identityId: string
    identityName: string
    channel: string
    profileId: string
    repId: string
    subject: ResponsibilityRole
    title: string
  },
): Promise<void> {
  try {
    const [businessDate, summary] = await Promise.all([
      orgBusinessDate(client, input.orgId),
      planSummary(client, input.orgId, input.identityId),
    ])
    const { error } = await client.from('notifications').upsert(
      {
        organization_id: input.orgId,
        recipient_id: input.repId,
        notification_type: 'identity_assigned',
        title: input.title,
        body: `${input.identityName} · ${normalizeChannel(input.channel)}\n\nDaily plan:\n${summary}`,
        link: `/team/profiles/${input.profileId}`,
        dedupe_key: `responsibility_assigned:${input.subject}:${input.repId}:${input.identityId}:${businessDate}`,
      },
      { onConflict: 'organization_id,recipient_id,dedupe_key' },
    )
    if (error) console.warn('[assignment] notification failed', error.message)
  } catch (error) {
    // A notification must never fail a committed assignment.
    console.warn('[assignment] notification failed', error instanceof Error ? error.message : error)
  }
}
