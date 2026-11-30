/**
 * Draft collaboration (journey J3) — the one contract for reviewer assignment
 * and approvals.
 *
 * The API route under `src/app/api/content/drafts/[id]/review` depends ONLY on
 * the `AssignmentStore` interface below. The default binding is an in-memory
 * implementation so the module is self-contained and unit-testable; production
 * swaps in the Supabase-backed implementation with `configureAssignmentStore`.
 *
 * `review_status` is deliberately separate from Studio's `content_drafts.status`
 * (draft/ready/posted/rejected): `status` is the publishing lifecycle,
 * `review_status` is the colleague sign-off axis. A draft can be `status='ready'`
 * and `review_status='in_review'` at the same time.
 */
import type { OrganizationRole } from '@/lib/auth/organization'

export type ReviewStatus = 'none' | 'in_review' | 'changes_requested' | 'approved'

/** `assign` and `submit` are owner actions; `approve`/`request_changes` are reviewer actions. */
export type ReviewAction = 'assign' | 'submit' | 'approve' | 'request_changes'

export type ReviewDecision = 'approve' | 'request_changes'

/** The signed-in rep, resolved by the route from `getCurrentUser` + org role. */
export interface ReviewActor {
  repId: string
  organizationId: string
  role: OrganizationRole
}

export interface DraftReviewState {
  draftId: string
  organizationId: string
  /** The persona's rep — the only person who may submit/resubmit. */
  ownerRepId: string
  reviewerId: string | null
  reviewStatus: ReviewStatus
  reviewNote: string | null
  submittedForReviewAt: string | null
  reviewedAt: string | null
  /** Snapshot of the draft's `updated_at`; the optimistic-concurrency token. */
  updatedAt: string | null
}

export interface DraftReviewEvent {
  id: string
  organizationId: string
  draftId: string
  actorId: string
  action: ReviewAction
  note: string | null
  createdAt: string
}

export interface ReviewerSummary {
  repId: string
  name: string
  role: OrganizationRole
}

export class ReviewNotFoundError extends Error {
  constructor(message = 'Draft not found') {
    super(message)
    this.name = 'ReviewNotFoundError'
  }
}

/** 403 — wrong org, or the caller's role may not perform this action. */
export class ReviewForbiddenError extends Error {
  constructor(message = 'Not authorized') {
    super(message)
    this.name = 'ReviewForbiddenError'
  }
}

/** 400 — malformed body or a missing required field. */
export class ReviewValidationError extends Error {
  constructor(message = 'Invalid review request') {
    super(message)
    this.name = 'ReviewValidationError'
  }
}

/** 409 — illegal state transition or a stale draft version. */
export class ReviewConflictError extends Error {
  readonly currentUpdatedAt: string | null
  constructor(message = 'Review state conflict', currentUpdatedAt: string | null = null) {
    super(message)
    this.name = 'ReviewConflictError'
    this.currentUpdatedAt = currentUpdatedAt
  }
}

export interface DecideReviewInput {
  reviewerId?: string | null
  note?: string | null
  /** Required for `approve`; must equal the stored draft `updated_at`. */
  expectedUpdatedAt?: string
  now?: Date
}

export interface ReviewDecisionResult {
  state: DraftReviewState
  event: Omit<DraftReviewEvent, 'id'>
}

function isOrgAdmin(actor: ReviewActor): boolean {
  return actor.role === 'OWNER' || actor.role === 'ADMIN'
}

/**
 * Pure state machine + permission check. No I/O, so the whole contract is
 * testable without a database.
 *
 *   none ──submit(owner)──▶ in_review ──approve(reviewer)──▶ approved
 *    ▲                        │
 *    └──submit(owner)─────────┘
 *   changes_requested ◀─request_changes(reviewer)─ in_review
 *
 * Approval is optimistic-concurrency guarded: `expectedUpdatedAt` is mandatory
 * and must match the stored `updatedAt`, otherwise ReviewConflictError.
 */
export function decideReviewAction(
  current: DraftReviewState,
  actor: ReviewActor,
  action: ReviewAction,
  input: DecideReviewInput = {},
): ReviewDecisionResult {
  if (actor.organizationId !== current.organizationId) {
    throw new ReviewForbiddenError('Cross-organization access')
  }

  const nowIso = (input.now ?? new Date()).toISOString()
  const isOwner = actor.repId === current.ownerRepId
  const isReviewer = actor.repId === current.reviewerId
  const note = input.note ?? null

  let next: DraftReviewState

  switch (action) {
    case 'assign': {
      if (!isOwner && !isOrgAdmin(actor)) {
        throw new ReviewForbiddenError('Only the draft owner or an org admin may assign a reviewer')
      }
      const reviewerId = input.reviewerId ?? null
      if (reviewerId !== null && reviewerId.trim() === '') {
        throw new ReviewValidationError('reviewerId cannot be empty')
      }
      next = { ...current, reviewerId }
      break
    }

    case 'submit': {
      if (!isOwner) {
        throw new ReviewForbiddenError('Only the draft owner may submit for review')
      }
      if (current.reviewStatus !== 'none' && current.reviewStatus !== 'changes_requested') {
        throw new ReviewConflictError(`Cannot submit from review_status '${current.reviewStatus}'`)
      }
      next = {
        ...current,
        reviewStatus: 'in_review',
        submittedForReviewAt: nowIso,
        reviewedAt: null,
      }
      break
    }

    case 'approve':
    case 'request_changes': {
      if (!isReviewer && !isOrgAdmin(actor)) {
        throw new ReviewForbiddenError('Only the assigned reviewer or an org admin may review')
      }
      if (current.reviewStatus !== 'in_review') {
        throw new ReviewConflictError(`Cannot ${action} from review_status '${current.reviewStatus}'`)
      }
      if (action === 'approve') {
        if (!input.expectedUpdatedAt) {
          throw new ReviewValidationError('expectedUpdatedAt is required to approve')
        }
        if (
          current.updatedAt &&
          Date.parse(input.expectedUpdatedAt) !== Date.parse(current.updatedAt)
        ) {
          throw new ReviewConflictError('Draft changed since this review started', current.updatedAt)
        }
      }
      next =
        action === 'approve'
          ? { ...current, reviewStatus: 'approved', reviewedAt: nowIso, reviewNote: null }
          : { ...current, reviewStatus: 'changes_requested', reviewedAt: nowIso, reviewNote: note }
      break
    }

    default:
      throw new ReviewValidationError(`Unknown review action '${String(action)}'`)
  }

  return {
    state: next,
    event: {
      organizationId: current.organizationId,
      draftId: current.draftId,
      actorId: actor.repId,
      action,
      note,
      createdAt: nowIso,
    },
  }
}

// ─── Persistence interface ──────────────────────────────────────────────────

export interface SetReviewerInput {
  draftId: string
  actor: ReviewActor
  reviewerId: string | null
  now?: Date
}

export interface SubmitForReviewInput {
  draftId: string
  actor: ReviewActor
  now?: Date
}

export interface ReviewDecisionInput {
  draftId: string
  actor: ReviewActor
  decision: ReviewDecision
  note?: string | null
  expectedUpdatedAt?: string
  now?: Date
}

/**
 * Persistence contract for draft collaboration. The Supabase implementation
 * lives in `src/lib/store` (coordinator-owned); the route never touches the
 * database directly. Every method enforces the actor's organization: a draft
 * belonging to another organization is forbidden, never silently empty.
 */
export interface AssignmentStore {
  getReviewState(draftId: string, actor: ReviewActor): Promise<DraftReviewState | null>
  setReviewer(input: SetReviewerInput): Promise<DraftReviewState>
  submitForReview(input: SubmitForReviewInput): Promise<DraftReviewState>
  review(input: ReviewDecisionInput): Promise<DraftReviewState>
  listEvents(draftId: string, actor: ReviewActor): Promise<DraftReviewEvent[]>
  getReviewersForOrg(organizationId: string): Promise<ReviewerSummary[]>
}

// ─── In-memory implementation (default + tests) ─────────────────────────────

export interface InMemoryAssignmentStoreOptions {
  drafts?: DraftReviewState[]
  events?: DraftReviewEvent[]
  /** Flat fixture list, returned for every org unless `setReviewers` overrides one. */
  reviewers?: ReviewerSummary[]
  generateId?: () => string
}

let idCounter = 0
function defaultGenerateId(): string {
  idCounter += 1
  return `mem-${idCounter.toString(36)}`
}

export class InMemoryAssignmentStore implements AssignmentStore {
  private readonly drafts = new Map<string, DraftReviewState>()
  private readonly events: DraftReviewEvent[] = []
  private readonly reviewers = new Map<string, ReviewerSummary[]>()
  private readonly defaultReviewers: ReviewerSummary[]
  private readonly generateId: () => string

  constructor(options: InMemoryAssignmentStoreOptions = {}) {
    for (const draft of options.drafts ?? []) this.drafts.set(draft.draftId, { ...draft })
    for (const event of options.events ?? []) this.events.push({ ...event })
    this.defaultReviewers = (options.reviewers ?? []).map((reviewer) => ({ ...reviewer }))
    this.generateId = options.generateId ?? defaultGenerateId
  }

  /** Test/fixture helper: declare which reviewers belong to an organization. */
  setReviewers(organizationId: string, reviewers: ReviewerSummary[]): void {
    this.reviewers.set(organizationId, [...reviewers])
  }

  private reviewersFor(organizationId: string): ReviewerSummary[] {
    return this.reviewers.get(organizationId) ?? this.defaultReviewers
  }

  private requireDraft(draftId: string): DraftReviewState {
    const draft = this.drafts.get(draftId)
    if (!draft) throw new ReviewNotFoundError()
    return draft
  }

  private assertSameOrg(draft: DraftReviewState, actor: ReviewActor): void {
    if (draft.organizationId !== actor.organizationId) {
      throw new ReviewForbiddenError('Cross-organization access')
    }
  }

  async getReviewState(draftId: string, actor: ReviewActor): Promise<DraftReviewState | null> {
    const draft = this.drafts.get(draftId)
    if (!draft) return null
    this.assertSameOrg(draft, actor)
    return { ...draft }
  }

  async setReviewer(input: SetReviewerInput): Promise<DraftReviewState> {
    const draft = this.requireDraft(input.draftId)
    this.assertSameOrg(draft, input.actor)
    if (input.reviewerId) {
      const known = this.reviewersFor(draft.organizationId)
      if (known.length > 0 && !known.some((r) => r.repId === input.reviewerId)) {
        throw new ReviewForbiddenError('Reviewer is not in this organization')
      }
    }
    return this.transition(draft, input.actor, 'assign', {
      reviewerId: input.reviewerId,
      now: input.now,
    })
  }

  async submitForReview(input: SubmitForReviewInput): Promise<DraftReviewState> {
    const draft = this.requireDraft(input.draftId)
    this.assertSameOrg(draft, input.actor)
    return this.transition(draft, input.actor, 'submit', { now: input.now })
  }

  async review(input: ReviewDecisionInput): Promise<DraftReviewState> {
    const draft = this.requireDraft(input.draftId)
    this.assertSameOrg(draft, input.actor)
    return this.transition(draft, input.actor, input.decision, {
      note: input.note,
      expectedUpdatedAt: input.expectedUpdatedAt,
      now: input.now,
    })
  }

  private transition(
    draft: DraftReviewState,
    actor: ReviewActor,
    action: ReviewAction,
    input: DecideReviewInput,
  ): DraftReviewState {
    const decision = decideReviewAction(draft, actor, action, input)
    this.drafts.set(draft.draftId, decision.state)
    this.events.push({ ...decision.event, id: this.generateId() })
    return { ...decision.state }
  }

  async listEvents(draftId: string, actor: ReviewActor): Promise<DraftReviewEvent[]> {
    const draft = this.requireDraft(draftId)
    this.assertSameOrg(draft, actor)
    return this.events
      .filter((event) => event.draftId === draftId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((event) => ({ ...event }))
  }

  async getReviewersForOrg(organizationId: string): Promise<ReviewerSummary[]> {
    return this.reviewersFor(organizationId).map((reviewer) => ({ ...reviewer }))
  }
}

let configured: AssignmentStore = new InMemoryAssignmentStore()

/** The store the review route resolves. Swap with the Supabase implementation. */
export function getAssignmentStore(): AssignmentStore {
  return configured
}

/**
 * Production wiring hook. The coordinator implements `AssignmentStore` in
 * `src/lib/store` against `content_drafts` / `content_draft_review_events`
 * and calls this once at module load.
 */
export function configureAssignmentStore(store: AssignmentStore): void {
  configured = store
}
