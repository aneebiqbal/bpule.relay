/**
 * QA:RELAY — manager permissions on teammate Upwork jobs.
 *
 * One canonical scope decides read AND action authority:
 *   admin/owner → organization-wide (null)
 *   manager     → managed-team reps + self
 *   rep         → self only
 *
 * Managers may review and run lifecycle/proposal actions for managed teammates;
 * executing an application still requires the acting rep to be the job owner
 * (or an explicit acting-rep request within the manager's scope). Tenant
 * isolation (organization_id) is never relaxed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PATCH, DELETE } from '@/app/api/upwork/jobs/[id]/route'
import { POST as draftRoute } from '@/app/api/upwork/jobs/[id]/draft/route'
import { POST as applyRoute } from '@/app/api/upwork/jobs/[id]/apply/route'
import { canActOnUpworkJob } from '@/lib/upwork/scope'
import { SupabaseStore } from '@/lib/store/supabase-store'
import { createFakeSupabase } from './helpers/fake-supabase'
import type { AuthContext } from '@/lib/auth/organization'
import type { Rep, Organization, UpworkJob } from '@/lib/domain/types'

const mocks = vi.hoisted(() => ({
  createScoutStore: vi.fn(),
  getAuthContext: vi.fn(),
  emitAction: vi.fn(),
  notifyForEvent: vi.fn(),
  cancelAssignedTask: vi.fn(),
  createAssignedTask: vi.fn(),
  listAssignedProfiles: vi.fn(),
  listAssignedProfilesForRep: vi.fn(),
}))

vi.mock('@/lib/store', () => ({ createScoutStore: mocks.createScoutStore }))
vi.mock('@/lib/auth/organization', () => ({ getAuthContext: mocks.getAuthContext }))
vi.mock('@/lib/action-ledger', () => ({ emitAction: mocks.emitAction }))
vi.mock('@/lib/notifications/deliver', () => ({ notifyForEvent: mocks.notifyForEvent }))
vi.mock('@/lib/tasks/assigned-tasks', () => ({
  cancelAssignedTask: mocks.cancelAssignedTask,
  createAssignedTask: mocks.createAssignedTask,
}))
vi.mock('@/lib/profiles/assigned-profiles', () => ({
  assignedProfileName: (row: { profile: { label?: string | null; id: string } }) =>
    row.profile.label ?? row.profile.id,
  filterAssignedProfilesByChannel: (rows: unknown[]) => rows,
  listAssignedProfiles: mocks.listAssignedProfiles,
  listAssignedProfilesForRep: mocks.listAssignedProfilesForRep,
}))

const ORG = 'org-1'
const MANAGER = 'mgr-1'
const TEAMMATE = 'rep-teammate'
const ASSIGNMENT = {
  profile: { id: 'p-up' },
  channels: ['upwork'],
  assignedIdentityIds: ['ri-up'],
  assignmentIds: ['a-up'],
}

function auth(over: Partial<AuthContext> = {}): AuthContext {
  return {
    repId: MANAGER,
    orgId: ORG,
    orgName: 'Org A',
    organizationRole: 'MANAGER',
    teamMemberships: [],
    managedTeamIds: ['team-1'],
    memberTeamIds: [],
    capabilities: new Set<string>(),
    isOwner: false,
    isAdmin: false,
    isManager: true,
    isMember: true,
    ...over,
  }
}

function job(over: Partial<UpworkJob> = {}): UpworkJob {
  return {
    id: 'job-1',
    organizationId: ORG,
    ownerRepId: TEAMMATE,
    title: 'Teammate job',
    description: 'Job description',
    status: 'SAVED',
    score: 9,
    verdict: 'apply',
    ...over,
  } as unknown as UpworkJob
}

/** Store double; `scope` mirrors the resolver's manager/team/admin answer. */
function storeDouble(j: UpworkJob | null, scope: string[] | null, extra: Record<string, unknown> = {}) {
  return {
    getUpworkJob: vi.fn().mockResolvedValue(j),
    getUpworkApplication: vi.fn().mockResolvedValue(null),
    getSupabaseClient: vi.fn().mockReturnValue({}),
    resolveUpworkRepScope: vi.fn().mockResolvedValue(scope),
    updateUpworkJob: vi.fn().mockResolvedValue(undefined),
    deleteUpworkJob: vi.fn().mockResolvedValue(undefined),
    creditUpworkJobSaved: vi.fn().mockResolvedValue(undefined),
    createUpworkProposalVersion: vi.fn().mockResolvedValue({ id: 'ver-1' }),
    submitUpworkApplication: vi.fn().mockResolvedValue({ application: { id: 'app-1' }, created: true }),
    ...extra,
  }
}

function patchRequest(jobId: string, body: Record<string, unknown> = {}) {
  return new Request(`http://localhost/api/upwork/jobs/${jobId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function postRequest(path: string, jobId: string, body: Record<string, unknown> = {}) {
  return new Request(`http://localhost/api/upwork/jobs/${jobId}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proposalText: 'A tailored cover letter.', ...body }),
  })
}

const params = (id: string) => Promise.resolve({ id })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listAssignedProfiles.mockResolvedValue([ASSIGNMENT])
  mocks.listAssignedProfilesForRep.mockResolvedValue([ASSIGNMENT])
})

// ── Pure scope decision ─────────────────────────────────────────────────────

describe('canActOnUpworkJob — one scope rule', () => {
  it('lets an admin/owner act on any in-org job (null scope)', () => {
    expect(canActOnUpworkJob(null, TEAMMATE)).toBe(true)
  })

  it('lets a manager act on a managed teammate’s job', () => {
    expect(canActOnUpworkJob([MANAGER, TEAMMATE], TEAMMATE)).toBe(true)
  })

  it('blocks a manager from a rep outside the managed scope', () => {
    expect(canActOnUpworkJob([MANAGER, TEAMMATE], 'rep-other')).toBe(false)
  })

  it('limits a rep to their own job', () => {
    expect(canActOnUpworkJob(['rep-1'], 'rep-1')).toBe(true)
    expect(canActOnUpworkJob(['rep-1'], TEAMMATE)).toBe(false)
  })

  it('never treats a missing owner as in scope', () => {
    expect(canActOnUpworkJob([MANAGER], null)).toBe(false)
    expect(canActOnUpworkJob([MANAGER], undefined)).toBe(false)
  })
})

// ── PATCH / DELETE ──────────────────────────────────────────────────────────

describe('PATCH /api/upwork/jobs/[id]', () => {
  it('lets a manager move a managed teammate’s job and stores with the actor scope', async () => {
    const scope = [MANAGER, TEAMMATE]
    const store = storeDouble(job(), scope)
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())

    const res = await PATCH(patchRequest('job-1', { status: 'ARCHIVED' }), { params: params('job-1') })

    expect(res.status).toBe(200)
    expect(store.updateUpworkJob).toHaveBeenCalledWith('job-1', { status: 'ARCHIVED' }, scope)
  })

  it('lets an admin act org-wide (null scope)', async () => {
    const store = storeDouble(job(), null)
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth({ repId: 'admin-1', isAdmin: true, isOwner: true, organizationRole: 'OWNER', managedTeamIds: [] }))

    const res = await PATCH(patchRequest('job-1', { status: 'ARCHIVED' }), { params: params('job-1') })

    expect(res.status).toBe(200)
    expect(store.updateUpworkJob).toHaveBeenCalledWith('job-1', { status: 'ARCHIVED' }, null)
  })

  it('still rejects a rep acting on a teammate job', async () => {
    const store = storeDouble(job(), ['rep-1'])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth({ repId: 'rep-1', isManager: false, organizationRole: 'MEMBER', managedTeamIds: [] }))

    const res = await PATCH(patchRequest('job-1', { status: 'ARCHIVED' }), { params: params('job-1') })

    expect(res.status).toBe(403)
    expect(store.updateUpworkJob).not.toHaveBeenCalled()
  })

  it('returns 404 for a cross-org job before resolving scope', async () => {
    const store = storeDouble(job({ organizationId: 'org-2' }), null)
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())

    const res = await PATCH(patchRequest('job-1', { status: 'ARCHIVED' }), { params: params('job-1') })

    expect(res.status).toBe(404)
    expect(store.resolveUpworkRepScope).not.toHaveBeenCalled()
    expect(store.updateUpworkJob).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/upwork/jobs/[id]', () => {
  it('lets a manager delete a managed teammate’s untouched job', async () => {
    const store = storeDouble(job(), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())

    const res = await DELETE(patchRequest('job-1'), { params: params('job-1') })

    expect(res.status).toBe(200)
    expect(store.deleteUpworkJob).toHaveBeenCalledWith('job-1')
  })

  it('blocks a rep deleting a teammate job', async () => {
    const store = storeDouble(job(), ['rep-1'])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth({ repId: 'rep-1', isManager: false, organizationRole: 'MEMBER', managedTeamIds: [] }))

    const res = await DELETE(patchRequest('job-1'), { params: params('job-1') })

    expect(res.status).toBe(403)
    expect(store.deleteUpworkJob).not.toHaveBeenCalled()
  })
})

// ── Draft / generate ────────────────────────────────────────────────────────

describe('POST /api/upwork/jobs/[id]/draft', () => {
  it('lets a manager prepare a proposal on a teammate’s job', async () => {
    const store = storeDouble(job(), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())

    const res = await draftRoute(postRequest('draft', 'job-1'), { params: params('job-1') })

    expect(res.status).toBe(200)
    expect(store.createUpworkProposalVersion).toHaveBeenCalledWith(expect.objectContaining({
      jobId: 'job-1',
      repId: MANAGER,
      profileId: 'p-up',
    }))
  })

  it('lets a manager explicitly save for the owning teammate', async () => {
    const store = storeDouble(job(), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())

    const res = await draftRoute(postRequest('draft', 'job-1', { repId: TEAMMATE }), { params: params('job-1') })

    expect(res.status).toBe(200)
    expect(mocks.listAssignedProfilesForRep).toHaveBeenCalledWith(ORG, TEAMMATE)
    expect(store.createUpworkProposalVersion).toHaveBeenCalledWith(expect.objectContaining({
      repId: TEAMMATE,
    }))
  })

  it('blocks a rep drafting on a teammate job', async () => {
    const store = storeDouble(job(), ['rep-1'])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth({ repId: 'rep-1', isManager: false, organizationRole: 'MEMBER', managedTeamIds: [] }))

    const res = await draftRoute(postRequest('draft', 'job-1'), { params: params('job-1') })

    expect(res.status).toBe(403)
    expect(store.createUpworkProposalVersion).not.toHaveBeenCalled()
  })

  it('returns 404 for a cross-org job', async () => {
    const store = storeDouble(job({ organizationId: 'org-2' }), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())

    const res = await draftRoute(postRequest('draft', 'job-1'), { params: params('job-1') })

    expect(res.status).toBe(404)
    expect(store.createUpworkProposalVersion).not.toHaveBeenCalled()
  })
})

// ── Apply (execution) ───────────────────────────────────────────────────────

describe('POST /api/upwork/jobs/[id]/apply', () => {
  it('blocks a manager who has not explicitly acted for the owning rep', async () => {
    const store = storeDouble(job(), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())

    const res = await applyRoute(postRequest('apply', 'job-1'), { params: params('job-1') })

    expect(res.status).toBe(403)
    expect(store.submitUpworkApplication).not.toHaveBeenCalled()
  })

  it('lets a manager explicitly apply for the owning teammate inside scope', async () => {
    const store = storeDouble(job(), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())

    const res = await applyRoute(postRequest('apply', 'job-1', { repId: TEAMMATE }), { params: params('job-1') })

    expect(res.status).toBe(200)
    expect(store.submitUpworkApplication).toHaveBeenCalledWith(expect.objectContaining({
      jobId: 'job-1',
      repId: TEAMMATE,
      profileId: 'p-up',
    }))
  })

  it('does not let a manager apply for a managed rep who does not own the job', async () => {
    const store = storeDouble(job({ ownerRepId: 'rep-b' }), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())

    const res = await applyRoute(postRequest('apply', 'job-1', { repId: TEAMMATE }), { params: params('job-1') })

    expect(res.status).toBe(403)
    expect(store.submitUpworkApplication).not.toHaveBeenCalled()
  })

  it('keeps admin/owner on-behalf execution working', async () => {
    const store = storeDouble(job(), null, {
      getSupabaseClient: vi.fn().mockReturnValue({
        from: () => ({
          select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: TEAMMATE }, error: null }) }) }) }),
        }),
      }),
    })
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth({ repId: 'admin-1', isAdmin: true, isOwner: true, organizationRole: 'OWNER', managedTeamIds: [] }))

    const res = await applyRoute(postRequest('apply', 'job-1', { repId: TEAMMATE }), { params: params('job-1') })

    expect(res.status).toBe(200)
    expect(store.submitUpworkApplication).toHaveBeenCalledWith(expect.objectContaining({ repId: TEAMMATE }))
  })

  it('blocks a rep applying on a teammate job', async () => {
    const store = storeDouble(job(), ['rep-1'])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth({ repId: 'rep-1', isManager: false, organizationRole: 'MEMBER', managedTeamIds: [] }))

    const res = await applyRoute(postRequest('apply', 'job-1'), { params: params('job-1') })

    expect(res.status).toBe(403)
    expect(store.submitUpworkApplication).not.toHaveBeenCalled()
  })

  it('returns 404 for a cross-org job', async () => {
    const store = storeDouble(job({ organizationId: 'org-2' }), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())

    const res = await applyRoute(postRequest('apply', 'job-1', { repId: TEAMMATE }), { params: params('job-1') })

    expect(res.status).toBe(404)
    expect(store.submitUpworkApplication).not.toHaveBeenCalled()
  })
})

// ── Authoritative resolver ──────────────────────────────────────────────────

describe('ScoutStore.resolveUpworkRepScope — the one resolver', () => {
  const seed = () => createFakeSupabase({
    team_memberships: [
      { team_id: 'team-1', person_id: MANAGER, membership_role: 'MANAGER', active: true },
      { team_id: 'team-1', person_id: TEAMMATE, membership_role: 'MEMBER', active: true },
      { team_id: 'team-1', person_id: 'rep-inactive', membership_role: 'MEMBER', active: false },
    ],
    reps: [{ id: MANAGER, name: 'Manager' }, { id: TEAMMATE, name: 'Teammate' }],
  })

  it('returns the managed team plus self for a manager, excluding inactive members', async () => {
    mocks.getAuthContext.mockResolvedValue(auth())
    const store = new SupabaseStore(makeRep('manager'), seed().client as never, makeOrg())

    await expect(store.resolveUpworkRepScope()).resolves.toEqual([MANAGER, TEAMMATE])
  })

  it('returns org-wide (null) for an admin/owner', async () => {
    mocks.getAuthContext.mockResolvedValue(
      auth({ repId: 'admin-1', isAdmin: true, isOwner: true, organizationRole: 'OWNER', managedTeamIds: [] }),
    )
    const store = new SupabaseStore(makeRep('admin'), seed().client as never, makeOrg())

    await expect(store.resolveUpworkRepScope()).resolves.toBeNull()
  })

  it('returns only the rep for a plain member', async () => {
    mocks.getAuthContext.mockResolvedValue(
      auth({ repId: 'rep-1', isManager: false, organizationRole: 'MEMBER', managedTeamIds: [] }),
    )
    const store = new SupabaseStore(
      { ...makeRep(), id: 'rep-1' },
      seed().client as never,
      makeOrg(),
    )

    await expect(store.resolveUpworkRepScope()).resolves.toEqual(['rep-1'])
  })
})

// ── Store update ────────────────────────────────────────────────────────────

interface RecordedQuery {
  table: string
  filters: Array<{ op: string; field: string; value: unknown }>
  patch?: Record<string, unknown>
}

/** Minimal DbClient that records the final predicates of an awaited update. */
function recordingClient() {
  const queries: RecordedQuery[] = []
  const client = {
    from(table: string) {
      const query: RecordedQuery = { table, filters: [] }
      const builder: Record<string, unknown> = {
        update(patch: Record<string, unknown>) { query.patch = patch; return builder },
        select() { return builder },
        eq(field: string, value: unknown) { query.filters.push({ op: 'eq', field, value }); return builder },
        in(field: string, value: unknown[]) { query.filters.push({ op: 'in', field, value }); return builder },
        then(resolve: (value: { data: unknown[]; error: null }) => unknown) {
          queries.push(query)
          return resolve({ data: [{ id: 'job-1' }], error: null })
        },
      }
      return builder
    },
  }
  return { client, queries }
}

function makeRep(role: Rep['role'] = 'rep'): Rep {
  return { id: MANAGER, name: 'Manager', role, organizationId: ORG, createdAt: '2026-01-01T00:00:00.000Z', timezone: 'UTC' }
}

function makeOrg(): Organization {
  return { id: ORG, name: 'Org A', plan: 'active', billingCustomerId: null, timezone: 'UTC', workingDays: [1, 2, 3, 4, 5], holidays: [], createdAt: '2026-01-01T00:00:00.000Z' }
}

const filterFor = (query: RecordedQuery, field: string) => query.filters.filter((f) => f.field === field)

function jobUpdateQuery(queries: RecordedQuery[]): RecordedQuery {
  const query = queries.find((q) => q.table === 'upwork_jobs')
  if (!query) throw new Error('no upwork_jobs query recorded')
  return query
}

describe('SupabaseStore.updateUpworkJob — scope-aware, tenant-bound', () => {
  it('defaults to owner-only when no scope is supplied', async () => {
    const { client, queries } = recordingClient()
    const store = new SupabaseStore(makeRep(), client as never, makeOrg())
    await store.updateUpworkJob('job-1', { status: 'ARCHIVED' })

    const query = jobUpdateQuery(queries)
    expect(filterFor(query, 'owner_rep_id')).toEqual([{ op: 'eq', field: 'owner_rep_id', value: MANAGER }])
    expect(filterFor(query, 'organization_id')).toEqual([{ op: 'eq', field: 'organization_id', value: ORG }])
  })

  it('uses the supplied scope and keeps the tenant predicate', async () => {
    const { client, queries } = recordingClient()
    const store = new SupabaseStore(makeRep(), client as never, makeOrg())
    await store.updateUpworkJob('job-1', { status: 'ARCHIVED' }, [TEAMMATE])

    const query = jobUpdateQuery(queries)
    expect(filterFor(query, 'owner_rep_id')).toEqual([{ op: 'in', field: 'owner_rep_id', value: [TEAMMATE] }])
    expect(filterFor(query, 'organization_id')).toEqual([{ op: 'eq', field: 'organization_id', value: ORG }])
  })

  it('applies no owner predicate for an org-wide (null) scope', async () => {
    const { client, queries } = recordingClient()
    const store = new SupabaseStore(makeRep('admin'), client as never, makeOrg())
    await store.updateUpworkJob('job-1', { status: 'ARCHIVED' }, null)

    const query = jobUpdateQuery(queries)
    expect(filterFor(query, 'owner_rep_id')).toEqual([])
    expect(filterFor(query, 'organization_id')).toEqual([{ op: 'eq', field: 'organization_id', value: ORG }])
  })

  it('updates a teammate job in scope but refuses one outside it', async () => {
    const fake = createFakeSupabase({
      upwork_jobs: [
        { id: 'job-1', organization_id: ORG, owner_rep_id: TEAMMATE, status: 'SAVED' },
      ],
    })
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg())

    await store.updateUpworkJob('job-1', { status: 'ARCHIVED' }, [TEAMMATE])
    expect(fake.tables.upwork_jobs.find((j) => j.id === 'job-1')?.status).toBe('ARCHIVED')

    await expect(store.updateUpworkJob('job-1', { status: 'WON' }, ['rep-1']))
      .rejects.toThrow('Could not update this job.')
  })
})
