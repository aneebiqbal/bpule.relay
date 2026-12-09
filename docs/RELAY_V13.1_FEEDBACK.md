# RELAY V13.1 — Feedback workflow closure (Agent 1)

Branch `v131-a1`, base `1acbb623`. Contract: `docs/RELAY_V13.1_CONTRACT.md` (fixed).
This document records the real starting state, what this branch adds, what it
reuses, and what still needs a browser to verify.

## 1. Starting state (verified, before this branch)

| Capability | Where | Status |
|---|---|---|
| Rep/manager weak-message flag writer | `src/lib/relay/feedback.ts` `flagWeakMessage` (L121) | existed |
| Manager approve/dismiss writer | `src/lib/relay/feedback.ts` `reviewFeedback` (L179) | existed |
| Lead-scoped flag read | `listLeadFeedback` (L293) | existed |
| Manager queue read | `listManagerFeedback` (L327) | existed |
| Flag API | `src/app/api/leads/[id]/feedback/route.ts` | existed |
| Review API | `src/app/api/leads/[id]/feedback/review/route.ts` | existed |
| Manager queue API | `src/app/api/manager/feedback/route.ts` | existed |
| Manager page + review UI | `src/app/(app)/manager/feedback/page.tsx`, `src/components/manager/feedback-review.tsx` | existed, snippet-only, no history |
| Manager nav | `src/lib/navigation/relay-shell-nav.ts:140` (Work → Feedback) | already wired |
| Migration | `supabase/migrations/20261215000000_v13_feedback.sql` | existed, **no `category`** |
| Rep-facing flag control | — | **absent** |
| Rep notification on review | — | **absent** |
| Approve → learning preference | — | **absent** |
| `src/lib/relay/learning.ts` (Agent 2) | — | **absent on this branch** |

## 2. What this branch adds

### 2.1 Category on flags
- New pure module `src/lib/relay/feedback-categories.ts`: the ten `LearningCategory`
  values, human labels, and `isFeedbackCategory`. Client-safe (no server imports).
- `src/lib/relay/feedback.ts` re-exports it and stores `category` on
  `message_feedback` (`MessageFeedbackRow.category`).
- New migration `supabase/migrations/20261215100000_v131_feedback_category.sql`:
  additive `category text` + check constraint (null allowed for legacy rows).
- Flag API validates `category` and returns `400` on an unknown value.

### 2.2 Rep-facing flag control (conversation workspace)
- New `src/components/conversation/message-flag.tsx`:
  - `useLeadFeedback(leadId)` — one `GET /api/leads/[id]/feedback` per surface,
    keyed by message id.
  - `MessageFlagControl` — one click opens a category select + short reason
    (280 chars), POSTs to the existing flag API, then reloads in place.
  - When a flag exists it renders the status chip, category, the manager's
    approved alternative, the coaching note, and a deep link to the canonical
    REVIEW task.
- Mounted on outbound turns in `src/components/conversation/lead-conversation.tsx`
  (Conversation tab) and on outbound rows in the Overview History timeline in
  `src/components/lead-workspace-simple.tsx`. No new page, no new route.

### 2.3 Manager review queue completed
- `src/components/manager/feedback-review.tsx`:
  - Queue shows the **full original message** (`messageText`), the rep's reason,
    the category chip, status and the separately-derived business outcome.
  - Approve (approved alternative, required) and Dismiss both remain.
  - Reviewed flags move to an append-only **Review history** section
    (approved text, coaching note, reviewer, timestamp). Reviews are never
    edited or deleted (table has no delete policy).
- `listManagerFeedback` now returns `category` and `messageText`.

### 2.4 Rep visibility + notification
- `reviewFeedback` writes one canonical notification through
  `notifyOnce` (`src/lib/notifications/deliver.ts`), type `feedback_reviewed`,
  deep-linked to `/leads/{leadId}`, deduped per flag. Fires on approve and
  dismiss. It lands in the existing notification center under the System
  category (the shared `categoryForType` map was not modified).
- The lead workspace surfaces the reviewed state and approved alternative
  directly on the message (see 2.2), so the rep sees it without opening the
  notification.

### 2.5 Coaching task completion
- The existing canonical REVIEW task (created by `openMessageCoachingTask`) is
  already visible and completable at `/tasks` (`QuickComplete` +
  `TaskDetailDrawer` Complete) and via the task notification deep link.
- `listLeadFeedback` now attaches `coachingTask` (`id`, `status`) so the rep's
  lead workspace shows a `Coaching task (open) →` link to
  `/tasks?task=assigned:{id}`.

### 2.6 Approve → learning preference (guarded)
- `src/lib/relay/learning-bridge.ts` (new) lazily loads Agent 2's
  `@/lib/relay/learning` and calls `recordCommunicationPreference` with:
  - `category` = the flag's category,
  - `preference` = the approved text clipped to 500 chars (contract bound),
  - `profileId` = `messages.sender_profile_id` → `leads.sender_profile_id`,
  - `channel` = `upwork` | `email` | `linkedin` derived from message type,
  - `objective` = `leads.commercial_state.objective`,
  - `sourceFeedbackId` = the feedback id.
- The module is **absent on this branch**, so the loader uses a non-literal
  dynamic import and a `try/catch`: a missing module is a no-op and never fails
  a review. When Agent 2 lands `learning.ts`, the same call resolves normally.
  Verified both ways: `next build` passes with the module absent, and a
  temporary stub module was bundled into the server chunk (then removed),
  proving the dynamic import resolves when the file exists.
- `src/lib/relay/learning.ts` was **not** created or edited (Agent 2 owns it).

## 3. Reuse map (nothing new invented)

| Need | Reused |
|---|---|
| Flag/review writes | existing `message_feedback` table + `flagWeakMessage` / `reviewFeedback` |
| Rep notification | `notifyOnce` (`src/lib/notifications/deliver.ts`) + `notifications` table + `NotificationCenter` / `/notifications` |
| Coaching task | `createAssignedTask` (`src/lib/tasks/assigned-tasks.ts`), kind `REVIEW`, `/tasks` surface |
| Learning | Agent 2's `recordCommunicationPreference` via `learning-bridge.ts` |
| Lead access control | `canOpenLead` / `resolveOperationalScope` / `repInScope` |
| Categories | `LearningCategory` values from the fixed contract |

No new dependencies. No new notification system. No new outcome table.

## 4. Tests

`tests/v13-feedback.test.ts` (extended, 33 passing):
- category stored / unknown category ignored / API rejects unknown category;
- approve records a bounded preference with profile/channel/objective and
  notifies the rep; no category → no preference; learning unavailable → review
  still succeeds; dismiss notifies too;
- `listLeadFeedback` returns category + approved text + coaching task;
- `listManagerFeedback` returns full message text and append-only reviewed
  history;
- migration contract for the new `category` column.

Run: `npx vitest run tests/v13-feedback.test.ts` · `npx tsc --noEmit` (clean).

## 5. Needs browser verification

1. Rep: open a lead → Conversation tab → flag an outbound message; confirm the
   category + reason panel, the flagged state, and that it appears in the
   manager queue.
2. Rep: Overview → History → flag control on a sent row.
3. Manager: Work → Feedback → approve with an alternative; confirm the rep gets
   a notification and sees the approved alternative + coaching note on the
   message and in the lead workspace.
4. Rep: open the `Coaching task (open) →` link and complete it at `/tasks`.
5. Manager: confirm reviewed flags appear under Review history and are not
   editable.
6. After Agent 2 lands `learning.ts`: confirm an approval writes one
   `communication_preferences` row (idempotent on `source_feedback_id`) and that
   the preference renders in the next brief.

## 6. Gaps / blockers

- **`src/lib/relay/learning.ts` is absent on this branch.** The guarded loader
  keeps the build green and the review path working; the preference write is
  verified against a mocked bridge, not the real module. Agent 2 must land the
  module and the `communication_preferences` migration before §2.6 is live.
- The `feedback_reviewed` notification renders under the **System** category
  because the shared `categoryForType` map was left untouched (shared file).
- `next build` (Turbopack, the default) **passes** on this branch when the
  worktree has a real `node_modules`. In this sandbox the worktree's
  `node_modules` is a symlink to the main checkout, which Turbopack rejects
  (`Symlink [project]/node_modules is invalid`); copying the directory locally
  made the build pass (`EXIT:0`). `next build --webpack` hits an unrelated
  pre-existing `node:crypto` scheme error in
  `src/lib/scoring-v4/opportunity-key.ts` (untouched by this branch).
- The guarded loader emits a webpack `Critical dependency: the request of a
  dependency is an expression` **warning** (not an error). It is the cost of an
  optional module; Turbopack compiles it silently.
