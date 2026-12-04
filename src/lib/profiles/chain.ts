import type { DbClient } from '@/lib/db/types'

/**
 * Per-channel responsibility chains.
 *
 * A sender profile can carry several channel identities. The seat for a channel
 * lives on `identity_assignments.role`; `profile_coverage` is the legacy
 * profile-level chain and remains the fallback for a channel that has no
 * explicit seat (so pre-change assignments keep their owner).
 *
 * Every consumer that needs "who works this channel" reads this module. The
 * collapsed profile-level view exists only for consumers that are inherently
 * profile-scoped (tasks, schedules, temporary coverage); they must prefer the
 * identity chain whenever they know the identity.
 */

export type ChainRole = 'PRIMARY' | 'OPERATOR' | 'BACKUP'

export interface ChainSeat {
  repId: string
  priority: number
}

export interface IdentityChain {
  identityId: string
  profileId: string
  channel: string
  primaryRepId: string | null
  operators: ChainSeat[]
  backups: ChainSeat[]
}

export interface ProfileChain {
  profileId: string
  identities: IdentityChain[]
  /** Collapsed chain for profile-level consumers. */
  primaryRepId: string | null
  operators: ChainSeat[]
  backups: ChainSeat[]
}

interface IdentityRow {
  id: string
  profile_id: string | null
  channel: string
}

interface SeatRow {
  revenue_identity_id: string
  rep_id: string
  role: string | null
  priority: number | null
}

interface LegacyRow {
  profile_id: string
  rep_id: string
  role: string
  priority: number
}

function toSeats(rows: Array<{ rep_id: string; role: ChainRole; priority: number }>, role: ChainRole): ChainSeat[] {
  return rows
    .filter((row) => row.role === role)
    .map((row) => ({ repId: row.rep_id, priority: row.priority }))
    .sort((a, b) => a.priority - b.priority)
}

/** One channel's chain: its explicit seats when present, else the legacy chain. */
export function resolveIdentityChain(input: {
  identity: IdentityRow
  seats: SeatRow[]
  legacy: LegacyRow[]
}): IdentityChain {
  const explicit = input.seats.filter((row) => row.role != null && row.role !== '')
  const primary = explicit.find((row) => row.role === 'PRIMARY') ?? null
  const others = explicit
    .filter((row) => row.rep_id !== primary?.rep_id)
    .map((row) => ({ rep_id: row.rep_id, role: row.role as ChainRole, priority: row.priority ?? 1 }))
  if (explicit.length > 0) {
    return {
      identityId: input.identity.id,
      profileId: input.identity.profile_id ?? '',
      channel: input.identity.channel,
      primaryRepId: primary?.rep_id ?? null,
      operators: toSeats(others, 'OPERATOR'),
      backups: toSeats(others, 'BACKUP'),
    }
  }
  const legacyPrimary = input.legacy.find((row) => row.role === 'PRIMARY') ?? null
  const legacyOthers = input.legacy
    .filter((row) => row.rep_id !== legacyPrimary?.rep_id)
    .map((row) => ({ rep_id: row.rep_id, role: row.role as ChainRole, priority: row.priority ?? 1 }))
  return {
    identityId: input.identity.id,
    profileId: input.identity.profile_id ?? '',
    channel: input.identity.channel,
    primaryRepId: legacyPrimary?.rep_id ?? null,
    operators: toSeats(legacyOthers, 'OPERATOR'),
    backups: toSeats(legacyOthers, 'BACKUP'),
  }
}

/**
 * Collapse per-channel chains into one profile-level chain for consumers that
 * only know the profile. The primary is the shared primary when the channels
 * agree, otherwise the first channel's (deterministic by channel then id).
 *
 * shortcut: a profile whose channels have different owners reports only the
 * first channel's owner here; upgrade when a profile-scoped consumer must show
 * every channel owner.
 */
export function collapseProfileChain(profileId: string, identities: IdentityChain[]): ProfileChain {
  const ordered = [...identities].sort((a, b) => a.channel.localeCompare(b.channel) || a.identityId.localeCompare(b.identityId))
  const primaries = ordered.map((identity) => identity.primaryRepId).filter((id): id is string => Boolean(id))
  const distinct = [...new Set(primaries)]
  const primaryRepId = distinct.length === 1
    ? distinct[0]
    : ordered.find((identity) => identity.primaryRepId)?.primaryRepId ?? null

  const merge = (role: 'operators' | 'backups'): ChainSeat[] => {
    const byRep = new Map<string, number>()
    for (const identity of ordered) {
      for (const seat of identity[role]) {
        if (seat.repId === primaryRepId) continue
        byRep.set(seat.repId, Math.min(byRep.get(seat.repId) ?? Number.MAX_SAFE_INTEGER, seat.priority))
      }
    }
    return [...byRep.entries()].map(([repId, priority]) => ({ repId, priority })).sort((a, b) => a.priority - b.priority)
  }

  return {
    profileId,
    identities: ordered,
    primaryRepId,
    operators: merge('operators'),
    backups: merge('backups'),
  }
}

function groupSeats(rows: SeatRow[]): Map<string, SeatRow[]> {
  const map = new Map<string, SeatRow[]>()
  for (const row of rows) {
    const list = map.get(row.revenue_identity_id) ?? []
    list.push(row)
    map.set(row.revenue_identity_id, list)
  }
  return map
}

function groupLegacy(rows: LegacyRow[]): Map<string, LegacyRow[]> {
  const map = new Map<string, LegacyRow[]>()
  for (const row of rows) {
    const list = map.get(row.profile_id) ?? []
    list.push(row)
    map.set(row.profile_id, list)
  }
  return map
}

/** Chains for a set of profiles, keyed by profile id. */
export async function loadProfileChains(
  client: DbClient,
  orgId: string,
  profileIds: string[],
): Promise<Map<string, ProfileChain>> {
  const result = new Map<string, ProfileChain>()
  if (profileIds.length === 0) return result
  const [identityRes, legacyRes] = await Promise.all([
    client
      .from('revenue_identities')
      .select('id, profile_id, channel')
      .eq('organization_id', orgId)
      .eq('status', 'active')
      .in('profile_id', profileIds)
      .limit(5000),
    client
      .from('profile_coverage')
      .select('profile_id, rep_id, role, priority')
      .eq('organization_id', orgId)
      .eq('active', true)
      .in('profile_id', profileIds)
      .limit(5000),
  ])
  if (identityRes.error) throw identityRes.error
  if (legacyRes.error) throw legacyRes.error

  const identities = (identityRes.data ?? []) as IdentityRow[]
  const identityIds = identities.map((identity) => identity.id)
  const seatRes = identityIds.length > 0
    ? await client
        .from('identity_assignments')
        .select('revenue_identity_id, rep_id, role, priority')
        .eq('organization_id', orgId)
        .in('revenue_identity_id', identityIds)
        .limit(5000)
    : { data: [] as SeatRow[], error: null }
  if (seatRes.error) throw seatRes.error

  const seatsByIdentity = groupSeats((seatRes.data ?? []) as SeatRow[])
  const legacyByProfile = groupLegacy((legacyRes.data ?? []) as LegacyRow[])

  const byProfile = new Map<string, IdentityChain[]>()
  for (const identity of identities) {
    if (!identity.profile_id) continue
    const chain = resolveIdentityChain({
      identity,
      seats: seatsByIdentity.get(identity.id) ?? [],
      legacy: legacyByProfile.get(identity.profile_id) ?? [],
    })
    const list = byProfile.get(identity.profile_id) ?? []
    list.push(chain)
    byProfile.set(identity.profile_id, list)
  }
  for (const profileId of profileIds) {
    result.set(profileId, collapseProfileChain(profileId, byProfile.get(profileId) ?? []))
  }
  return result
}

/** Chains for a set of channel identities, keyed by identity id. */
export async function loadIdentityChains(
  client: DbClient,
  orgId: string,
  identityIds: string[],
): Promise<Map<string, IdentityChain>> {
  const result = new Map<string, IdentityChain>()
  if (identityIds.length === 0) return result
  const [identityRes, seatRes] = await Promise.all([
    client
      .from('revenue_identities')
      .select('id, profile_id, channel')
      .eq('organization_id', orgId)
      .in('id', identityIds)
      .limit(5000),
    client
      .from('identity_assignments')
      .select('revenue_identity_id, rep_id, role, priority')
      .eq('organization_id', orgId)
      .in('revenue_identity_id', identityIds)
      .limit(5000),
  ])
  if (identityRes.error) throw identityRes.error
  if (seatRes.error) throw seatRes.error

  const identities = (identityRes.data ?? []) as IdentityRow[]
  const profileIds = [...new Set(identities.map((identity) => identity.profile_id).filter((id): id is string => Boolean(id)))]
  const legacyRes = profileIds.length > 0
    ? await client
        .from('profile_coverage')
        .select('profile_id, rep_id, role, priority')
        .eq('organization_id', orgId)
        .eq('active', true)
        .in('profile_id', profileIds)
        .limit(5000)
    : { data: [] as LegacyRow[], error: null }
  if (legacyRes.error) throw legacyRes.error

  const seatsByIdentity = groupSeats((seatRes.data ?? []) as SeatRow[])
  const legacyByProfile = groupLegacy((legacyRes.data ?? []) as LegacyRow[])
  for (const identity of identities) {
    result.set(identity.id, resolveIdentityChain({
      identity,
      seats: seatsByIdentity.get(identity.id) ?? [],
      legacy: identity.profile_id ? (legacyByProfile.get(identity.profile_id) ?? []) : [],
    }))
  }
  return result
}
