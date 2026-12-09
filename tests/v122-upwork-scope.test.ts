/**
 * V122 — manager acting-as scope on the Upwork followup and message routes.
 * Both must authorize exactly like reply: admin/owner org-wide, manager only
 * within the managed scope, rep only self; cross-org jobs 404 before scope.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as followupRoute } from '@/app/api/upwork/jobs/[id]/followup/route'
import { POST as messageRoute } from '@/app/api/upwork/jobs/[id]/message/route'

const mocks = vi.hoisted(() => ({
  createScoutStore: vi.fn(),
  getAuthContext: vi.fn(),
  getUpworkApplication: vi.fn(),
  logUpworkMessage: vi.fn(),
  updateUpworkJob: vi.fn(),
  createAssignedTask: vi.fn(),
  completeAssignedTask: vi.fn(),
  emitAction: vi.fn(),
  cancelAssignedTask: vi.fn(),
  notifyForEvent: vi.fn(),
}))

vi.mock('@/lib/store', () => ({ createScoutStore: mocks.createScoutStore }))
vi.mock('@/lib/auth/organization', () => ({ getAuthContext: mocks.getAuthContext }))
vi.mock('@/lib/tasks/assigned-tasks', () => ({
  createAssignedTask: mocks.createAssignedTask,
  completeAssignedTask: mocks.completeAssignedTask,
  cancelAssignedTask: mocks.cancelAssignedTask,
}))
vi.mock('@/lib/action-ledger', () => ({ emitAction: mocks.emitAction }))
vi.mock('@/lib/notifications/deliver', () => ({ notifyForEvent: mocks.notifyForEvent }))

const ORG = 'org-1'
const MANAGER = 'mgr-1'
const TEAMMATE = 'rep-teammate'
const OUTSIDER = 'rep-outside'

const auth = (over: Record<string, unknown> = {}) => ({
  repId: MANAGER, orgId: ORG, organizationRole: 'MANAGER',
  isOwner: false, isAdmin: false, isManager: true, ...over,
})
const job = (over: Record<string, unknown> = {}) => ({
  id: 'job-1', organizationId: ORG, ownerRepId: TEAMMATE, status: 'APPLIED',
  title: 'React maintenance', messages: [], ...over,
})
const application = { id: 'app-1', personProfileId: 'p-up', revenueIdentityId: 'ri-1' }

function storeDouble(j: Record<string, unknown>, scope: string[] | null) {
  return {
    getUpworkJob: vi.fn().mockResolvedValue(j),
    resolveUpworkRepScope: vi.fn().mockResolvedValue(scope),
    getUpworkApplication: mocks.getUpworkApplication,
    logUpworkMessage: mocks.logUpworkMessage,
    updateUpworkJob: mocks.updateUpworkJob,
    getSupabaseClient: vi.fn().mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({ eq: () => ({ in: () => ({ data: [], error: null }) }) }),
        }),
      }),
    }),
  }
}

const req = (path: string, body: Record<string, unknown>) =>
  new Request(`http://localhost/api/upwork/jobs/job-1/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
const params = Promise.resolve({ id: 'job-1' })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getUpworkApplication.mockResolvedValue(application)
  mocks.logUpworkMessage.mockResolvedValue({ id: 'msg-1' })
  mocks.updateUpworkJob.mockResolvedValue({})
})

describe('POST /api/upwork/jobs/[id]/followup — acting-as scope', () => {
  it('lets a manager log a follow-up for a managed teammate', async () => {
    const store = storeDouble(job(), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())
    const res = await followupRoute(req('followup', { text: 'Checking in.', repId: TEAMMATE }), { params })
    expect(res.status).toBe(200)
    expect(mocks.logUpworkMessage).toHaveBeenCalledWith(expect.objectContaining({ repId: TEAMMATE }))
  })

  it('refuses a manager acting for a rep outside the managed scope', async () => {
    const store = storeDouble(job(), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())
    const res = await followupRoute(req('followup', { text: 'Checking in.', repId: OUTSIDER }), { params })
    expect(res.status).toBe(403)
    expect(mocks.logUpworkMessage).not.toHaveBeenCalled()
  })

  it('refuses a plain rep acting for a teammate', async () => {
    const store = storeDouble(job(), ['rep-1'])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth({ repId: 'rep-1', isManager: false, organizationRole: 'MEMBER' }))
    const res = await followupRoute(req('followup', { text: 'Checking in.', repId: TEAMMATE }), { params })
    expect(res.status).toBe(403)
  })

  it('hides a cross-org job before resolving scope', async () => {
    const store = storeDouble(job({ organizationId: 'org-2' }), null)
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())
    const res = await followupRoute(req('followup', { text: 'Checking in.' }), { params })
    expect(res.status).toBe(404)
    expect(store.resolveUpworkRepScope).not.toHaveBeenCalled()
  })
})

describe('POST /api/upwork/jobs/[id]/message — acting-as scope', () => {
  it('lets a manager log a message for a managed teammate', async () => {
    const store = storeDouble(job(), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())
    const res = await messageRoute(req('message', { text: 'Note.', direction: 'outbound', repId: TEAMMATE }), { params })
    expect(res.status).toBe(200)
    expect(mocks.logUpworkMessage).toHaveBeenCalledWith(expect.objectContaining({ repId: TEAMMATE }))
  })

  it('refuses a plain rep acting for a teammate', async () => {
    const store = storeDouble(job(), ['rep-1'])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth({ repId: 'rep-1', isManager: false, organizationRole: 'MEMBER' }))
    const res = await messageRoute(req('message', { text: 'Note.', direction: 'outbound', repId: TEAMMATE }), { params })
    expect(res.status).toBe(403)
  })

  it('refuses a manager acting for a rep outside the managed scope', async () => {
    const store = storeDouble(job(), [MANAGER, TEAMMATE])
    mocks.createScoutStore.mockResolvedValue(store)
    mocks.getAuthContext.mockResolvedValue(auth())
    const res = await messageRoute(req('message', { text: 'Note.', direction: 'outbound', repId: OUTSIDER }), { params })
    expect(res.status).toBe(403)
  })
})
