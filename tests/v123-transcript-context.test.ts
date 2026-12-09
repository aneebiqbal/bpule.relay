/**
 * V12.3 (Workstream 8) — user-provided transcript/document context.
 *
 * Deterministic: bounds, attribution, labelling, the approved-evidence guard and
 * the ingestion route. No AI, no media processing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TRANSCRIPT_CONTEXT_MAX_CHARS,
  TRANSCRIPT_CONTEXT_KEY,
  boundedTranscriptExcerpt,
  formatTranscriptContextForDraft,
  isApprovedTranscriptEvidence,
  normalizeTranscriptExcerpt,
  readTranscriptContext,
  type StoredTranscriptContext,
} from '@/lib/relay/transcript-context'

const { createScoutStoreMock } = vi.hoisted(() => ({ createScoutStoreMock: vi.fn() }))
vi.mock('@/lib/store', () => ({ createScoutStore: createScoutStoreMock }))

const LEAD_ID = 'lead-1'

function stored(over: Partial<StoredTranscriptContext> = {}): StoredTranscriptContext {
  return {
    excerpt: 'They are hiring a delivery team for a payments rollout.',
    kind: 'transcript',
    attribution: 'Upwork interview transcript',
    approved: false,
    updatedAt: '2026-02-01T00:00:00.000Z',
    ...over,
  }
}

function leadWith(context: unknown) {
  return {
    id: LEAD_ID,
    organizationId: 'org-1',
    ownerRepId: 'rep-1',
    commercialState: { [TRANSCRIPT_CONTEXT_KEY]: context },
  }
}

describe('transcript context bounds', () => {
  it('rejects empty and whitespace-only input', () => {
    expect(normalizeTranscriptExcerpt('')).toBeNull()
    expect(normalizeTranscriptExcerpt('   \n\t ')).toBeNull()
    expect(boundedTranscriptExcerpt('')).toBeNull()
  })

  it('caps an over-long excerpt at the ceiling with an ellipsis', () => {
    const out = normalizeTranscriptExcerpt('x'.repeat(TRANSCRIPT_CONTEXT_MAX_CHARS + 500))!
    expect(out.length).toBe(TRANSCRIPT_CONTEXT_MAX_CHARS)
    expect(out.endsWith('…')).toBe(true)
  })

  it('preserves an excerpt at or under the ceiling', () => {
    const exact = 'y'.repeat(TRANSCRIPT_CONTEXT_MAX_CHARS)
    expect(normalizeTranscriptExcerpt(exact)).toBe(exact)
    expect(normalizeTranscriptExcerpt('  hello  ')).toBe('hello')
  })

  it('caches extraction: the same input returns the same bounded excerpt', () => {
    const raw = 'z'.repeat(TRANSCRIPT_CONTEXT_MAX_CHARS + 10)
    expect(boundedTranscriptExcerpt(raw)).toBe(boundedTranscriptExcerpt(raw))
  })
})

describe('transcript context attribution and labelling', () => {
  it('reads stored context with kind, attribution, approval and timestamp', () => {
    const ctx = readTranscriptContext(leadWith(stored({ kind: 'document', approved: true })))
    expect(ctx).not.toBeNull()
    expect(ctx!.kind).toBe('document')
    expect(ctx!.attribution).toBe('Upwork interview transcript')
    expect(ctx!.approved).toBe(true)
    expect(ctx!.updatedAt).toBe('2026-02-01T00:00:00.000Z')
  })

  it('reads malformed or absent rows as absent', () => {
    expect(readTranscriptContext(null)).toBeNull()
    expect(readTranscriptContext({ commercialState: null })).toBeNull()
    expect(readTranscriptContext(leadWith(null))).toBeNull()
    expect(readTranscriptContext(leadWith({ excerpt: '   ' }))).toBeNull()
    expect(readTranscriptContext(leadWith({ excerpt: 42 }))).toBeNull()
  })

  it('re-bounds a stored excerpt that exceeds the ceiling', () => {
    const ctx = readTranscriptContext(leadWith(stored({ excerpt: 'q'.repeat(TRANSCRIPT_CONTEXT_MAX_CHARS + 5) })))
    expect(ctx!.excerpt.length).toBe(TRANSCRIPT_CONTEXT_MAX_CHARS)
  })

  it('labels the draft block as user-provided and not verified evidence', () => {
    const block = formatTranscriptContextForDraft(stored())!
    expect(block).toContain('USER-PROVIDED CONTEXT')
    expect(block).toContain('NOT VERIFIED EVIDENCE')
    expect(block).toContain('Upwork interview transcript')
    expect(block).toContain(stored().excerpt)
    expect(block).toContain('NOT approved as evidence')
    // Never claims the media was understood or transcribed by the system.
    expect(block).not.toContain('I watched')
    expect(block).not.toContain('transcribed from video')
  })

  it('reflects explicit approval without relabelling the block as verified', () => {
    const block = formatTranscriptContextForDraft(stored({ approved: true }))!
    expect(block).toContain('explicitly approved')
    expect(block).toContain('NOT VERIFIED EVIDENCE')
    expect(isApprovedTranscriptEvidence(stored())).toBe(false)
    expect(isApprovedTranscriptEvidence(stored({ approved: true }))).toBe(true)
    expect(isApprovedTranscriptEvidence(null)).toBe(false)
  })

  it('returns no block when there is no excerpt', () => {
    expect(formatTranscriptContextForDraft(null)).toBeNull()
    expect(formatTranscriptContextForDraft(stored({ excerpt: '' }))).toBeNull()
  })
})

describe('POST /api/leads/[id]/context', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createScoutStoreMock.mockReset()
  })

  function storeDouble(lead: unknown) {
    return {
      getLead: vi.fn().mockResolvedValue(lead),
      upsertConversationState: vi.fn().mockResolvedValue({}),
    }
  }

  function req(body: unknown) {
    return new Request(`http://localhost/api/leads/${LEAD_ID}/context`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  it('rejects empty input before touching the store', async () => {
    const { POST } = await import('@/app/api/leads/[id]/context/route')
    const res = await POST(req({ kind: 'transcript', excerpt: '   ' }), { params: Promise.resolve({ id: LEAD_ID }) })
    expect(res.status).toBe(400)
    expect(createScoutStoreMock).not.toHaveBeenCalled()
  })

  it('rejects an unknown kind', async () => {
    const { POST } = await import('@/app/api/leads/[id]/context/route')
    const res = await POST(req({ kind: 'video', excerpt: 'text' }), { params: Promise.resolve({ id: LEAD_ID }) })
    expect(res.status).toBe(400)
  })

  it('stores a bounded, attributed excerpt under the namespaced key', async () => {
    const store = storeDouble(leadWith(null))
    createScoutStoreMock.mockResolvedValue(store)
    const { POST } = await import('@/app/api/leads/[id]/context/route')
    const long = 'a'.repeat(TRANSCRIPT_CONTEXT_MAX_CHARS + 25)
    const res = await POST(
      req({ kind: 'document', excerpt: long, attribution: '  Public pitch deck  ', approved: true }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.context.kind).toBe('document')
    expect(body.context.attribution).toBe('Public pitch deck')
    expect(body.context.approved).toBe(true)
    expect(body.context.excerpt.length).toBe(TRANSCRIPT_CONTEXT_MAX_CHARS)
    expect(store.upsertConversationState).toHaveBeenCalledWith({
      leadId: LEAD_ID,
      commercialState: { [TRANSCRIPT_CONTEXT_KEY]: expect.objectContaining({ kind: 'document' }) },
    })
  })

  it('defaults approval to false and 404s an unknown lead', async () => {
    const store = storeDouble(null)
    createScoutStoreMock.mockResolvedValue(store)
    const { POST } = await import('@/app/api/leads/[id]/context/route')
    const res = await POST(req({ kind: 'transcript', excerpt: 'hello' }), { params: Promise.resolve({ id: LEAD_ID }) })
    expect(res.status).toBe(404)
    expect(store.upsertConversationState).not.toHaveBeenCalled()
  })
})

describe('GET /api/leads/[id]/context', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createScoutStoreMock.mockReset()
  })

  it('returns the stored context', async () => {
    createScoutStoreMock.mockResolvedValue({ getLead: vi.fn().mockResolvedValue(leadWith(stored())) })
    const { GET } = await import('@/app/api/leads/[id]/context/route')
    const res = await GET(new Request(`http://localhost/api/leads/${LEAD_ID}/context`), { params: Promise.resolve({ id: LEAD_ID }) })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.context.attribution).toBe('Upwork interview transcript')
    expect(body.context.approved).toBe(false)
  })

  it('returns a null context when none is stored', async () => {
    createScoutStoreMock.mockResolvedValue({ getLead: vi.fn().mockResolvedValue(leadWith(null)) })
    const { GET } = await import('@/app/api/leads/[id]/context/route')
    const res = await GET(new Request(`http://localhost/api/leads/${LEAD_ID}/context`), { params: Promise.resolve({ id: LEAD_ID }) })
    expect((await res.json()).context).toBeNull()
  })
})
