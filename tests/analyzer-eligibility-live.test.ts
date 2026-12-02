/**
 * Analyzer eligibility against the disposable PostgreSQL, with real RLS clients.
 *
 * The Analyzer's selector and `/api/prospect/analyze` must accept exactly the
 * same profiles. This suite asserts that contract on the live schema:
 *   - an OWNER is offered the organization's profiles that carry a channel
 *     identity;
 *   - a MEMBER is offered only their canonical executable scope;
 *   - every profile the selector offers is one `resolveAnalysisSender` accepts,
 *     and a profile outside the scope is refused.
 *
 * The fixture is a disposable profile + identity + seat created for the run and
 * removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, dbClientFor, serviceDbClient } from '@/lib/db/client'
import {
  analysisEligibility,
  listAnalysisEligibleProfiles,
} from '@/lib/profiles/analysis-eligibility'
import { listExecutableIdentitiesForRep } from '@/lib/coverage/access'
import { filterAssignedProfilesByChannel } from '@/lib/profiles/assigned-profiles'
import { resolveAnalysisSender } from '@/lib/prospect/sender-selection'
import { loadSenderProfiles, routeLead } from '@/lib/relay/routing-context'
import type { AuthContext } from '@/lib/auth/organization'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const ORG = '11111111-1111-1111-1111-111111111111'
const OWNER_AUTH = '4803f9c8-48ef-4f9f-9ef3-c0a59c6414c6' // Aneeb, OWNER
const OWNER_REP = 'aaaaaaaa-0000-0000-0000-000000000001'
const REP_AUTH = '02b2d1bc-346c-469c-86cd-a200e6b74a43' // Dawood, MEMBER
const REP = 'ec4f844d-24ca-4fb5-ae4f-4138244abace'
const LIVE_PROFILE_FIZZA_LINKEDIN = 'fec8abf0-7fb5-4999-87ea-fee805cc8c12'
const LIVE_PROFILE_HASSAN_LINKEDIN = 'f67c1ba3-69bd-43a4-8410-7b35e0b79d44'

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const PROFILE = 'e5e5e5e5-0000-4000-8000-000000000001'
const IDENTITY = 'e5e5e5e5-0000-4000-8000-000000000002'
const ASSIGNMENT = 'e5e5e5e5-0000-4000-8000-000000000003'
const SEAT = 'e5e5e5e5-0000-4000-8000-000000000004'
const REACT_PROFILE = 'e5e5e5e5-0000-4000-8000-000000000005'
const REACT_IDENTITY = 'e5e5e5e5-0000-4000-8000-000000000006'
const PYTHON_PROFILE = 'e5e5e5e5-0000-4000-8000-000000000007'
const PYTHON_IDENTITY = 'e5e5e5e5-0000-4000-8000-000000000008'
// Pagination fixture: more eligible profiles and channel identities than the
// old hard limit, so truncation is observable. One active identity per person
// per channel (ri_one_active_person_channel_idx), so each profile is a person.
const PAGE_PROFILE_COUNT = 505
const pageProfileId = (i: number) => `e6e6e6e6-0000-4000-8000-${String(i + 1).padStart(12, '0')}`
const pageIdentityId = (i: number) => `e7e7e7e7-0000-4000-8000-${String(i + 1).padStart(12, '0')}`

function ctx(repId: string, owner: boolean): AuthContext {
  return {
    repId,
    orgId: ORG,
    orgName: 'bpulse',
    organizationRole: owner ? 'OWNER' : 'MEMBER',
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set(owner ? ['MANAGE_REVENUE_IDENTITIES'] : ['VIEW_OWN_WORK', 'EXECUTE_OWN_WORK']),
    isOwner: owner,
    isAdmin: owner,
    isManager: false,
    isMember: !owner,
  }
}

/** Minimal raw-row → Profile mapping for the fields the loader reads. */
function toProfile(row: Record<string, unknown>) {
  return {
    id: row.id as string,
    organizationId: row.organization_id as string,
    platform: row.platform as 'linkedin' | 'upwork',
    archivedAt: (row.archived_at as string | null) ?? null,
  } as never
}

/** A store over any DbClient, so the loader runs its real query path. */
function storeOver(client: ReturnType<typeof serviceDbClient>) {
  return {
    getSupabaseClient: () => client,
    listProfilesByIds: async (ids: string[]) => {
      const { data } = await client.from('profiles').select('*').eq('organization_id', ORG).in('id', ids)
      return ((data ?? []) as Array<Record<string, unknown>>).map(toProfile)
    },
    listAllProfiles: async () => {
      const { data } = await client.from('profiles').select('*').eq('organization_id', ORG)
      return ((data ?? []) as Array<Record<string, unknown>>).map(toProfile)
    },
  }
}

let service: ReturnType<typeof serviceDbClient>

beforeAll(async () => {
  service = serviceDbClient()
  const { error } = await service.from('profiles').insert({
    id: PROFILE,
    organization_id: ORG,
    rep_id: REP,
    platform: 'linkedin',
    label: `Analyzer eligibility ${RUN}`,
    display_name: `Analyzer eligibility ${RUN}`,
  })
  if (error) throw new Error(`fixture profile: ${error.message}`)
  const { error: identityError } = await service.from('revenue_identities').insert({
    id: IDENTITY,
    organization_id: ORG,
    slug: `analyzer-eligibility-${RUN}`,
    identity_name: `Analyzer eligibility ${RUN}`,
    channel: 'linkedin',
    profile_id: PROFILE,
    status: 'active',
  })
  if (identityError) throw new Error(`fixture identity: ${identityError.message}`)
  const { error: assignmentError } = await service.from('identity_assignments').insert({
    id: ASSIGNMENT,
    organization_id: ORG,
    revenue_identity_id: IDENTITY,
    rep_id: REP,
    assigned_by: OWNER_REP,
  })
  if (assignmentError) throw new Error(`fixture assignment: ${assignmentError.message}`)
  const { error: seatError } = await service.from('profile_coverage').insert({
    id: SEAT,
    organization_id: ORG,
    profile_id: PROFILE,
    rep_id: REP,
    role: 'PRIMARY',
    priority: 1,
    active: true,
    created_by: OWNER_REP,
  })
  if (seatError) throw new Error(`fixture seat: ${seatError.message}`)

  // Two senders with deliberately different knowledge, so a profile-specific
  // match score is observable without any AI provider.
  for (const [pid, iid, label, skills] of [
    [REACT_PROFILE, REACT_IDENTITY, 'React sender', ['React', 'Node.js', 'PostgreSQL']],
    [PYTHON_PROFILE, PYTHON_IDENTITY, 'Python sender', ['Python', 'Django', 'AWS']],
  ] as const) {
    const { error: pError } = await service.from('profiles').insert({
      id: pid,
      organization_id: ORG,
      rep_id: OWNER_REP,
      platform: 'linkedin',
      label,
      display_name: label,
      primary_skills: skills,
    })
    if (pError) throw new Error(`fixture sender profile: ${pError.message}`)
    const { error: iError } = await service.from('revenue_identities').insert({
      id: iid,
      organization_id: ORG,
      slug: `analyzer sender ${label}`,
      identity_name: label,
      channel: 'linkedin',
      profile_id: pid,
      status: 'active',
    })
    if (iError) throw new Error(`fixture sender identity: ${iError.message}`)
  }

  // 505 eligible profiles, each with one channel identity — past both the
  // 200-id profile chunk and the old 500-identity cap.
  for (let i = 0; i < PAGE_PROFILE_COUNT; i += 1) {
    const pid = pageProfileId(i)
    const { error: pError } = await service.from('profiles').insert({
      id: pid,
      organization_id: ORG,
      rep_id: OWNER_REP,
      platform: 'linkedin',
      label: `Pagination sender ${i}`,
      display_name: `Pagination sender ${i}`,
      person_id: pid,
    })
    if (pError) throw new Error(`fixture pagination profile: ${pError.message}`)
    const { error: iError } = await service.from('revenue_identities').insert({
      id: pageIdentityId(i),
      organization_id: ORG,
      slug: `pagination-${i}`,
      identity_name: `Pagination identity ${i}`,
      channel: 'linkedin',
      profile_id: pid,
      status: 'active',
    })
    if (iError) throw new Error(`fixture pagination identity: ${iError.message}`)
  }
})

afterAll(async () => {
  await service.from('profile_coverage').delete().eq('id', SEAT)
  await service.from('identity_assignments').delete().eq('id', ASSIGNMENT)
  await service
    .from('revenue_identities')
    .delete()
    .in('id', [IDENTITY, REACT_IDENTITY, PYTHON_IDENTITY])
  await service
    .from('revenue_identities')
    .delete()
    .in('id', Array.from({ length: PAGE_PROFILE_COUNT }, (_, i) => pageIdentityId(i)))
  await service
    .from('profiles')
    .delete()
    .in('id', [PROFILE, REACT_PROFILE, PYTHON_PROFILE, ...Array.from({ length: PAGE_PROFILE_COUNT }, (_, i) => pageProfileId(i))])
  await closeDbPool()
})

describeLive('Analyzer eligibility (live PostgreSQL, RLS clients)', () => {
  it('an OWNER is eligible for the organization profiles that carry a channel identity', async () => {
    const client = dbClientFor(OWNER_AUTH)
    const eligibility = await analysisEligibility(client, ctx(OWNER_REP, true))
    expect(eligibility.scope).toBe('org')
    expect(eligibility.profileIds).toBeNull()

    const offeredIds = filterAssignedProfilesByChannel(
      await listAnalysisEligibleProfiles(storeOver(client) as never, ctx(OWNER_REP, true), eligibility),
      'linkedin',
    ).map((row) => row.profile.id)

    expect(offeredIds).toContain(LIVE_PROFILE_HASSAN_LINKEDIN)
    expect(offeredIds).toContain(PROFILE)
    // Fizza's LinkedIn row has no revenue identity, so it is not a sender.
    expect(offeredIds).not.toContain(LIVE_PROFILE_FIZZA_LINKEDIN)
  })

  it('a MEMBER is eligible only for their canonical executable scope', async () => {
    const client = dbClientFor(REP_AUTH)
    const eligibility = await analysisEligibility(client, ctx(REP, false))
    expect(eligibility.scope).toBe('assigned')
    expect(eligibility.profileIds).toContain(PROFILE)
    // Hassan's profiles are held by another rep: never offered.
    expect(eligibility.profileIds).not.toContain(LIVE_PROFILE_HASSAN_LINKEDIN)
    expect(eligibility.profileIds).not.toContain(LIVE_PROFILE_FIZZA_LINKEDIN)
  })

  it('the selector set and the analyze candidate set are the same set', async () => {
    const eligibility = await analysisEligibility(service, ctx(REP, false))
    const offered = filterAssignedProfilesByChannel(
      await listAnalysisEligibleProfiles(storeOver(service) as never, ctx(REP, false), eligibility),
      'linkedin',
    )
    const offeredIds = offered.map((row) => row.profile.id)
    expect(offeredIds).toEqual([PROFILE])

    const candidates = offered.map((row) => ({
      profileId: row.profile.id,
      platform: row.profile.platform,
      identities: row.identities,
    }))
    const accepted = resolveAnalysisSender({
      requestedProfileId: PROFILE,
      requestedIdentityId: offered[0].identities[0].id,
      candidates,
    })
    expect(accepted.error).toBeNull()
    expect(accepted.sender?.profileId).toBe(PROFILE)

    // A profile the selector does not offer is refused, not silently replaced.
    const refused = resolveAnalysisSender({
      requestedProfileId: LIVE_PROFILE_HASSAN_LINKEDIN,
      requestedIdentityId: null,
      candidates,
    })
    expect(refused.error).toBe('PROFILE_NOT_ACCESSIBLE')
  })

  it('sender match scores are computed from each profile’s own knowledge', async () => {
    // Org scope: null means every org profile is eligible for the owner.
    const senders = await loadSenderProfiles(service, ORG, OWNER_REP, null)
    const byId = new Map(senders.map((sender) => [sender.id, sender]))
    expect(byId.get(REACT_PROFILE)?.skills.map((s) => s.toLowerCase())).toContain('react')
    expect(byId.get(PYTHON_PROFILE)?.skills.map((s) => s.toLowerCase())).toContain('python')

    const routed = routeLead(
      { company: 'Northwind Retail', contactTitle: 'React', rawInput: 'Rebuilding on React and Node.js' },
      null,
      senders,
      'linkedin',
    )
    const react = routed.rankings.find((row) => row.senderId === REACT_PROFILE) ?? null
    const python = routed.rankings.find((row) => row.senderId === PYTHON_PROFILE) ?? null
    expect(react).not.toBeNull()
    expect(python).not.toBeNull()
    expect(react!.profileMatch).toBeGreaterThan(python!.profileMatch)
    // Both are organization profiles, so the owner may analyse with either.
    expect(react!.accessibleToRep).toBe(true)
    expect(python!.accessibleToRep).toBe(true)
  })

  it('analysis permission does not grant sending permission', async () => {
    // The owner may ANALYSE with an organization profile they hold no seat on.
    const eligibility = await analysisEligibility(service, ctx(OWNER_REP, true))
    const analysable = await listAnalysisEligibleProfiles(storeOver(service) as never, ctx(OWNER_REP, true), eligibility)
    expect(analysable.map((row) => row.profile.id)).toContain(LIVE_PROFILE_HASSAN_LINKEDIN)

    // The same owner has no executable seat on it, so it is not a sending
    // account: the canonical execution scope excludes it.
    const today = new Date().toISOString().slice(0, 10)
    const sending = await listExecutableIdentitiesForRep(service, ORG, OWNER_REP, today)
    const sendingProfileIds = new Set(sending.map((row) => row.profileId).filter(Boolean))
    expect(sendingProfileIds.has(LIVE_PROFILE_HASSAN_LINKEDIN)).toBe(false)
  })

  it('discovers every eligible profile and identity beyond the old 500 cap', async () => {
    const eligibility = await analysisEligibility(service, ctx(OWNER_REP, true))
    const offered = await listAnalysisEligibleProfiles(storeOver(service) as never, ctx(OWNER_REP, true), eligibility)
    const offeredIds = offered.map((row) => row.profile.id)
    // Every one of the 505 fixture profiles is offered, each with its identity.
    for (let i = 0; i < PAGE_PROFILE_COUNT; i += 1) {
      expect(offeredIds).toContain(pageProfileId(i))
    }
    const totalIdentities = offered.reduce((sum, row) => sum + row.identities.length, 0)
    expect(totalIdentities).toBeGreaterThanOrEqual(PAGE_PROFILE_COUNT)
  })
})
