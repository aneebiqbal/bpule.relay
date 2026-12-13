/**
 * Quality intelligence — pure derivations.
 *
 * The contract under test: provenance is only what the record states, no
 * quality score is ever produced, and the review sample is bounded.
 */
import { describe, expect, it } from 'vitest'
import { deriveMessageProvenance, deriveChannel, provenanceLabel } from '@/lib/quality/provenance'
import { deriveQualityIntelligence, QUALITY_SAMPLE_LIMIT } from '@/lib/quality/intelligence'

describe('deriveMessageProvenance', () => {
  it('reports AI generation and human editing only when the record states both', () => {
    const p = deriveMessageProvenance({ model_used: 'gpt-x', send_disposition: 'HEAVY_EDIT' })
    expect(p).toMatchObject({ model: 'gpt-x', editing: 'HEAVY_EDIT', aiGenerated: true, humanEdited: true, unrecorded: false })
    expect(provenanceLabel(p)).toBe('AI-generated · human-edited · gpt-x')
  })

  it('distinguishes sent-unchanged from edited', () => {
    expect(deriveMessageProvenance({ model_used: 'gpt-x', send_disposition: 'SENT_UNCHANGED' })).toMatchObject({
      aiGenerated: true,
      sentUnchanged: true,
      humanEdited: false,
    })
  })

  it('never guesses human authorship from an empty record', () => {
    const p = deriveMessageProvenance({ model_used: null, send_disposition: null })
    expect(p).toMatchObject({ aiGenerated: false, humanEdited: false, unrecorded: true })
    expect(provenanceLabel(p)).toBeNull()
  })

  it('ignores an unknown disposition instead of treating it as stated', () => {
    const p = deriveMessageProvenance({ model_used: null, send_disposition: 'SOMETIMES' })
    expect(p.editing).toBeNull()
    expect(p.unrecorded).toBe(true)
  })

  it('marks a rejected draft without calling it human-edited', () => {
    expect(deriveMessageProvenance({ send_disposition: 'REJECTED' })).toMatchObject({
      rejected: true,
      humanEdited: false,
      unrecorded: false,
    })
  })
})

describe('deriveChannel', () => {
  it('maps only the stored types, defaulting to LinkedIn', () => {
    expect(deriveChannel('upwork')).toBe('upwork')
    expect(deriveChannel('email')).toBe('email')
    expect(deriveChannel('dm')).toBe('linkedin')
    expect(deriveChannel(null)).toBe('linkedin')
  })
})

describe('deriveQualityIntelligence', () => {
  const base = {
    feedback: [
      { id: 'f1', message_id: 'm1', rep_id: 'r1', category: 'generic', status: 'OPEN', signal_type: 'HUMAN_PREFERENCE', created_at: '2026-12-10T09:00:00Z', reviewed_at: null },
      { id: 'f2', message_id: 'm2', rep_id: 'r1', category: 'generic', status: 'APPROVED', signal_type: 'HUMAN_PREFERENCE', created_at: '2026-12-11T09:00:00Z', reviewed_at: '2026-12-12T09:00:00Z' },
      { id: 'f3', message_id: 'm3', rep_id: 'r2', category: 'incorrect_tone', status: 'DISMISSED', signal_type: 'HUMAN_PREFERENCE', created_at: '2026-12-12T09:00:00Z', reviewed_at: '2026-12-13T09:00:00Z' },
    ],
    messages: [
      { id: 'm1', lead_id: 'l1', rep_id: 'r1', type: 'dm', model_used: 'gpt-x', send_disposition: 'SENT_UNCHANGED', created_at: '2026-12-10T09:00:00Z' },
      { id: 'm2', lead_id: 'l2', rep_id: 'r1', type: 'dm', model_used: 'gpt-x', send_disposition: 'LIGHT_EDIT', created_at: '2026-12-11T09:00:00Z' },
      { id: 'm3', lead_id: 'l3', rep_id: 'r2', type: 'upwork', model_used: null, send_disposition: null, created_at: '2026-12-12T09:00:00Z' },
      { id: 'm4', lead_id: 'l4', rep_id: 'r2', type: 'upwork', model_used: null, send_disposition: null, created_at: '2026-12-13T09:00:00Z' },
    ],
    preferences: [
      { id: 'p1', category: 'generic', status: 'ACTIVE' },
      { id: 'p2', category: 'incorrect_tone', status: 'REVOKED' },
    ],
    now: '2026-12-14T12:00:00Z',
    weeks: 8,
    sampleSize: 2,
  }

  it('counts recorded review outcomes separately from automated provenance', () => {
    const intel = deriveQualityIntelligence(base)
    expect(intel).toMatchObject({
      flagsTotal: 3,
      openCount: 1,
      approvedCount: 1,
      dismissedCount: 1,
      reviewedCount: 2,
      confirmationRate: 50,
      activePreferences: 1,
    })
    expect(intel.provenance).toEqual({
      aiGenerated: 2,
      humanEdited: 1,
      sentUnchanged: 1,
      rejected: 0,
      unrecorded: 2,
    })
  })

  it('produces no quality score field at all', () => {
    const intel = deriveQualityIntelligence(base)
    expect(Object.keys(intel).join(' ')).not.toMatch(/score|grade|rating/i)
  })

  it('sorts failure categories by count and fills the trend window with zeros', () => {
    const intel = deriveQualityIntelligence(base)
    expect(intel.categories[0]).toMatchObject({ category: 'generic', count: 2 })
    expect(intel.weekly).toHaveLength(8)
    expect(intel.weekly.every((w) => /^\d{4}-W\d{2}$/.test(w.week))).toBe(true)
    expect(intel.weekly.reduce((sum, w) => sum + w.flagged, 0)).toBe(3)
    expect(intel.weekly.reduce((sum, w) => sum + w.reviewed, 0)).toBe(2)
  })

  it('bounds the review sample to unreviewed messages only', () => {
    const intel = deriveQualityIntelligence(base)
    expect(intel.sample).toHaveLength(1)
    expect(intel.sample.map((s) => s.id)).toEqual(['m4'])
    expect(intel.sampleTruncated).toBe(false)

    const manyMessages = Array.from({ length: 20 }, (_, i) => ({
      id: `u${i}`,
      lead_id: `l${i}`,
      rep_id: 'r1',
      type: 'dm',
      model_used: null,
      send_disposition: null,
      created_at: `2026-12-13T09:00:${String(i).padStart(2, '0')}Z`,
    }))
    const large = deriveQualityIntelligence({ ...base, messages: [...base.messages, ...manyMessages], sampleSize: 12 })
    expect(large.sample).toHaveLength(QUALITY_SAMPLE_LIMIT)
    expect(large.sampleTruncated).toBe(true)
  })

  it('returns a null confirmation rate when nothing has been reviewed', () => {
    const intel = deriveQualityIntelligence({ feedback: [], messages: base.messages, preferences: [] })
    expect(intel.confirmationRate).toBeNull()
    expect(intel.reviewedCount).toBe(0)
  })
})
