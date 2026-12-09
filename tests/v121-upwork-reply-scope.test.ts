/**
 * V121 — manager acting-as on the Upwork reply route.
 *
 * The reply route must authorize through the same canonical team scope as
 * generate/draft: admin/owner → org-wide, manager → managed reps, rep → self.
 * It previously allowed only admin/owner on-behalf and never checked the job
 * owner against the resolved scope, so a manager reviewing a teammate's
 * opportunity was refused (or, worse, the job-level scope was skipped).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as replyRoute } from '@/app/api/upwork/jobs/[id]/reply/route'

const mocks = vi.hoisted(() => ({
  createScoutStore: vi.fn(),
  getAuthContext: vi.fn(),
  getCurrentUser: vi.fn(),
  generate: vi.fn(),
  listAssignedProfiles: vi.fn(),
  listAssignedProfilesForRep: vi.fn(),
  getKnowledgeVersionBlock: vi.fn(),
}))

vi.mock('@/lib/store', () => ({ createScoutStore: mocks.createScoutStore }))
vi.mock('@/lib/auth/organization', () => ({ getAuthContext: mocks.getAuthContext }))
vi.mock('@/lib/auth/current', () => ({ getCurrentUser: mocks.getCurrentUser }))
vi.mock('@/lib/ai/runtime', () => ({
  generate: mocks.generate,
}))
vi.mock('@/lib/profiles/assigned-profiles', () => ({
  filterAssignedProfilesByChannel: (rows: unknown[]) => rows,
  assignedProfileName: (row: { profile: { label?: string | null; id: string } }) =>
    row.profile.label ?? row.profile.id,
  listAssignedProfiles: mocks.listAssignedProfiles,
  listAssignedProfilesForRep: mocks.listAssignedProfilesForRep,
}))
vi.mock('@/lib/knowledge/service', () => ({ getKnowledgeVersionBlock: mocks.getKnowledgeVersionBlock }))

const ORG = 'org-1'
const MANAGER = 'mgr-1'
const TEAMMATE = 'rep-teammate'
const OUTSIDER = 'rep-outside'
const ASSIGNMENT = {
  profile: { id: 'p-up', label: 'Upwork identity' },
  channels: ['upwork'],
  assignedIdentityIds: ['ri-up'],
  assignmentIds: ['a-up'],
}

function auth(over: Record<string, unknown> = {}) {
  return {
    repId: MANAGER,
    orgId: ORG,
    orgName: 'Org A',
    organizationRole: 'MANAGER',
    isOwner: false,
    isAdmin: false,
    isManager: true,
    ...over,
  }
}

function job(over: Record<string, unknown> = {}) {
  return {
    id: 'job-1',
    organizationId: ORG,
    ownerRepId: TEAMMATE,
    clientName: 'Client A',
    title: 'React maintenance',
    description: 'Maintain a React app.',
    requiredSkills: ['React'],
    tags: [],
    screeningQuestions: [],
    applicationRequirements: [],
    messages: [],
    budgetMin: null,
    budgetMax: null,
    hourlyRateMin: null,
    hourlyRateMax: null,
    duration: null,
    weeklyHours: null,
    ...over,
  }
}

function storeDouble(j: Record<string, unknown>, scope: string[] | null, extra: Record<string, unknown> = {}) {
  return {
    getUpworkJob: vi.fn().mockResolvedValue(j),
    getSupabaseClient: vi.fn().mockReturnValue({}),
    resolveUpworkRepScope: vi.fn().mockResolvedValue(scope),
    getVoiceProfile: vi.fn().mockResolvedValue(null),
    getProfileEvidence: vi.fn().mockResolvedValue({
      proofCards: [],
      proofItems: [],
      portfolioProjects: [],
      experience: [],
      reviews: [],
      claims: [],
    }),
    ...extra,
  }
}

function replyRequest(jobId: string, body: Record<string, unknown> = {}) {
  return new Request(`http://localhost/api/upwork/jobs/${jobId}/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientMessage: 'Can you share your rate and availability?', ...body }),
  })
}

const params = (id: string) => Promise.resolve({ id })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listAssignedProfiles.mockResolvedValue([ASSIGNMENT])
  mocks.listAssignedProfilesForRep.mockResolvedValue([ASSIGNMENT])
  mocks.getKnowledgeVersionBlock.mockResolvedValue(null)
  mocks.generate.mockResolvedValue({
    data: { reply: 'I can start this week; my rate depends on scope.', self_check_passed: true, self_check_note: 'specific' },
    trace: {},
  })
})

describe('POST /api/upwork/jobs/[id]/reply — acting-as scope', () => {
  it('lets a manager reply inside their managed scope for the owning teammate', async () => {
    const store = storeDouble(job(), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())
    mocks.getCurrentUser.mockResolvedValue({ rep: { id: MANAGER } })

    const res = await replyRoute(replyRequest('job-1', { repId: TEAMMATE }), { params: params('job-1') })

    expect(res.status).toBe(200)
    expect(mocks.listAssignedProfilesForRep).toHaveBeenCalledWith(ORG, TEAMMATE)
    expect(mocks.generate).toHaveBeenCalledTimes(1)
  })

  it('refuses a manager acting for a rep outside the managed scope', async () => {
    const store = storeDouble(job(), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())
    mocks.getCurrentUser.mockResolvedValue({ rep: { id: MANAGER } })

    const res = await replyRoute(replyRequest('job-1', { repId: OUTSIDER }), { params: params('job-1') })

    expect(res.status).toBe(403)
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('refuses a plain rep acting for a teammate', async () => {
    const store = storeDouble(job(), ['rep-1'])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth({ repId: 'rep-1', isManager: false, organizationRole: 'MEMBER' }))
    mocks.getCurrentUser.mockResolvedValue({ rep: { id: 'rep-1' } })

    const res = await replyRoute(replyRequest('job-1', { repId: TEAMMATE }), { params: params('job-1') })

    expect(res.status).toBe(403)
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('refuses a manager reaching a job owned by a rep outside their scope', async () => {
    const store = storeDouble(job({ ownerRepId: OUTSIDER }), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())
    mocks.getCurrentUser.mockResolvedValue({ rep: { id: MANAGER } })

    const res = await replyRoute(replyRequest('job-1'), { params: params('job-1') })

    expect(res.status).toBe(403)
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('hides a cross-org job before resolving any scope', async () => {
    const store = storeDouble(job({ organizationId: 'org-2' }), null)
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())

    const res = await replyRoute(replyRequest('job-1'), { params: params('job-1') })

    expect(res.status).toBe(404)
    expect(store.resolveUpworkRepScope).not.toHaveBeenCalled()
  })

  it('keeps admin/owner on-behalf working, bound to the caller organization', async () => {
    const store = storeDouble(job(), null, {
      getSupabaseClient: vi.fn().mockReturnValue({
        from: () => ({
          select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: TEAMMATE }, error: null }) }) }) }),
        }),
      }),
    })
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth({ repId: 'admin-1', isAdmin: true, isOwner: true, organizationRole: 'OWNER' }))
    mocks.getCurrentUser.mockResolvedValue({ rep: { id: 'admin-1' } })

    const res = await replyRoute(replyRequest('job-1', { repId: TEAMMATE }), { params: params('job-1') })

    expect(res.status).toBe(200)
    expect(mocks.listAssignedProfilesForRep).toHaveBeenCalledWith(ORG, TEAMMATE)
  })

  it('rejects an anonymous caller', async () => {
    mocks.createScoutStore.mockResolvedValue(storeDouble(job(), null))
    mocks.getCurrentUser.mockResolvedValue(null)

    const res = await replyRoute(replyRequest('job-1'), { params: params('job-1') })

    expect(res.status).toBe(401)
    expect(mocks.generate).not.toHaveBeenCalled()
  })
})
