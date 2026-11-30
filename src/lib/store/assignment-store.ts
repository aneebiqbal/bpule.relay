/**
 * PostgreSQL-backed `AssignmentStore` for draft collaboration.
 *
 * The pure state machine and permission rules live in
 * `src/lib/content/collaboration/store.ts`; this class only reads and writes
 * the rows. Organization scoping is enforced twice: RLS hides another
 * organization's rows, and the explicit comparison below turns a mismatch into
 * a forbidden error rather than a silent "not found".
 */
import type { DbClient } from '@/lib/db/types'
import {
  ReviewForbiddenError,
  ReviewNotFoundError,
  decideReviewAction,
  type AssignmentStore,
  type DraftReviewEvent,
  type DraftReviewState,
  type ReviewAction,
  type ReviewActor,
  type ReviewDecisionInput,
  type ReviewerSummary,
  type SetReviewerInput,
  type SubmitForReviewInput,
} from '@/lib/content/collaboration/store'

const DRAFT_COLUMNS = [
  'id',
  'organization_id',
  'persona_id',
  'updated_at',
  'reviewer_id',
  'review_status',
  'review_note',
  'submitted_for_review_at',
  'reviewed_at',
].join(', ')

export function createSupabaseAssignmentStore(client: DbClient): AssignmentStore {
  async function loadState(draftId: string, actor: ReviewActor): Promise<DraftReviewState> {
    const { data, error } = await client
      .from('content_drafts')
      .select(DRAFT_COLUMNS)
      .eq('id', draftId)
      .maybeSingle()
    if (error) throw error
    if (!data) throw new ReviewNotFoundError()
    if (data.organization_id !== actor.organizationId) {
      throw new ReviewForbiddenError('Cross-organization access')
    }

    const { data: persona, error: personaError } = await client
      .from('content_personas')
      .select('rep_id')
      .eq('id', data.persona_id)
      .maybeSingle()
    if (personaError) throw personaError
    if (!persona) throw new ReviewNotFoundError()

    return {
      draftId: data.id as string,
      organizationId: data.organization_id as string,
      ownerRepId: persona.rep_id as string,
      reviewerId: (data.reviewer_id as string) ?? null,
      reviewStatus: (data.review_status as DraftReviewState['reviewStatus']) ?? 'none',
      reviewNote: (data.review_note as string) ?? null,
      submittedForReviewAt: (data.submitted_for_review_at as string) ?? null,
      reviewedAt: (data.reviewed_at as string) ?? null,
      updatedAt: (data.updated_at as string) ?? null,
    }
  }

  async function persist(state: DraftReviewState, event: Omit<DraftReviewEvent, 'id'>): Promise<void> {
    const { error } = await client
      .from('content_drafts')
      .update({
        reviewer_id: state.reviewerId,
        review_status: state.reviewStatus,
        review_note: state.reviewNote,
        submitted_for_review_at: state.submittedForReviewAt,
        reviewed_at: state.reviewedAt,
      })
      .eq('id', state.draftId)
    if (error) throw error

    const { error: eventError } = await client
      .from('content_draft_review_events')
      .insert({
        organization_id: event.organizationId,
        draft_id: event.draftId,
        actor_id: event.actorId,
        action: event.action,
        note: event.note,
      })
    if (eventError) throw eventError
  }

  async function act(
    draftId: string,
    actor: ReviewActor,
    action: ReviewAction,
    input: { reviewerId?: string | null; note?: string | null; expectedUpdatedAt?: string; now?: Date } = {},
  ): Promise<DraftReviewState> {
    const current = await loadState(draftId, actor)
    const { state, event } = decideReviewAction(current, actor, action, input)
    await persist(state, event)
    return state
  }

  return {
    async getReviewState(draftId, actor) {
      return loadState(draftId, actor)
    },

    async setReviewer({ draftId, actor, reviewerId, now }: SetReviewerInput) {
      return act(draftId, actor, 'assign', { reviewerId, now })
    },

    async submitForReview({ draftId, actor, now }: SubmitForReviewInput) {
      return act(draftId, actor, 'submit', { now })
    },

    async review({ draftId, actor, decision, note, expectedUpdatedAt, now }: ReviewDecisionInput) {
      return act(draftId, actor, decision, { note, expectedUpdatedAt, now })
    },

    async listEvents(draftId, actor): Promise<DraftReviewEvent[]> {
      const state = await loadState(draftId, actor)
      const { data, error } = await client
        .from('content_draft_review_events')
        .select('*')
        .eq('draft_id', state.draftId)
        .order('created_at', { ascending: false })
        .limit(100)
      if (error) throw error
      return (data ?? []).map((row) => ({
        id: row.id as string,
        organizationId: row.organization_id as string,
        draftId: row.draft_id as string,
        actorId: row.actor_id as string,
        action: row.action as ReviewAction,
        note: (row.note as string) ?? null,
        createdAt: row.created_at as string,
      }))
    },

    async getReviewersForOrg(organizationId): Promise<ReviewerSummary[]> {
      const { data, error } = await client
        .from('reps')
        .select('id, name, role')
        .eq('organization_id', organizationId)
        .limit(200)
      if (error) throw error

      // The authoritative role is `organization_roles`; `reps.role` is the
      // legacy admin/rep/sourcer flag and must not be compared against the
      // OWNER/ADMIN/MANAGER/MEMBER names.
      const { data: membershipRoles } = await client
        .from('organization_roles')
        .select('person_id, role')
        .eq('organization_id', organizationId)
        .limit(500)
      const roleByRep = new Map((membershipRoles ?? []).map((row) => [row.person_id as string, row.role as string]))

      return (data ?? []).map((row) => {
        const legacy = row.role as string
        const role = (roleByRep.get(row.id as string)
          ?? (legacy === 'admin' ? 'ADMIN' : 'MEMBER')) as ReviewerSummary['role']
        return { repId: row.id as string, name: row.name as string, role }
      })
    },
  }
}
