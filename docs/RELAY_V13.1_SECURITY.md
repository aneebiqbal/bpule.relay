# Relay V13.1 — Feedback data integrity & security audit

Agent 4 (Data Integrity & Security), branch `v131-a4`, base `1acbb623`.
Scope: `message_feedback` (V13 communication audit) + its service/routes.

## Method

- **Static:** migration, service and route review with file:line citations.
- **Live DB:** the V13 migration was applied to a scratch clone of
  `relay_local_mac` (`relay_v131_a4_ev`), then the new V13.1 migration on top.
  Concurrency probes ran as two parallel real `psql` sessions; RLS probes ran as
  `SET ROLE authenticated` + `app.current_user_id = <rep>` (the same identity
  source `auth.uid()` / `current_org_id()` use). Table privileges were granted to
  `authenticated` to mirror Supabase default privileges (the local owner is `mac`,
  so they are absent until granted).
- **Unit:** `tests/v131-feedback-security.test.ts` (20 tests, deterministic stubs)
  covers tenant scoping, team scope, ownership, idempotent coaching and review
  transitions. `npx tsc --noEmit` clean.

---

## Findings

| # | Severity | Location | Finding | Evidence | Status |
|---|----------|----------|---------|----------|--------|
| F1 | **High** | `src/lib/relay/feedback.ts:224-237`; `supabase/migrations/20261215000000_v13_feedback.sql:55-58` | Review history is mutable: one row per message, unconditional `UPDATE` overwrites `approved_text` / `coaching_note` / `reviewed_by`. Concurrent approvals silently lose the first review. | Real race: both sessions `UPDATE 1`; final row = `Alt B / Note B / reviewer -0002`; `Note A` gone. No audit table exists in V13. | **Fixed** (audit table + writer; integrator must wire — P1) |
| F2 | **High** | `…_v13_feedback.sql:55-58` | RLS `message_feedback_update` is org-only, not role-scoped. Any same-org authenticated member can rewrite any feedback row via the generated Supabase client, bypassing the service’s manager gate (`feedback.ts:190`). | As plain rep (role `rep`) via `authenticated`: `UPDATE 1`, APPROVED→DISMISSED with `reviewed_by` set to another rep. | **Open** — hardening patch P3 (optional, needs manager-role helper) |
| F3 | **Medium** | `…_v13_feedback.sql:21-23,37` | FKs enforce existence, not tenant match. `(organization_id, message_id)` is unique, but nothing requires the referenced message/lead/rep to belong to that organization. | Insert with `organization_id=4d889…`, `message_id` owned by `1111…`, lead/rep in `4d889…` succeeded under RLS insert policy (`INSERT 0 1`); owner-level join shows the mismatch. | **Open** — patch P4 (needs composite unique index) |
| F4 | **Medium** | `src/lib/relay/feedback.ts:146-171` | Claimed idempotency (“a repeat returns the stored row”) races between SELECT (146) and INSERT (157). The loser gets SQL `23505` and is mapped to `400` at line 170 instead of returning the winner. | Real race: exactly one row committed; loser `ERROR: duplicate key value violates unique constraint "message_feedback_organization_id_message_id_key"`. | **Open** — patch P2 |
| F5 | Low | `src/lib/relay/feedback.ts:267-285` (filter at 274) | Coaching idempotency is only “one open task”. After the REVIEW task leaves `OPEN/IN_PROGRESS/WAITING` (DONE/CANCELLED) a re-review opens a second task; concurrent approvals both pass the existence check and can create two. `assigned_tasks` has no unique constraint on `(assignee, kind, title)`. | Code path; `assigned_tasks` indexes show no such uniqueness. | **Open** — residual risk (documented) |
| F6 | Low | `src/lib/relay/feedback.ts:224-237` | No review-state transition guard: `OPEN→APPROVED→DISMISSED→APPROVED…` all allowed. | Service writes whatever action is supplied. | **Partial** — every transition is now audit-logged; no guard added (out of scope) |
| F7 | Low | `src/lib/relay/feedback.ts:163` vs `:213-216` | If `message.rep_id` is null, a manager flag stores `rep_id = auth.repId`, but `reviewFeedback` checks `repInScope(scope, message.rep_id)` → null → always 403. Orphan-message flags can never be reviewed. | Code path. | **Open** — informational |
| F8 | Low | `src/lib/relay/feedback.ts:305-309`; `src/lib/operations/scope.ts:55-57` | `canOpenLead` returns true for any unassigned lead (`owner_rep_id is null`), so any org rep can read that lead’s feedback (reason, approved text, coaching note). | Code path; consistent with Lead 360 semantics. | **Open** — informational |
| F9 | Info | `src/lib/relay/feedback.ts:239-248` | Coaching is best-effort: task failure is logged and the review still returns `ok:true` with `coaching:null`. Not transactional. | Code path. | **Accepted** — documented residual risk |

### Positive verifications (real DB)

- Tenant SELECT scoping works: org-1111 user sees 1 row, org-4d889 user sees 0.
- No `DELETE` policy → `DELETE 0` for `authenticated` even with delete privilege granted.
- V13 and V13.1 migrations apply cleanly (`ON_ERROR_STOP=1`) and V13.1 is
  idempotent on re-apply.
- New audit table enforces self-attribution (`actor_id = current_rep_id()`):
  forged-actor insert rejected by RLS; cross-tenant select returns 0;
  `UPDATE`/`DELETE` affect 0 rows (append-only).

---

## Required patches for the integrator

### P1 — append the immutable review event before mutating state (required)

`src/lib/relay/feedback.ts` (read-only for Agent 4; apply there).

Add the import:

```diff
 import { canOpenLead, repInScope, resolveOperationalScope } from '@/lib/operations/scope'
 import { createAssignedTask } from '@/lib/tasks/assigned-tasks'
+import { recordFeedbackReview } from '@/lib/relay/feedback-audit'
```

In `reviewFeedback`, after the text is clipped (line 222) and **before** the
`update` (line 224), append the event and abort if it fails:

```diff
   const coachingNote = input.coachingNote ? clip(input.coachingNote, COACHING_NOTE_MAX) : null
 
+  // History first: a review without an audit event must not be possible.
+  const audited = await recordFeedbackReview(client, auth, {
+    feedbackId: input.feedbackId,
+    action: input.action === 'approve' ? 'APPROVED' : 'DISMISSED',
+    approvedText,
+    coachingNote,
+  })
+  if (!audited) return { ok: false, status: 400, error: 'Could not record the review.' }
+
   const updateRes = await client
     .from('message_feedback')
```

Rationale: `recordFeedbackReview` inserts with `actor_id = auth.repId`, which the
new RLS insert policy checks against `current_rep_id()`. Audit-first means a
crash between the two writes leaves an extra event (reconcilable), whereas
update-first could leave an unaudited decision (the defect being fixed).

To surface history in the manager queue, call `listFeedbackReviews` from
`listManagerFeedback` (already team-scoped) or from a detail path after the
existing authorization. Do **not** add an unscoped read endpoint.

### P2 — make the flag retry truly idempotent (required by the module’s contract)

`src/lib/relay/feedback.ts:170`:

```diff
   const insertRes = await client
     .from('message_feedback')
     .insert({ … })
     .select('…')
     .single()
-  if (insertRes.error || !insertRes.data) return { ok: false, status: 400, error: 'Could not record the flag.' }
+  if (insertRes.error || !insertRes.data) {
+    // Lost a race against a concurrent identical flag: return the stored row.
+    if ((insertRes.error as { code?: string } | null)?.code === '23505') {
+      const raced = await client
+        .from('message_feedback')
+        .select('id, organization_id, message_id, lead_id, rep_id, signal_type, reason, status, approved_text, coaching_note, reviewed_by, created_at, reviewed_at')
+        .eq('organization_id', auth.orgId)
+        .eq('message_id', input.messageId)
+        .maybeSingle()
+      if (raced.data) {
+        return { ok: true, created: false, feedback: rowToFeedback(raced.data as Record<string, unknown>), coaching: null }
+      }
+    }
+    return { ok: false, status: 400, error: 'Could not record the flag.' }
+  }
```

### P3 — harden `message_feedback_update` (optional, defense-in-depth)

New migration (do **not** edit the V13 file). Adds a manager-like helper and
replaces the broad UPDATE policy so a direct PostgREST call cannot bypass the
service’s manager gate. Verify against a manager who manages no team but is the
subject rep (allowed via `is_org_manager_like()` + `rep_id = current_rep_id()`).

```sql
create or replace function public.is_org_manager_like() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_org_admin_or_owner() or exists (
    select 1 from team_memberships tm
    where tm.person_id = current_rep_id()
      and tm.membership_role = 'MANAGER'
      and tm.active
  );
$$;

drop policy if exists message_feedback_update on message_feedback;
create policy message_feedback_update on message_feedback for update
  to authenticated
  using (
    organization_id = current_org_id()
    and (
      public.is_org_manager_like()
      and (rep_id = current_rep_id() or public.is_org_manager_of(rep_id))
    )
  )
  with check (organization_id = current_org_id());
```

This does **not** weaken anything; it removes a same-org non-manager’s ability to
rewrite reviews.

### P4 — enforce tenant-consistent references (optional integrity fix)

The root cause of F3 is single-column FKs. Add composite unique indexes on the
parents, then composite FKs on `message_feedback`:

```sql
create unique index if not exists messages_org_id_uniq on messages (organization_id, id);
create unique index if not exists leads_org_id_uniq   on leads   (organization_id, id);
create unique index if not exists reps_org_id_uniq     on reps     (organization_id, id);

alter table message_feedback
  drop constraint if exists message_feedback_message_id_fkey,
  add constraint message_feedback_message_org_fk
    foreign key (organization_id, message_id) references messages (organization_id, id) on delete cascade,
  add constraint message_feedback_lead_org_fk
    foreign key (organization_id, lead_id) references leads (organization_id, id) on delete cascade,
  add constraint message_feedback_rep_org_fk
    foreign key (organization_id, rep_id) references reps (organization_id, id) on delete cascade;
```

Run only after confirming existing rows are clean:
`select count(*) from message_feedback mf join messages m on m.id=mf.message_id where m.organization_id<>mf.organization_id;`

---

## Residual risk

1. **Audit/update are not atomic on the Supabase provider.** PostgREST has no
   multi-statement transaction; `DbClient.transaction()` exists only on the
   Neon/postgres adapters. A crash between `recordFeedbackReview` and the
   `message_feedback` update leaves an orphan event. Upgrade to an RPC
   (`review_message_feedback`) when atomicity is required.
2. **Latest-state row is still mutable** by an authorized manager; the audit
   trail preserves history but does not prevent a second or conflicting review.
   The manager queue should read history alongside latest state.
3. **F2/F3 remain open** unless P3/P4 are applied; both need a foreign tenant’s
   UUID or a same-org direct client call. The app service blocks both today.
4. **F5 coaching duplication** remains; add a unique partial index
   `(assignee_rep_id, kind, title) where status in ('OPEN','IN_PROGRESS','WAITING')`
   or move to an idempotency key if it matters.
5. `src/lib/relay/learning.ts` does not exist at baseline `1acbb623`; the
   `source_feedback_id` link to `communication_preferences` could not be verified.
6. Audit events are only as trustworthy as the app identity: a compromised
   manager session still attributes correctly (good) but can write arbitrary
   review content (inherent).

## Evidence transcripts (abridged)

```
T1 tenant scoping
  org 1111… -> visible 1   |   org 4d889… -> visible 0

T2b cross-org binding (committed, read as owner)
  mf_org=4d889…  msg_org=1111…  lead_org=4d889…  rep_org=4d889…

T3 plain same-org rep overwrites APPROVED review
  UPDATE 1 ; status=DISMISSED reviewed_by=aaaaaaaa-…-0004

T4b plain rep names another rep as subject
  INSERT 0 1 ; rep_id=aaaaaaaa-…-0003 reason='forged subject'

T5 delete with no policy
  DELETE 0 ; rows_after_delete=1

T6 audit table
  self-attributed insert: INSERT 0 1
  forged actor_id: ERROR: new row violates row-level security policy
  update/delete: UPDATE 0 ; DELETE 0

concurrent flag insert (same org+message, two sessions)
  A: ERROR: duplicate key … message_feedback_organization_id_message_id_key
  B: INSERT 0 1
  rows: 1

concurrent approval (same row, two sessions)
  A: UPDATE 1 ; B: UPDATE 1
  final: approved_text='Alt B' coaching_note='Note B' reviewed_by=-0002
```
