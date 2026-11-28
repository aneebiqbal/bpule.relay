/**
 * Draft collaboration contracts — pure state machine + permission tests.
 * No database: these pin the journey J3 rules the API route depends on.
 */
import { describe, expect, it } from 'vitest'
import {
  InMemoryAssignmentStore,
  decideReviewAction,
  ReviewConflictError,
  ReviewForbiddenError,
  ReviewNotFoundError,
  ReviewValidationError,
  type DraftReviewEvent,
  type DraftReviewState,
  type ReviewActor,
  type ReviewerSummary,
} from '@/lib/content/collaboration/store'

const ORG = '11111111-1111-1111-1111-111111111111'
const OTHER_ORG = '99999999-9999-9999-9999-999999999999'
const OWNER = 'rep-owner'
const WRITER = 'rep-writer'
const REVIEWER = 'rep-reviewer'
const ADMIN = 'rep-admin'
const MANAGER = 'rep-manager'
const UPDATED_AT = '2026-11-29T07:00:00.000Z'

function draft(overrides: Partial<DraftReviewState> = {}): DraftReviewState {
  return {
    draftId: 'draft-1',
    organizationId: ORG,
    ownerRepId: OWNER,
    reviewerId: null,
    reviewStatus: 'none',
    reviewNote: null,
    submittedForReviewAt: null,
    reviewedAt: null,
    updatedAt: UPDATED_AT,
    ...overrides,
  }
}

function actor(repId: string, role: ReviewActor['role'] = 'MEMBER', organizationId = ORG): ReviewActor {
  return { repId, role, organizationId }
}

const reviewers: ReviewerSummary[] = [
  { repId: REVIEWER, name: 'Rae Reviewer', role: 'MANAGER' },
  { repId: ADMIN, name: 'Avery Admin', role: 'ADMIN' },
]

describe('decideReviewAction — state machine', () => {
  it('none → in_review on owner submit, stamping submission time and clearing the last decision', () => {
    const result = decideReviewAction(
      draft({ reviewedAt: '2026-11-28T00:00:00.000Z' }),
      actor(OWNER),
      'submit',
      { now: new Date('2026-11-29T07:01:00.000Z') },
    )
    expect(result.state.reviewStatus).toBe('in_review')
    expect(result.state.submittedForReviewAt).toBe('2026-11-29T07:01:00.000Z')
    expect(result.state.reviewedAt).toBeNull()
    expect(result.event.action).toBe('submit')
    expect(result.event.actorId).toBe(OWNER)
  })

  it('changes_requested → in_review on resubmit', () => {
    const result = decideReviewAction(
      draft({ reviewStatus: 'changes_requested', reviewerId: REVIEWER }),
      actor(OWNER),
      'submit',
      { now: new Date('2026-11-29T07:02:00.000Z') },
    )
    expect(result.state.reviewStatus).toBe('in_review')
    expect(result.state.submittedForReviewAt).toBe('2026-11-29T07:02:00.000Z')
  })

  it('rejects submit from in_review and approved', () => {
    for (const reviewStatus of ['in_review', 'approved'] as const) {
      expect(() => decideReviewAction(draft({ reviewStatus }), actor(OWNER), 'submit')).toThrow(
        ReviewConflictError,
      )
    }
  })

  it('assign sets the reviewer without changing review_status', () => {
    const result = decideReviewAction(draft(), actor(OWNER), 'assign', {
      reviewerId: REVIEWER,
      now: new Date('2026-11-29T07:03:00.000Z'),
    })
    expect(result.state.reviewerId).toBe(REVIEWER)
    expect(result.state.reviewStatus).toBe('none')
    expect(result.event.action).toBe('assign')
  })

  it('assign can clear the reviewer', () => {
    const result = decideReviewAction(draft({ reviewerId: REVIEWER }), actor(OWNER), 'assign', {
      reviewerId: null,
    })
    expect(result.state.reviewerId).toBeNull()
  })

  it('rejects an empty reviewerId', () => {
    expect(() => decideReviewAction(draft(), actor(OWNER), 'assign', { reviewerId: '   ' })).toThrow(
      ReviewValidationError,
    )
  })
})

describe('decideReviewAction — permissions', () => {
  it('forbids a cross-organization actor', () => {
    expect(() => decideReviewAction(draft(), actor(OWNER, 'MEMBER', OTHER_ORG), 'submit')).toThrow(
      ReviewForbiddenError,
    )
  })

  it('only the draft owner may submit', () => {
    for (const [repId, role] of [
      [REVIEWER, 'MANAGER'],
      [ADMIN, 'ADMIN'],
      [WRITER, 'MEMBER'],
    ] as const) {
      expect(() => decideReviewAction(draft(), actor(repId, role), 'submit')).toThrow(ReviewForbiddenError)
    }
    expect(() => decideReviewAction(draft(), actor(OWNER), 'submit')).not.toThrow()
  })

  it('only the assigned reviewer or an org admin/owner may approve', () => {
    const inReview = draft({ reviewStatus: 'in_review', reviewerId: REVIEWER })

    expect(() =>
      decideReviewAction(inReview, actor(OWNER), 'approve', { expectedUpdatedAt: UPDATED_AT }),
    ).toThrow(ReviewForbiddenError)
    expect(() =>
      decideReviewAction(inReview, actor(MANAGER, 'MANAGER'), 'approve', { expectedUpdatedAt: UPDATED_AT }),
    ).toThrow(ReviewForbiddenError)

    expect(() =>
      decideReviewAction(inReview, actor(REVIEWER, 'MANAGER'), 'approve', { expectedUpdatedAt: UPDATED_AT }),
    ).not.toThrow()
    expect(() =>
      decideReviewAction(inReview, actor(ADMIN, 'ADMIN'), 'approve', { expectedUpdatedAt: UPDATED_AT }),
    ).not.toThrow()
    expect(() =>
      decideReviewAction(inReview, actor(ADMIN, 'OWNER'), 'approve', { expectedUpdatedAt: UPDATED_AT }),
    ).not.toThrow()
  })

  it('requires expectedUpdatedAt for approval', () => {
    expect(() =>
      decideReviewAction(draft({ reviewStatus: 'in_review', reviewerId: REVIEWER }), actor(REVIEWER), 'approve'),
    ).toThrow(ReviewValidationError)
  })

  it('rejects a stale-version approval and reports the current version', () => {
    try {
      decideReviewAction(
        draft({ reviewStatus: 'in_review', reviewerId: REVIEWER, updatedAt: '2026-11-29T08:00:00.000Z' }),
        actor(REVIEWER),
        'approve',
        { expectedUpdatedAt: UPDATED_AT },
      )
      throw new Error('expected ReviewConflictError')
    } catch (err) {
      expect(err).toBeInstanceOf(ReviewConflictError)
      expect((err as ReviewConflictError).currentUpdatedAt).toBe('2026-11-29T08:00:00.000Z')
    }
  })

  it('approves when the expected version matches the stored one', () => {
    const result = decideReviewAction(
      draft({ reviewStatus: 'in_review', reviewerId: REVIEWER }),
      actor(REVIEWER),
      'approve',
      { expectedUpdatedAt: UPDATED_AT, now: new Date('2026-11-29T07:04:00.000Z') },
    )
    expect(result.state.reviewStatus).toBe('approved')
    expect(result.state.reviewedAt).toBe('2026-11-29T07:04:00.000Z')
    expect(result.state.reviewNote).toBeNull()
  })

  it('request_changes records the note and timestamp, and only from in_review', () => {
    const result = decideReviewAction(
      draft({ reviewStatus: 'in_review', reviewerId: REVIEWER }),
      actor(REVIEWER),
      'request_changes',
      { note: 'Tighten the hook', now: new Date('2026-11-29T07:05:00.000Z') },
    )
    expect(result.state.reviewStatus).toBe('changes_requested')
    expect(result.state.reviewNote).toBe('Tighten the hook')
    expect(result.state.reviewedAt).toBe('2026-11-29T07:05:00.000Z')

    expect(() =>
      decideReviewAction(draft({ reviewerId: REVIEWER }), actor(REVIEWER), 'request_changes'),
    ).toThrow(ReviewConflictError)
  })

  it('an unknown action is rejected', () => {
    expect(() => decideReviewAction(draft(), actor(OWNER), 'publish' as never)).toThrow(ReviewValidationError)
  })
})

describe('InMemoryAssignmentStore — persistence contract', () => {
  function makeStore() {
    const store = new InMemoryAssignmentStore({
      drafts: [draft()],
      generateId: (() => {
        let n = 0
        return () => `evt-${(n += 1)}`
      })(),
    })
    store.setReviewers(ORG, reviewers)
    return store
  }

  it('returns null for an unknown draft and forbids cross-org reads', async () => {
    const store = makeStore()
    expect(await store.getReviewState('missing', actor(OWNER))).toBeNull()
    await expect(store.getReviewState('draft-1', actor(OWNER, 'MEMBER', OTHER_ORG))).rejects.toBeInstanceOf(
      ReviewForbiddenError,
    )
    await expect(store.listEvents('draft-1', actor(OWNER, 'MEMBER', OTHER_ORG))).rejects.toBeInstanceOf(
      ReviewForbiddenError,
    )
  })

  it('throws not-found on transitions for a missing draft', async () => {
    const store = makeStore()
    await expect(store.submitForReview({ draftId: 'missing', actor: actor(OWNER) })).rejects.toBeInstanceOf(
      ReviewNotFoundError,
    )
  })

  it('runs the full lifecycle and attributes every event to its actor', async () => {
    const store = makeStore()

    await store.setReviewer({ draftId: 'draft-1', actor: actor(OWNER), reviewerId: REVIEWER })
    await store.submitForReview({ draftId: 'draft-1', actor: actor(OWNER) })
    await store.review({
      draftId: 'draft-1',
      actor: actor(REVIEWER, 'MANAGER'),
      decision: 'request_changes',
      note: 'Hook first',
    })
    await store.submitForReview({ draftId: 'draft-1', actor: actor(OWNER) })
    const state = await store.review({
      draftId: 'draft-1',
      actor: actor(REVIEWER, 'MANAGER'),
      decision: 'approve',
      expectedUpdatedAt: UPDATED_AT,
    })

    expect(state.reviewStatus).toBe('approved')
    const events = await store.listEvents('draft-1', actor(OWNER))
    expect(events.map((event) => event.action)).toEqual([
      'assign',
      'submit',
      'request_changes',
      'submit',
      'approve',
    ])
    expect(new Set(events.map((event) => event.actorId))).toEqual(new Set([OWNER, REVIEWER]))
    expect(events.every((event) => event.organizationId === ORG && event.draftId === 'draft-1')).toBe(true)
  })

  it('keeps the history trail when a rejected transition is attempted', async () => {
    const store = makeStore()
    await expect(
      store.review({
        draftId: 'draft-1',
        actor: actor(OWNER),
        decision: 'approve',
        expectedUpdatedAt: UPDATED_AT,
      }),
    ).rejects.toBeInstanceOf(ReviewForbiddenError)

    const events = await store.listEvents('draft-1', actor(OWNER))
    expect(events).toEqual([])
  })

  it('rejects a reviewer outside the organization', async () => {
    const store = makeStore()
    await expect(
      store.setReviewer({ draftId: 'draft-1', actor: actor(OWNER), reviewerId: 'rep-foreign' }),
    ).rejects.toBeInstanceOf(ReviewForbiddenError)
  })

  it('lists org reviewers', async () => {
    const store = makeStore()
    expect((await store.getReviewersForOrg(ORG)).map((reviewer) => reviewer.repId)).toEqual([
      REVIEWER,
      ADMIN,
    ])
    expect(await store.getReviewersForOrg(OTHER_ORG)).toEqual([])
  })

  it('seeds events from fixtures with attribution intact', async () => {
    const seeded: DraftReviewEvent[] = [
      {
        id: 'evt-seed',
        organizationId: ORG,
        draftId: 'draft-1',
        actorId: ADMIN,
        action: 'assign',
        note: null,
        createdAt: '2026-11-29T06:00:00.000Z',
      },
    ]
    const store = new InMemoryAssignmentStore({ drafts: [draft()], events: seeded })
    const events = await store.listEvents('draft-1', actor(OWNER))
    expect(events).toHaveLength(1)
    expect(events[0].actorId).toBe(ADMIN)
  })
})
