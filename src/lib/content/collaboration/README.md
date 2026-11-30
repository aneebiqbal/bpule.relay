# Draft collaboration (J3)

Reviewer assignment + approval sign-off on Studio drafts. All persistence goes
through one interface so the API route is database-agnostic.

- Migration: `supabase/migrations/20261129070000_draft_collaboration.sql`
- State machine + in-memory store: `store.ts` (this directory)
- API: `src/app/api/content/drafts/[id]/review/route.ts`
- UI: `src/components/collaboration/DraftReviewPanel.tsx`

## State machine

`review_status` is separate from `content_drafts.status` (publishing lifecycle):
a draft can be `status='ready'` and `review_status='in_review'`.

```
none ──submit (owner)──▶ in_review ──approve (reviewer/admin)──▶ approved
 ▲                         │
 └──submit (owner)─────────┘
changes_requested ◀──request_changes (reviewer/admin)── in_review
assign (owner/admin) may set/clear reviewer_id in any state.
```

Permissions:

- submit/resubmit: draft owner only (the persona's rep).
- approve/request_changes: assigned reviewer, or org `OWNER`/`ADMIN`.
- assign: draft owner, or org `OWNER`/`ADMIN`; target must belong to the org.
- Any actor whose `organizationId` differs from the draft's is forbidden (403).

Approval is optimistic-concurrency guarded: `expectedUpdatedAt` is required and
must equal the stored draft `updated_at`, otherwise 409.

## Store interface (coordinator wires this)

```ts
interface AssignmentStore {
  getReviewState(draftId: string, actor: ReviewActor): Promise<DraftReviewState | null>
  setReviewer(input: { draftId: string; actor: ReviewActor; reviewerId: string | null; now?: Date }): Promise<DraftReviewState>
  submitForReview(input: { draftId: string; actor: ReviewActor; now?: Date }): Promise<DraftReviewState>
  review(input: { draftId: string; actor: ReviewActor; decision: 'approve'|'request_changes'; note?: string|null; expectedUpdatedAt?: string; now?: Date }): Promise<DraftReviewState>
  listEvents(draftId: string, actor: ReviewActor): Promise<DraftReviewEvent[]>
  getReviewersForOrg(organizationId: string): Promise<ReviewerSummary[]>
}
```

Types (`ReviewStatus`, `ReviewAction`, `ReviewActor`, `DraftReviewState`,
`DraftReviewEvent`, `ReviewerSummary`) and the errors (`ReviewNotFoundError`,
`ReviewForbiddenError`, `ReviewValidationError`, `ReviewConflictError`) are
exported from `store.ts`. The pure transition function `decideReviewAction`
holds all rules; the Supabase implementation should delegate to it.

### Wiring

The default binding is `InMemoryAssignmentStore`. Implement the interface
against `content_drafts` / `content_draft_review_events` in `src/lib/store` and
install it once:

```ts
import { configureAssignmentStore } from '@/lib/content/collaboration/store'
configureAssignmentStore(new SupabaseAssignmentStore(/* existing store/client */))
```

The route resolves through `getAssignmentStore()`; never import the store
implementation from the route.

## API

`GET /api/content/drafts/[id]/review` → `{ state, events, reviewers }`

`POST /api/content/drafts/[id]/review`
Body: `{ action: 'assign'|'submit'|'approve'|'request_changes', reviewerId?, note?, expectedUpdatedAt? }`
→ `{ state }`; errors 400/403/404/409 with `{ error, currentUpdatedAt? }`.

## Notifications

Transitions notify through the existing writer `notifyOnce`
(`src/lib/notifications/deliver.ts`) — no second notification system. Types
`draft_reviewer_assigned`, `draft_review_requested`, `draft_changes_requested`,
`draft_approved`; they currently classify as `system` until
`categoryForType` learns them.

## Tests

- `tests/collaboration-contracts.test.ts` — pure state machine/permissions.
- `tests/collaboration-live.test.ts` — disposable DB: CHECK constraint,
  cross-org RLS, stale-version conditional update, attribution across a pool
  refresh. Skips unless `RELAY_TEST_DATABASE=1` and `SERVICE_DATABASE_URL` are
  set (registered in `vitest.live.config.mts`).
