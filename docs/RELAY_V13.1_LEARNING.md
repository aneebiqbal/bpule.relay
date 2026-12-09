# Relay V13.1 — Communication-Preference Learning

Agent 2 (Canonical Learning Integration), branch `v131-a2`, base `1acbb623`.
Contract: `docs/RELAY_V13.1_CONTRACT.md` §1. This document records the reuse
audit, the implementation, the injection point, reversibility and non-goals.

## 1. Reuse audit — what already owned learning

| Authority | Where | Verdict |
|---|---|---|
| `message_evaluations` | table `supabase/migrations/20261025120002_review_evaluations.sql:5`; writer `recordMessageEvaluation` `src/lib/admin/evaluations.ts:39`; stats `messageReviewStats` `:70` | **Not reused.** Manager-only 1–5 scoring, unique per reviewer, no approved alternative or coaching note. A rep flag + approval workflow does not fit its shape. |
| `message_feedback` | table `supabase/migrations/20261215000000_v13_feedback.sql:19`; `flagWeakMessage` `src/lib/relay/feedback.ts:121`; `reviewFeedback` `:179` | **Reused as the source.** A preference records from approved feedback; `source_feedback_id` is the audit link and the idempotence key. |
| Recommendation feedback state machine | `src/lib/brain/feedback.ts:1` (`accepted`/`edited`/`dismissed`/`rejected`) | **Not reused.** Different subject (recommendations), and its hard rule — a feedback event never mutates a preference — is the same rule this module follows. |
| Edit learning | `src/lib/relay/edit-learning.ts:14` (`classifySendDisposition`), `:220` (`accumulateEditSignals`) | **Referenced, not written.** Implicit edit deltas are evidence for a *proposal*; they never auto-write a preference. |
| `sales_memory` | table `supabase/migrations/0036_relay_intelligence.sql:157`; writer `recordHumanFeedback` `src/lib/execution/service.ts:667`; store `addSalesMemory` `src/lib/store/supabase-store.ts:6151` | **Not reused.** Free-form recommendation memory, no approval/status/dedupe/scope. |
| Coaching | `src/lib/training/coaching.ts:115` (`maybeOpenCoachingFromReview`), `:143` (`maybeOpenCoachingFromOutcome`); `assigned_tasks` table `supabase/migrations/20261031120000_assigned_tasks.sql:4` | **Reused read-only.** A manager approval with a note already opens one idempotent `REVIEW` task. No new coaching table. |
| Outcome learning | `src/lib/brain/outcomes.ts:57` (`recordLeadOutcomeLearning`), `decision_history` | **Reused read-only.** Real won/lost/replied outcomes and the bounded cadence proposal stay here. No second outcome table. |
| Identity | `resolveRecipientIdentity` `src/lib/identity/contract.ts:62` | **Reused read-only.** Identity corrections never become writing preferences. |

**Smallest reuse path:** one new org-scoped `communication_preferences` table
(advisory only) + the existing `message_feedback` source + the existing coaching
and outcome authorities. No new dependency, no new outcome/response/coaching
table, no change to `message_evaluations` or `sales_memory`.

## 2. Contract implementation

**Migration** `supabase/migrations/20261215010000_v131_communication_preferences.sql`

- `communication_preferences` with the fixed columns: `organization_id` (RLS),
  nullable `profile_id` / `channel` / `objective` (scope; null = org-wide),
  `category` (the ten `LearningCategory` values), `preference` (1–500 chars),
  `source_feedback_id` → `message_feedback.id`, `status` (`ACTIVE`|`REVOKED`),
  `created_by`/`created_at`, `revoked_at`/`revoked_by`, `evidence` jsonb.
- Partial unique index on `(organization_id, profile_id, channel, objective,
  category, preference) where status = 'ACTIVE'`.
- Scope index `(organization_id, status, profile_id, channel, objective)`.
- Org RLS select/insert/update; **no delete policy**.
- Note: Postgres treats NULLs as distinct, so org-wide rows are deduped in the
  service with a null-safe natural-key match; the index is the race backstop for
  fully-specified scopes.

**Service** `src/lib/relay/learning.ts` — the fixed signatures:

- `recordCommunicationPreference(client, auth, input)` → `{ ok, id, created }`
  or `{ ok: false, error }`. Idempotent on `source_feedback_id` (returns the
  stored row, inserts nothing) and on the null-safe natural key. Unknown
  category / empty preference rejected; preference clipped to 500.
- `retrieveCommunicationPreferences(client, auth, filter)` → bounded
  `Array<{ id, category, preference }>`. Only `ACTIVE`; scoped by org and by the
  most-specific match (exact profile/channel/objective first, then null-weighted
  org-wide); default 5, max 20; rendered chars ≤ 800. `REVOKED` never returned.
- `revokeCommunicationPreference(client, auth, id)` → `{ ok }`. Sets
  `status='REVOKED'`, `revoked_at`, `revoked_by`; never deletes; `ok:false` for
  unknown/foreign ids.

Retrieval fetches up to 500 ACTIVE org rows and ranks/bounds in memory so the
query is portable across the PostgREST and Neon adapters.
`shortcut: >500 ACTIVE rows per org would need a scoped SQL query; upgrade only if that happens.`

## 3. Injection point

`src/lib/ai/brief.ts`:

- `CommunicationBriefInput.learnedPreferences` (optional, bounded) and a
  matching `CommunicationBrief.learnedPreferences`.
- `compileCommunicationBrief` normalizes the field (clip + 800-char ceiling).
- `buildCommunicationBrief` renders one `Learned preferences:` line.
- `buildCommunicationBriefWithLearning(input, client, auth)` retrieves scoped to
  the brief's profile/channel/objective and renders. Channel map: `upwork` →
  `upwork`, every other draft kind → `linkedin`.
- `declare module '@/lib/ai/draft'` adds `learnedPreferences` to `DraftInput`
  (same type-only pattern as `src/lib/relay/transcript-context.ts`), so the
  draft route can preload the field without editing `draft.ts`.

**Production wiring (Agent 5 / route owner).** `src/lib/ai/draft-stream.ts` and
`src/app/api/leads/[id]/draft/route.ts` are outside Agent 2's ownership, so the
route must preload and pass the field:

```ts
learnedPreferences: await retrieveCommunicationPreferences(client, auth, {
  profileId: profile?.id ?? null,
  channel: type === 'upwork' ? 'upwork' : 'linkedin',
  objective: draftObjective,
}),
```

`draft-stream.ts` already passes `skipCache: true`; the brief is rebuilt per
generation, so a new preference applies on the next generation with no cache
purge. `buildUserPrompt` forwards the whole `DraftInput` into
`buildCommunicationBrief`, so no shared-file change is required.

**Advisory only.** The permission, suppression, factual-grounding and identity
gates are compiled from their own authorities (`resolveCommunicationPermission`,
claim grounding, `resolveRecipientIdentity`) and are never weakened by a
preference. A preference is writing guidance; the quality gate still runs.

## 4. Canonical learning-signal interpretation

`LEARNING_SIGNAL_AUTHORITIES` in `src/lib/relay/learning.ts` is the canonical
map. Every signal goes to the authority that already owns it; only the first
row is written here.

| Signal | Owner | Written to `communication_preferences`? |
|---|---|---|
| Human writing preference | `communication_preferences` | **Yes** — advisory guidance |
| Identity correction | `message_feedback` (`wrong_identity`/`wrong_company`) + `resolveRecipientIdentity` | No |
| Factual correction | `message_feedback` (`unsupported_claim`) + claim grounding / approved evidence | No |
| Strategy correction | `message_feedback` (`missed_opportunity`/`unnecessary_pitch`/`incorrect_next_action`) + outreach strategy | No |
| Manager-approved improvement | `message_feedback` APPROVED (`approved_text`/`coaching_note`) + `assigned_tasks` | Yes, linked by `source_feedback_id` |
| Prospect response | `leads.status` / `conversation_states` (revenue-intelligence outcome authorities) | No |
| Commercial outcome | `leads.status` + `decision_history` via `src/lib/brain/outcomes.ts` | No |
| Coaching outcome | `assigned_tasks` + `training_progress` via `src/lib/training/coaching.ts` | No |

`BUSINESS_OUTCOME` on `message_feedback.signal_type` remains reserved for the
existing outcome writer; a flag is never used to infer an outcome.

## 5. Reversibility and audit

- Revoke, never delete: `revokeCommunicationPreference` flips `status` and keeps
  the row; the table has no delete policy.
- `source_feedback_id` links every preference to the approved feedback that
  produced it; `created_by`/`created_at`/`revoked_by`/`revoked_at` record who
  and when. `evidence` jsonb is available for extra provenance.
- Idempotent on `source_feedback_id`, so replaying an approval never stacks.

## 6. Non-goals

- No new outcome, response, coaching or evaluation table.
- No automatic preference from a single flag, edit delta or rejection — a
  preference comes from approved feedback.
- No permission/suppression/grounding/identity authority.
- No manager-role gate on revoke beyond org RLS (reversibility is org-scoped).
- No production data read; this is a code/contract change.

## 7. Tests

`npx vitest run tests/v131-learning.test.ts` → **22 passed**.

Coverage: record create/validation/clip; idempotence on `source_feedback_id` and
the natural key; ACTIVE-only retrieval; org isolation; most-specific scoping;
count bound (default 5, max 20) and 800-char bound; revoke hides and never
deletes; unknown/foreign revoke; preference reaches the rendered brief; REVOKED
never injected; a preference cannot bypass a dead-lead block; migration contract
(partial unique index, scope index, RLS, no delete).

`npx tsc --noEmit` clean. Existing brief suites (`communication-brief`,
`communication-brief-contract`, `evidence-representation`, `v13-product-marketing`,
`v122-product-marketing`) still pass (49 tests).
