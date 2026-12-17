/**
 * AI-assisted channel configuration — deterministic validation.
 *
 * The model only proposes; these tests pin the boundary that every proposal
 * must satisfy the closed catalog vocabulary before it reaches the admin.
 */
import { describe, expect, it } from 'vitest'
import { validateProposal } from '@/app/api/admin/channels/ai-proposal/route'

describe('channel AI proposal validation', () => {
  it('accepts a well-formed proposal', () => {
    const result = validateProposal({
      operation_mode: 'manual_evidence',
      activities: [
        { key: 'intro_sent', label: 'Introductions sent', counting_mode: 'completed_task', evidence_policy: 'internal_record', targetable: true, effort_minutes: 4 },
      ],
    })
    expect(result.ok).toBe(true)
  })

  it('rejects an unknown counting mode or evidence policy', () => {
    const counting = validateProposal({
      activities: [{ key: 'intro_sent', label: 'Intro', counting_mode: 'vibes', evidence_policy: 'internal_record' }],
    })
    expect(counting.ok).toBe(false)

    const evidence = validateProposal({
      activities: [{ key: 'intro_sent', label: 'Intro', counting_mode: 'completed_task', evidence_policy: 'trust_me' }],
    })
    expect(evidence.ok).toBe(false)
  })

  it('rejects a malformed key and a duplicate key', () => {
    expect(validateProposal({ activities: [{ key: 'Intro Sent', label: 'Intro', counting_mode: 'completed_task', evidence_policy: 'internal_record' }] }).ok).toBe(false)
    const duplicate = validateProposal({
      activities: [
        { key: 'intro_sent', label: 'One', counting_mode: 'completed_task', evidence_policy: 'internal_record' },
        { key: 'intro_sent', label: 'Two', counting_mode: 'completed_task', evidence_policy: 'internal_record' },
      ],
    })
    expect(duplicate.ok).toBe(false)
  })

  it('rejects an empty proposal and an unknown operation mode', () => {
    expect(validateProposal({ activities: [] }).ok).toBe(false)
    expect(
      validateProposal({
        operation_mode: 'autonomous',
        activities: [{ key: 'intro_sent', label: 'Intro', counting_mode: 'completed_task', evidence_policy: 'internal_record' }],
      }).ok,
    ).toBe(false)
  })

  it('defaults a missing targetable flag to true and sanitises effort', () => {
    const result = validateProposal({
      activities: [{ key: 'intro_sent', label: 'Intro', counting_mode: 'completed_task', evidence_policy: 'internal_record', effort_minutes: -5 }],
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.proposal.activities[0].targetable).toBe(true)
      expect(result.proposal.activities[0].effort_minutes).toBe(5)
    }
  })
})
