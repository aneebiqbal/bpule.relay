import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * V14.1 — the Overview "Log Sent" path (/api/leads/[id]/contact) must run the
 * same recipient-identity gate as the Conversation send path. Before this, a
 * rep could log a greeting naming the wrong person through the Overview
 * composer, which is the V13.4 defect class the guard exists to prevent.
 */

const { createScoutStoreMock, assessSentMessageMock } = vi.hoisted(() => ({
  createScoutStoreMock: vi.fn(),
  assessSentMessageMock: vi.fn(),
}))

vi.mock('@/lib/store', () => ({ createScoutStore: createScoutStoreMock }))
vi.mock('@/lib/conversation/service', () => ({ assessSentMessage: assessSentMessageMock }))

const LEAD_ID = 'lead-1'

function makeLead() {
  return {
    id: LEAD_ID,
    organizationId: 'org-test',
    ownerRepId: 'rep-1',
    company: 'Acme',
    companyKey: 'acme',
    contactName: 'Sarah',
    contactTitle: 'CTO',
    status: 'new',
    tags: [],
    messages: [],
    outcomes: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

async function postContact(payload: Record<string, unknown>) {
  const { POST } = await import('@/app/api/leads/[id]/contact/route')
  const req = new Request(`http://localhost/api/leads/${LEAD_ID}/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const res = await POST(req, { params: Promise.resolve({ id: LEAD_ID }) })
  return { res, data: await res.json() }
}

describe('POST /api/leads/[id]/contact — recipient identity gate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createScoutStoreMock.mockReset()
    assessSentMessageMock.mockReset()
  })

  it('blocks a send the conversation gate flags as a wrong-recipient greeting', async () => {
    assessSentMessageMock.mockResolvedValue({
      classification: 'FABRICATED',
      blocked: true,
      reasons: ['Greeting does not name the recipient Sarah'],
    })
    const markContacted = vi.fn()
    createScoutStoreMock.mockResolvedValue({
      getLead: vi.fn().mockResolvedValue(makeLead()),
      markContacted,
      logEditLearning: vi.fn(),
      addSalesMemory: vi.fn(),
      emitRelayEvent: vi.fn(),
    })

    const { res, data } = await postContact({ sentText: 'Hi Dawood, quick note.', type: 'dm' })

    expect(res.status).toBe(422)
    expect(data.classification).toBe('FABRICATED')
    expect(markContacted).not.toHaveBeenCalled()
  })

  it('allows a clean send through to markContacted', async () => {
    assessSentMessageMock.mockResolvedValue({ classification: 'SALES_READY', blocked: false, reasons: [] })
    const markContacted = vi.fn().mockResolvedValue({
      allowed: true, todaySends: 1, limit: 30, messageId: 'msg-1', idempotent: false,
    })
    createScoutStoreMock.mockResolvedValue({
      getLead: vi.fn().mockResolvedValue(makeLead()),
      markContacted,
      logEditLearning: vi.fn(),
      addSalesMemory: vi.fn(),
      emitRelayEvent: vi.fn(),
    })

    const { res } = await postContact({ sentText: 'Hi Sarah, quick note.', type: 'dm' })

    expect(res.status).toBe(200)
    expect(markContacted).toHaveBeenCalledTimes(1)
  })
})
