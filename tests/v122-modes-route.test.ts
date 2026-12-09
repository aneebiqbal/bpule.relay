/**
 * V12.2 — draft route suppression safety for the objective/mode selector.
 *
 * A rep-selected objective/mode must never override an opt-out, a closed lead
 * or a decline. The route's permission gate runs before any generation, so an
 * opted-out lead returns a generation_block and never a draft. Deterministic:
 * the store is mocked, no AI call is made.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const { createScoutStoreMock } = vi.hoisted(() => ({ createScoutStoreMock: vi.fn() }))

vi.mock('@/lib/store', () => ({ createScoutStore: createScoutStoreMock }))

const LEAD_ID = 'lead-1'

function makeLead(overrides: Record<string, unknown> = {}) {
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
    ...overrides,
  }
}

async function postDraft(payload: Record<string, unknown>) {
  const { POST } = await import('@/app/api/leads/[id]/draft/route')
  const req = new Request(`http://localhost/api/leads/${LEAD_ID}/draft`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const res = await POST(req, { params: Promise.resolve({ id: LEAD_ID }) })
  const events = (await res.text())
    .split('\n\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)) as { type?: string; block?: { kind?: string } })
  return { res, events }
}

describe('POST /api/leads/[id]/draft — mode/objective suppression safety', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createScoutStoreMock.mockReset()
  })

  it('an opted-out (do-not-contact) lead is blocked even with a commercial objective and Marketing mode', async () => {
    createScoutStoreMock.mockResolvedValue({
      getLead: vi.fn().mockResolvedValue(makeLead({ status: 'dead' })),
    })

    const { events } = await postDraft({ type: 'dm', objective: 'service_opportunity', mode: 'commercial' })
    const block = events.find((e) => e.type === 'generation_block')
    expect(block?.block?.kind).toBe('permission_sending')
    expect(events.some((e) => e.type === 'draft')).toBe(false)
  })

  it('an explicit opt-out in the thread is blocked even with a commercial objective and Marketing mode', async () => {
    createScoutStoreMock.mockResolvedValue({
      getLead: vi.fn().mockResolvedValue(makeLead({
        messages: [{
          id: 'm1',
          organizationId: 'org-test',
          leadId: LEAD_ID,
          repId: null,
          type: 'reply',
          direction: 'inbound',
          threadStatus: 'VERIFIED',
          sentText: 'Please stop messaging me.',
          draftText: null,
          sentAt: '2026-01-02T00:00:00.000Z',
          modelUsed: null,
        }],
      })),
    })

    const { events } = await postDraft({ type: 'dm', objective: 'sales_distribution_partnership', mode: 'commercial' })
    const block = events.find((e) => e.type === 'generation_block')
    expect(block?.block?.kind).toBe('permission_sending')
    expect(events.some((e) => e.type === 'draft')).toBe(false)
  })

  it('the route never lets a silent thread objective be overridden by the request', async () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..')
    const source = readFileSync(join(root, 'src/app/api/leads/[id]/draft/route.ts'), 'utf8')
    // The rep's objective is only used when the derived objective is not silent.
    expect(source).toContain('isSilentObjective(derivedObjective)')
    expect(source).toContain('requestedObjective ?? derivedObjective')
    // Marketing mode is passed through, never turned into a product pitch here.
    expect(source).toContain('communicationMode: requestedMode')
  })
})
