# Relay V13 — Communication Audit & Feedback Intelligence

Agent 2 (Communication Audit & Feedback Intelligence), branch `v13-a2`, baseline `27d5ab3a`.

## 1. What already existed (reuse map)

| Capability | Where | Reused? |
|---|---|---|
| Human message scoring (1–5 + classification) | `message_evaluations` table — `supabase/migrations/20261025120002_review_evaluations.sql:5`; writer `recordMessageEvaluation` — `src/lib/admin/evaluations.ts:39`; sampler `sampleMessagesForReview` — `src/lib/admin/evaluations.ts:21`; metrics `messageReviewStats` — `src/lib/admin/evaluations.ts:70` | No — it is a manager-only scoring surface, unique per reviewer, and stores no approved alternative or coaching note. A rep flag + approval workflow does not fit its shape. |
| Coaching task surface | `assigned_tasks` — `supabase/migrations/20261031120000_assigned_tasks.sql:4`; canonical writer `createAssignedTask` — `src/lib/tasks/assigned-tasks.ts:158` | **Yes** — approval with a coaching note opens one `REVIEW` task. |
| Auto-coaching triggers | `src/lib/training/coaching.ts:115` (`maybeOpenCoachingFromReview`), `:143` (`maybeOpenCoachingFromOutcome`); `executeCoachingTask` — `src/lib/execution/service.ts:609`; `planCoachingTask` — `src/lib/execution/workflows.ts:358` | **Yes** — same canonical task writer and idempotent find-first pattern. |
| BD Academy / training program | `training_progress` — `supabase/migrations/20261209120000_bd_training_program.sql`; `src/lib/training/service.ts`, `src/lib/training/coaching.ts` | Referenced only. No Academy surface exists to attach message feedback to. |
| Recommendation feedback state machine | `src/lib/brain/feedback.ts:1` (`accepted`/`edited`/`dismissed`/`rejected`) | No — different subject (recommendations), no message/rep link. |
| Human feedback → `sales_memory` | `recordHumanFeedback` — `src/lib/execution/service.ts:665` | No — free-form memory, no approval/status/dedupe. |
| Edit learning | `src/lib/relay/edit-learning.ts:14` (`classifySendDisposition`, `inferFeedbackReasons`) | No — implicit edit deltas, not an explicit flag. |
| Content-domain feedback | `content_draft_feedback` — `supabase/migrations/0028_content_feedback_learning.sql`; `src/app/api/content/drafts/[id]/feedback/route.ts` | No — content drafts, not lead outreach. |
| Authorization authority | `resolveOperationalScope` — `src/lib/operations/scope.ts:22`; `canOpenLead` — `:50`; `effectiveRepIds` — `:77`; `getAuthContext` — `src/lib/auth/organization.ts` | **Yes** — tenant + team scope. |

**Smallest reuse path:** one new org-scoped `message_feedback` table + the existing canonical task writer. No new dependency, no new coaching table, no change to `message_evaluations`.

## 2. What was added

- **Migration** `supabase/migrations/20261215000000_v13_feedback.sql`
  - `message_feedback`: one row per `(organization_id, message_id)` — the dedupe key.
  - `signal_type` ∈ `HUMAN_PREFERENCE | BUSINESS_OUTCOME`; `status` ∈ `OPEN | APPROVED | DISMISSED`.
  - `reason` (1–280), `approved_text` (≤4000), `coaching_note` (≤2000), `reviewed_by`, `reviewed_at`.
  - Org-scoped RLS (select/insert/update), **no delete policy** — audit rows are append-only.
- **Service** `src/lib/relay/feedback.ts`
  - `flagWeakMessage` — rep (or manager on the rep's message) flags one generated/sent outbound message. Idempotent: a repeat returns `created: false` and inserts nothing. Rejects inbound/empty messages and cross-tenant messages.
  - `reviewFeedback` — manager/admin/owner only, canonical team scope. Approve requires a non-empty alternative; optional coaching note opens **one** idempotent `REVIEW` task (`Coach — weak outreach message <id>`) through `createAssignedTask`. Dismiss needs no alternative.
  - `listLeadFeedback` — Lead 360 scope (`canOpenLead`).
  - `listManagerFeedback` — manager queue across `resolveOperationalScope`, with rep name, message snippet, and the **real business outcome derived separately** from `leads.status`.
  - `deriveBusinessOutcome` — pure mapping (`won` / `lost`|`dead`|`no` / `replied` / `open`). Never inferred from a flag.
- **APIs**
  - `POST /api/leads/[id]/feedback` — create flag (201) or dedupe (200).
  - `GET /api/leads/[id]/feedback` — flags for one lead (Lead 360 scope).
  - `POST /api/leads/[id]/feedback/review` — manager approve/dismiss.
  - `GET /api/manager/feedback` — manager queue (manager/admin/owner only).
- **UI** `src/app/(app)/manager/feedback/page.tsx` + `src/components/manager/feedback-review.tsx`
  - Lists flags with status, rep, lead, message snippet, reason, and separate **Human preference** / **Won/Lost/Replied/Open** chips.
  - Approve form (alternative + optional coaching note) and Dismiss. Uses the existing V4 primitives (`V4Panel`, `V4Chip`, `Button`, `Textarea`).

### Human preference vs business outcome

A flag is always `HUMAN_PREFERENCE`. The recorded business outcome is **not stored on the feedback row** — it is derived from `leads.status` at read time and labelled separately in the UI. `BUSINESS_OUTCOME` exists on `signal_type` so the existing outcome-learning writer (`src/lib/brain/outcomes.ts`) can record real results here without conflating them with a judgement. No code path writes `BUSINESS_OUTCOME` yet; wiring it means editing `src/app/api/leads/[id]/outcome/route.ts`, which Agent 2 does not own (see §4).

## 3. Tests

`npx vitest run tests/v13-feedback.test.ts` → **21 passed**.

Coverage: pure outcome mapping; flag create/dedupe/authz/tenant/inbound rejection; manager approve/dismiss/scope/cross-lead 404; one-task coaching link; manager queue scoping + separate business outcome; API 401/400/201/200/403; migration contract (dedupe key, discriminator, RLS, no delete).

Typecheck: `npx tsc --noEmit -p tsconfig.typecheck.json` clean. ESLint clean on all new files.

## 4. Blocked — the real production audit is INCOMPLETE

Production read access is blocked (no prod DB/SSH credentials), so **no production data was read and the audit below has not run**. The infrastructure is ready; the measurement is not.

**Owner action to unblock:** grant read-only production DB access to the Agent 2 session (or run the query below and paste the result into this doc). Concretely: provide `SERVICE_DATABASE_URL` / prod read credentials for the `scout` schema, or execute:

```sql
select
  f.signal_type,
  f.status,
  count(*) as flags,
  count(f.approved_text) as approved,
  count(f.coaching_note) as coached,
  count(*) filter (where l.status = 'won') as lead_won,
  count(*) filter (where l.status in ('lost','dead','no')) as lead_lost
from message_feedback f
join leads l on l.id = f.lead_id and l.organization_id = f.organization_id
group by 1, 2 order by 1, 2;
```

Also blocked / not done (needs an owner decision, not credentials):

1. **Nav entry.** `/manager/feedback` is reachable by URL only. Wiring it into `V4AppShell` means editing a shared file (`src/components/v4/v4-app-shell.tsx`), which Agent 2 does not own.
2. **`BUSINESS_OUTCOME` writer.** Connecting `recordLeadOutcomeLearning` to `message_feedback` requires editing `src/app/api/leads/[id]/outcome/route.ts` (owned by another agent). Until then real outcomes are surfaced read-only via `deriveBusinessOutcome`.
3. **Rep-facing flag control.** The API exists; no lead-workspace button was added because `src/components/lead-workspace*` is owned by another agent.
