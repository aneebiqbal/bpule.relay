import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'
import type { Profile } from '@/lib/domain/types'
import { normalizeChannel } from '@/lib/profiles/channel'
import { listExecutableIdentitiesForRep } from '@/lib/coverage/access'
import { currentInstant, orgDate } from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import type { AssignedProfile } from '@/lib/profiles/assigned-profiles'

/**
 * The ONE eligibility contract for the Analyzer.
 *
 * The Analyzer's sender list (`/api/profiles?assigned=1`) and the analysis
 * endpoint (`/api/prospect/analyze`) must offer exactly the same profiles. They
 * used to disagree: the sender-ranking panel listed every active profile in the
 * organization while the endpoint only accepted profiles assigned to the actor,
 * so a rep who picked a profile they were authorized to see was answered with
 * "That profile is not available to you".
 *
 * Rules (server-authoritative, organization is a hard boundary):
 *   OWNER / ADMIN → every active profile in the organization.
 *   MANAGER       → the profiles they are actually permitted to work (their
 *                   canonical executable scope). A manager is never handed an
 *                   organization profile they hold no seat on.
 *   REP / MEMBER  → the same canonical executable scope (owned, operator,
 *                   coverage).
 *
 * Analyzing with a profile is deliberately separate from sending with it: this
 * set governs which profile's knowledge an analysis may use, never message
 * submission or proposal rights.
 */

/** The store surface this module needs; `ScoutStore` satisfies it structurally. */
export interface AnalysisProfileStore {
  getSupabaseClient(): DbClient
  listProfilesByIds(ids: string[]): Promise<Profile[]>
  listAllProfiles(): Promise<Profile[]>
}

export interface AnalysisEligibility {
  scope: 'org' | 'assigned'
  /** Exact profile allow-list; `null` means every active profile in the org. */
  profileIds: string[] | null
  /**
   * Revenue identity ids the actor may attribute an analysis to. `null` means
   * "any active identity on an eligible profile" (org scope).
   */
  identityIds: string[] | null
}

function unique(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))]
}

const PROFILE_CHUNK_SIZE = 200
const IDENTITY_PAGE_SIZE = 500

/**
 * Every active channel identity on `profileIds`, paged to completion.
 *
 * A hard `.limit()` silently dropped senders from a large organization: the
 * Analyzer offered a profile the endpoint then could not resolve, which is the
 * same class of bug as the eligibility mismatch. Paging keeps the contract
 * "everything the scope allows is offered" true at any org size.
 */
async function listIdentitiesForProfiles(
  client: DbClient,
  orgId: string,
  profileIds: string[],
): Promise<Array<{ id: string; profile_id: string | null; channel: string; status: string }>> {
  const rows: Array<{ id: string; profile_id: string | null; channel: string; status: string }> = []
  for (let start = 0; start < profileIds.length; start += PROFILE_CHUNK_SIZE) {
    const chunk = profileIds.slice(start, start + PROFILE_CHUNK_SIZE)
    for (let offset = 0; ; offset += IDENTITY_PAGE_SIZE) {
      const { data, error } = await client
        .from('revenue_identities')
        .select('id, profile_id, channel, status')
        .eq('organization_id', orgId)
        .in('profile_id', chunk)
        .order('id', { ascending: true })
        .range(offset, offset + IDENTITY_PAGE_SIZE - 1)
      if (error) throw error
      const page = (data ?? []) as typeof rows
      rows.push(...page)
      if (page.length < IDENTITY_PAGE_SIZE) break
    }
  }
  return rows
}

export async function analysisEligibility(client: DbClient, auth: AuthContext): Promise<AnalysisEligibility> {
  if (auth.isOwner || auth.isAdmin) {
    return { scope: 'org', profileIds: null, identityIds: null }
  }

  // Managers and reps share the canonical executable scope: a profile is
  // analyzable only when the actor actually holds a seat on it.
  const policy = await loadOperatingPolicy(auth.orgId, client)
  const businessDate = orgDate(currentInstant(), policy.timezone, policy.dailyResetTime)
  const executable = await listExecutableIdentitiesForRep(client, auth.orgId, auth.repId, businessDate)
  return {
    scope: 'assigned',
    profileIds: unique(executable.map((row) => row.profileId)),
    identityIds: unique(executable.map((row) => row.id)),
  }
}

/** True when `profileId` is one this actor may analyze with. */
export function isAnalysisEligibleProfile(eligibility: AnalysisEligibility, profileId: string | null | undefined): boolean {
  if (!profileId) return false
  if (eligibility.profileIds === null) return true
  return eligibility.profileIds.includes(profileId)
}

/**
 * The eligible profiles, each carrying the revenue identities the actor may
 * attribute the analysis to. This is the single loader behind both the Analyzer
 * selector and the analysis endpoint.
 */
export async function listAnalysisEligibleProfiles(
  store: AnalysisProfileStore,
  auth: AuthContext,
  eligibility: Promise<AnalysisEligibility> | AnalysisEligibility = analysisEligibility(store.getSupabaseClient(), auth),
): Promise<AssignedProfile[]> {
  const client = store.getSupabaseClient()
  const resolved = await eligibility

  let profiles: Profile[] = []
  if (resolved.profileIds === null) {
    profiles = await store.listAllProfiles()
  } else {
    // Chunked so a large allow-list never becomes one enormous `IN (...)`.
    for (let start = 0; start < resolved.profileIds.length; start += PROFILE_CHUNK_SIZE) {
      const chunk = resolved.profileIds.slice(start, start + PROFILE_CHUNK_SIZE)
      profiles.push(...(await store.listProfilesByIds(chunk)))
    }
  }
  // An archived profile is never an analysis sender, whatever the scope says.
  profiles = profiles.filter((profile) => !profile.archivedAt)

  if (profiles.length === 0) return []

  const identityRows = await listIdentitiesForProfiles(
    client,
    auth.orgId,
    profiles.map((profile) => profile.id),
  )

  const allowedIdentityIds = resolved.identityIds === null ? null : new Set(resolved.identityIds)
  const identitiesByProfile = new Map<string, AssignedProfile['identities']>()
  for (const row of identityRows) {
    if (!row.profile_id || row.status === 'archived') continue
    if (allowedIdentityIds && !allowedIdentityIds.has(row.id)) continue
    const channelOfIdentity = normalizeChannel(row.channel)
    const list = identitiesByProfile.get(row.profile_id) ?? []
    list.push({ id: row.id, channel: channelOfIdentity })
    identitiesByProfile.set(row.profile_id, list)
  }

  return profiles.flatMap((profile) => {
    const identities = identitiesByProfile.get(profile.id) ?? []
    if (identities.length === 0) return []
    const channels = [...new Set(identities.map((identity) => identity.channel))]
    return [
      {
        profile,
        channels,
        assignedIdentityIds: identities.map((identity) => identity.id),
        assignmentIds: identities.map((identity) => identity.id),
        identities,
      },
    ]
  })
}
