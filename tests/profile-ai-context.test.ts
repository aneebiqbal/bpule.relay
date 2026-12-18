import { describe, expect, it } from 'vitest'
import { approvedAiContext } from '@/lib/generation/profile-evidence'

describe('approvedAiContext', () => {
  const base = {
    ai_context: { identitySummary: 'Senior backend engineer', capabilities: ['node.js'], safeClaims: ['Built APIs'] },
    revision: 2,
    ai_context_revision: 2,
    ai_context_generated_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  }

  it('returns the approved context for the current revision', () => {
    expect(approvedAiContext(base)?.identitySummary).toBe('Senior backend engineer')
  })

  it('treats a revision mismatch as stale', () => {
    expect(approvedAiContext({ ...base, revision: 3 })).toBeNull()
  })

  it('treats a profile edit after generation as stale', () => {
    expect(approvedAiContext({ ...base, updated_at: '2026-12-02T00:00:00.000Z' })).toBeNull()
  })

  it('treats an empty or missing context as absent', () => {
    expect(approvedAiContext({ ...base, ai_context: {} })).toBeNull()
    expect(approvedAiContext(null)).toBeNull()
  })

  it('accepts a context with no recorded stamp (legacy rows)', () => {
    expect(approvedAiContext({ ...base, ai_context_revision: null, ai_context_generated_at: null })?.capabilities).toEqual(['node.js'])
  })
})
