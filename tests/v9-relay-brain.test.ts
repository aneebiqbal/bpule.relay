/**
 * V9 Relay Brain — bounded learning loop.
 *
 * Pure state machine, bounded weighting, reversible preference history, digest
 * aggregation and cached-research reuse. Deterministic; no AI, no live DB.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import { createFakeSupabase } from './helpers/fake-supabase'
import {
  applyFeedbackWeights,
  canTransition,
  FEEDBACK_WEIGHT_DELTA,
  summarizeOutcomes,
} from '@/lib/brain/feedback'
import {
  buildDigest,
  computeStaleRecommendations,
  DAY_MS,
  DIGEST_WINDOW_DAYS,
} from '@/lib/brain/digest'
import {
  dailyDigest,
  findResearchCache,
  getPreferenceSnapshot,
  proposePreferenceUpdate,
  recordFeedback,
  researchQueryHash,
  revertPreferenceUpdate,
  validatePreferenceValue,
} from '@/lib/brain/service'

const ORG = 'org-brain'
const OTHER_ORG = 'org-other'
const REP = 'rep-1'

function asClient(fake: ReturnType<typeof createFakeSupabase>): DbClient {
  return fake.client as unknown as DbClient
}

afterEach(() => {
  vi.useRealTimers()
})

describe('feedback state machine', () => {
  it('allows any first signal', () => {
    for (const state of ['accepted', 'edited', 'dismissed', 'rejected'] as const) {
      expect(canTransition(null, state)).toBe(true)
    }
  })

  it('treats accepted, edited and rejected as terminal', () => {
    expect(canTransition('accepted', 'edited')).toBe(false)
    expect(canTransition('edited', 'accepted')).toBe(false)
    expect(canTransition('rejected', 'accepted')).toBe(false)
  })

  it('lets a dismissal be revisited, but not silently rewritten after commitment', () => {
    expect(canTransition('dismissed', 'accepted')).toBe(true)
    expect(canTransition('dismissed', 'edited')).toBe(true)
    expect(canTransition('dismissed', 'rejected')).toBe(true)
    expect(canTransition('dismissed', 'dismissed')).toBe(false)
  })

  it('rejects unknown states', () => {
    expect(canTransition(null, 'maybe' as never)).toBe(false)
    expect(canTransition('accepted', 'maybe' as never)).toBe(false)
  })
})

describe('bounded feedback weights', () => {
  it('moves at most one bounded step per event', () => {
    expect(FEEDBACK_WEIGHT_DELTA.rejected).toBe(-0.05)
    expect(FEEDBACK_WEIGHT_DELTA.accepted).toBe(0.05)
    const [weight] = Object.values(
      applyFeedbackWeights({ 'rec:a': 0.5 }, [{ recommendationKey: 'rec:a', state: 'rejected' }]),
    )
    expect(weight).toBeCloseTo(0.45, 5)
  })

  it('clamps to 0..1 so one rejection cannot rewrite policy', () => {
    expect(
      applyFeedbackWeights({ 'rec:a': 0.02 }, [{ recommendationKey: 'rec:a', state: 'rejected' }])['rec:a'],
    ).toBe(0)
    expect(
      applyFeedbackWeights(
        { 'rec:a': 0.98 },
        [
          { recommendationKey: 'rec:a', state: 'accepted' },
          { recommendationKey: 'rec:a', state: 'accepted' },
        ],
      )['rec:a'],
    ).toBe(1)
  })

  it('starts unknown keys at neutral 0.5', () => {
    expect(
      applyFeedbackWeights({}, [{ recommendationKey: 'rec:new', state: 'accepted' }])['rec:new'],
    ).toBeCloseTo(0.55, 5)
  })

  it('summarizes outcomes per recommendation key', () => {
    const summary = summarizeOutcomes([
      { recommendationKey: 'rec:a', outcome: 'won' },
      { recommendationKey: 'rec:a', outcome: 'replied' },
      { recommendationKey: 'rec:a', outcome: 'lost' },
      { recommendationKey: 'rec:a', outcome: 'unknown' },
      { recommendationKey: 'rec:b', outcome: 'replied' },
    ])
    expect(summary['rec:a']).toEqual({ won: 1, lost: 1, replied: 1, total: 4 })
    expect(summary['rec:b']).toEqual({ won: 0, lost: 0, replied: 1, total: 1 })
  })
})

describe('preference proposals are bounded and reversible', () => {
  it('validates the allowlist and ranges', () => {
    expect(validatePreferenceValue('messaging_tone', 0.5)).toBe(0.5)
    expect(validatePreferenceValue('followup_cadence', 7)).toBe(7)
    expect(() => validatePreferenceValue('messaging_tone', 1.4)).toThrow('PREFERENCE_OUT_OF_BOUNDS')
    expect(() => validatePreferenceValue('followup_cadence', 0)).toThrow('PREFERENCE_OUT_OF_BOUNDS')
    expect(() => validatePreferenceValue('tone', 0.5)).toThrow('UNKNOWN_PREFERENCE_KEY')
    expect(() => validatePreferenceValue('messaging_tone', 'loud')).toThrow('INVALID_PREFERENCE_VALUE')
  })

  it('reverts by appending a restoring row and stamping the old one', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-10T00:00:00Z'))
    const fake = createFakeSupabase({ preference_updates: [] })
    const client = asClient(fake)

    const first = await proposePreferenceUpdate(client, {
      orgId: ORG,
      repId: REP,
      preferenceKey: 'messaging_tone',
      newValue: 0.8,
      actorRepId: REP,
    })
    expect(first.previousValue).toBeNull()

    vi.setSystemTime(new Date('2026-12-10T00:01:00Z'))
    const second = await proposePreferenceUpdate(client, {
      orgId: ORG,
      repId: REP,
      preferenceKey: 'messaging_tone',
      newValue: 0.3,
      actorRepId: REP,
    })
    expect(second.previousValue).toBe(0.8)

    const revert = await revertPreferenceUpdate(client, {
      orgId: ORG,
      updateId: second.id,
      actorRepId: REP,
      reason: 'too terse',
    })
    expect(revert.ok).toBe(true)
    expect(revert.update?.newValue).toBe(0.8)
    expect(revert.update?.previousValue).toBe(0.3)

    const snapshot = await getPreferenceSnapshot(client, ORG, REP)
    expect(snapshot.find((entry) => entry.key === 'messaging_tone')?.value).toBe(0.8)

    // Append-only: the reverted row survives, stamped, and the revert is a new row.
    expect(fake.tables.preference_updates).toHaveLength(3)
    const stamped = fake.tables.preference_updates.find((row) => row.id === second.id)
    expect(stamped.reverted_at).not.toBeNull()

    const again = await revertPreferenceUpdate(client, { orgId: ORG, updateId: second.id })
    expect(again.alreadyReverted).toBe(true)
    expect(fake.tables.preference_updates).toHaveLength(3)
  })

  it('refuses to revert an initial set with no previous value', async () => {
    const fake = createFakeSupabase({ preference_updates: [] })
    const client = asClient(fake)
    const first = await proposePreferenceUpdate(client, {
      orgId: ORG,
      repId: REP,
      preferenceKey: 'research_depth',
      newValue: 0.4,
      actorRepId: REP,
    })
    await expect(
      revertPreferenceUpdate(client, { orgId: ORG, updateId: first.id }),
    ).rejects.toThrow('NOT_REVERTIBLE')
  })

  it('never returns another tenant’s update', async () => {
    const fake = createFakeSupabase({ preference_updates: [] })
    const client = asClient(fake)
    const first = await proposePreferenceUpdate(client, {
      orgId: ORG,
      repId: REP,
      preferenceKey: 'research_depth',
      newValue: 0.4,
      actorRepId: REP,
    })
    await expect(
      revertPreferenceUpdate(client, { orgId: OTHER_ORG, updateId: first.id }),
    ).rejects.toThrow('UNKNOWN_PREFERENCE_UPDATE')
  })
})

describe('recommendation feedback records legal transitions', () => {
  it('rejects an invalid state', async () => {
    const fake = createFakeSupabase({ recommendation_feedback: [] })
    await expect(
      recordFeedback(asClient(fake), {
        orgId: ORG,
        actorRepId: REP,
        recommendationKey: 'rec:x',
        state: 'maybe',
      }),
    ).rejects.toThrow('INVALID_FEEDBACK_STATE')
  })

  it('enforces the transition matrix per subject', async () => {
    const fake = createFakeSupabase({ recommendation_feedback: [] })
    const client = asClient(fake)

    await recordFeedback(client, {
      orgId: ORG,
      actorRepId: REP,
      recommendationKey: 'rec:x',
      subjectType: 'lead',
      subjectId: 'lead-1',
      state: 'accepted',
    })
    await expect(
      recordFeedback(client, {
        orgId: ORG,
        actorRepId: REP,
        recommendationKey: 'rec:x',
        subjectType: 'lead',
        subjectId: 'lead-1',
        state: 'edited',
      }),
    ).rejects.toThrow('INVALID_FEEDBACK_TRANSITION')

    // A different subject is a fresh recommendation.
    await recordFeedback(client, {
      orgId: ORG,
      actorRepId: REP,
      recommendationKey: 'rec:x',
      subjectType: 'lead',
      subjectId: 'lead-2',
      state: 'edited',
    })
    expect(fake.tables.recommendation_feedback).toHaveLength(2)
  })
})

describe('daily digest aggregation', () => {
  it('computes stale recommendations from the last signal', () => {
    const now = '2026-12-10T00:00:00.000Z'
    const stale = computeStaleRecommendations(
      [
        { recommendationKey: 'rec:old', state: 'accepted', createdAt: '2026-11-01T00:00:00.000Z' },
        { recommendationKey: 'rec:new', state: 'dismissed', createdAt: '2026-12-09T00:00:00.000Z' },
      ],
      DIGEST_WINDOW_DAYS,
      now,
    )
    expect(stale.map((row) => row.recommendationKey)).toEqual(['rec:old'])
  })

  it('aggregates decisions, feedback counts, stale rows and cache reuse idempotently', async () => {
    const now = Date.now()
    const recent = new Date(now - 2 * DAY_MS).toISOString()
    const old = new Date(now - 30 * DAY_MS).toISOString()
    const query = 'React pipelines'

    const fake = createFakeSupabase({
      decision_history: [
        {
          id: 'd1', organization_id: ORG, subject_type: 'lead', subject_id: 'lead-1',
          decision: 'CONTACT_NOW', rationale: null, evidence: [], source: 'v3',
          actor_rep_id: REP, created_at: recent,
        },
        {
          id: 'd2', organization_id: ORG, subject_type: 'lead', subject_id: 'lead-2',
          decision: 'OBSERVE', rationale: null, evidence: [], source: 'v3',
          actor_rep_id: REP, created_at: old,
        },
      ],
      recommendation_feedback: [
        {
          id: 'f1', organization_id: ORG, recommendation_key: 'rec:next', subject_type: 'lead',
          subject_id: 'lead-1', state: 'accepted', before: null, after: null, note: null,
          actor_rep_id: REP, created_at: recent,
        },
        {
          id: 'f2', organization_id: ORG, recommendation_key: 'rec:old', subject_type: 'lead',
          subject_id: 'lead-2', state: 'dismissed', before: null, after: null, note: null,
          actor_rep_id: REP, created_at: old,
        },
      ],
      content_research_runs: [
        {
          id: 'r1', organization_id: ORG, persona_id: 'p1', profession: 'eng', query,
          status: 'succeeded', stages: [], sources: [], findings: [], error: null,
          cancel_requested: false, created_at: new Date(now - 5 * DAY_MS).toISOString(),
          updated_at: new Date(now - 5 * DAY_MS).toISOString(), completed_at: new Date(now - 5 * DAY_MS).toISOString(),
        },
        {
          id: 'r2', organization_id: ORG, persona_id: 'p1', profession: 'eng', query,
          status: 'succeeded', stages: [], sources: [], findings: [], error: null,
          cancel_requested: false, created_at: new Date(now - 2 * DAY_MS).toISOString(),
          updated_at: new Date(now - 2 * DAY_MS).toISOString(), completed_at: new Date(now - 2 * DAY_MS).toISOString(),
        },
        {
          id: 'r3', organization_id: ORG, persona_id: 'p1', profession: 'eng', query: 'Other topic',
          status: 'succeeded', stages: [], sources: [], findings: [], error: null,
          cancel_requested: false, created_at: recent, updated_at: recent, completed_at: recent,
        },
        {
          id: 'r4', organization_id: ORG, persona_id: 'p1', profession: 'eng', query,
          status: 'failed', stages: [], sources: [], findings: [], error: 'boom',
          cancel_requested: false, created_at: recent, updated_at: recent, completed_at: recent,
        },
      ],
    })
    const client = asClient(fake)

    const digest = await dailyDigest(client, ORG)
    expect(digest.decisionCount).toBe(1)
    expect(digest.feedback.total).toBe(1)
    expect(digest.feedback.byState.accepted).toBe(1)
    expect(digest.feedback.byState.dismissed).toBe(0)
    expect(digest.staleRecommendations.map((row) => row.recommendationKey)).toEqual(['rec:old'])
    expect(digest.researchCache).toEqual({ runs: 3, reuses: 1, reuseRate: 1 / 3 })
    expect(fake.tables.relay_daily_digest).toHaveLength(1)

    // Same day: the unique (org, digest_date) key replaces the cache row.
    const second = await dailyDigest(client, ORG)
    expect(second.decisionCount).toBe(1)
    expect(fake.tables.relay_daily_digest).toHaveLength(1)
  })

  it('builds a payload from fixture rows', () => {
    const payload = buildDigest({
      orgId: ORG,
      generatedAt: '2026-12-10T00:00:00.000Z',
      windowDays: DIGEST_WINDOW_DAYS,
      decisions: [
        { subjectType: 'lead', subjectId: 'lead-1', decision: 'CONTACT_NOW', createdAt: '2026-12-09T00:00:00.000Z' },
      ],
      feedback: [
        { recommendationKey: 'rec:a', state: 'accepted', createdAt: '2026-12-09T00:00:00.000Z' },
        { recommendationKey: 'rec:b', state: 'rejected', createdAt: '2026-12-09T00:00:00.000Z' },
      ],
      staleRecommendations: [],
      researchCacheReuses: 0,
      researchRuns: 0,
      outcomes: [{ recommendationKey: 'rec:a', outcome: 'won' }],
    })
    expect(payload.decisionCount).toBe(1)
    expect(payload.feedback.byState).toEqual({ accepted: 1, edited: 0, dismissed: 0, rejected: 1 })
    expect(payload.feedback.acceptanceRate).toBe(0.5)
    expect(payload.outcomes['rec:a'].won).toBe(1)
  })
})

describe('cached research reuse', () => {
  it('returns the newest successful run for a query hash, never a failure', async () => {
    const query = 'React pipelines'
    const hash = researchQueryHash(query)
    const fake = createFakeSupabase({
      content_research_runs: [
        {
          id: 'old', organization_id: ORG, persona_id: 'p1', profession: 'eng', query,
          status: 'succeeded', stages: [], sources: [], findings: [{ text: 'old' }], error: null,
          cancel_requested: false, created_at: '2026-12-01T00:00:00.000Z',
          updated_at: '2026-12-01T00:00:00.000Z', completed_at: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 'failed', organization_id: ORG, persona_id: 'p1', profession: 'eng', query,
          status: 'failed', stages: [], sources: [], findings: [], error: 'boom',
          cancel_requested: false, created_at: '2026-12-05T00:00:00.000Z',
          updated_at: '2026-12-05T00:00:00.000Z', completed_at: null,
        },
        {
          id: 'new', organization_id: ORG, persona_id: 'p1', profession: 'eng', query,
          status: 'succeeded', stages: [], sources: [], findings: [{ text: 'new' }], error: null,
          cancel_requested: false, created_at: '2026-12-09T00:00:00.000Z',
          updated_at: '2026-12-09T00:00:00.000Z', completed_at: '2026-12-09T00:00:00.000Z',
        },
        {
          id: 'other-org', organization_id: OTHER_ORG, persona_id: 'p1', profession: 'eng', query,
          status: 'succeeded', stages: [], sources: [], findings: [], error: null,
          cancel_requested: false, created_at: '2026-12-10T00:00:00.000Z',
          updated_at: '2026-12-10T00:00:00.000Z', completed_at: '2026-12-10T00:00:00.000Z',
        },
      ],
    })

    const hit = await findResearchCache(asClient(fake), ORG, hash)
    expect(hit?.id).toBe('new')
    expect(hit?.findings).toEqual([{ text: 'new' }])
    expect(await findResearchCache(asClient(fake), ORG, researchQueryHash('missing'))).toBeNull()
    // Org scoping cuts both ways: another org's run is invisible here, and this
    // org's runs are invisible to it.
    expect((await findResearchCache(asClient(fake), OTHER_ORG, hash))?.id).toBe('other-org')
  })
})
