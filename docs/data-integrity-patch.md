# Final data-integrity patch — verification record

## 1. Repository reconciliation (independently established)

| Fact | Value |
|---|---|
| Reported production | `11916d43` (`11916d43e3e513a200ed3087892bf2714253e100`) |
| Reported local main | `9b36609b` |
| Actual `origin/main` at patch time | `5d3b5c66` |
| Ancestry | `11916d43` **is an ancestor** of `5d3b5c66` (`git merge-base --is-ancestor` true) |
| Concurrent commits preserved | `caebd016` dynamic eligible-lane Performance / seat revocation / duplicate-task 409, `5d3b5c66` certification record, plus the owner's `ecabe651` closure note |
| Reset / force-push | none. No older revision was redeployed by accident. |

Final patched release SHA: **`883f497deece4e61069d3d537ffceb7ce6228507`** (`883f497`),
descendant of `5d3b5c66`. Production before this patch was `11916d43`; the newer
Workforce and integrity commits were behind it.

## 2. Non-atomic responsibility transfers (P0) — fixed

Root cause: both canonical paths updated rows in a client loop. A second open
`REVIEW` with the same title at the target hit `assigned_tasks_open_review_key`
after earlier rows had already moved, then surfaced a generic HTTP 500.

Fix:
- New procedure `public.transfer_assigned_tasks(...)` runs the whole move in one
  transaction. It locks candidate rows **and** the target's existing open
  REVIEWs (`FOR UPDATE`) so concurrent manager edits cannot double-move or race
  the uniqueness rule.
- Preview/dry-run detects `open_review_exists` conflicts and returns them before
  confirmation. Apply defaults to **ABORT**: any conflict means every original
  record stays unchanged. An explicit `conflictPolicy: "SKIP"` moves only the
  non-conflicting work and reports the skipped rows.
- `previous_assignee_rep_id` is preserved and exactly one `TASK_REASSIGNED`
  event per moved row is appended with the acting manager as actor.
- Retry safety: candidates are selected from the source assignee and updates
  are conditional, so a repeated call moves nothing and never double-audits.
- Routes return **409** with the conflict list instead of a 500. The business
  uniqueness constraint is untouched.

Verification:
- Unit regression `tests/data-integrity-transfer.test.ts` (4 tests): preview
  conflict, ABORT no-write, SKIP partial-with-report, retry idempotency,
  canonical RPC arguments.
- Existing `tests/v16-active-enforcement.test.ts` still green.
- Real PostgreSQL (`relay_rel_final`, live function):
  - preview ABORT → `{"status":"conflict","conflicts":[Review B]}`;
  - apply ABORT → conflict, `before`/`after` rows byte-identical, **0 events**;
  - apply SKIP → conflicting review stayed at the source, non-conflicting tasks
    moved, `previous_assignee_rep_id` set;
  - retry → `transferred: 0`, no new events.
- Route probe: preview exposes the conflict; default apply now returns
  **409** with `conflicts` (previously 500); `SKIP` applies the safe subset.

## 3. Upwork outcome uniqueness — fixed

`upwork_os_outcomes` is stage history (offer → negotiation → won/lost), so
multiple rows per job are legitimate and none were deleted. The missing piece
was exactly-once protection for a repeated write of the same event.

- Migration `20261236000000_upwork_outcome_event_key.sql` adds
  `outcome_event_key text not null` plus unique index
  `(organization_id, outcome_event_key)`. Existing rows are backfilled from
  their primary key, so the constraint is created safely even if historical
  duplicates exist.
- Canonical business key: `(organization_id, job_id, stage)` stored explicitly;
  a caller may override with `eventKey`.
- Writer is now `upsert(..., ignoreDuplicates)` on that key: identical repeats
  create no row; a different stage still appends history.
- `getOutcome` continues to read the latest row as the current outcome.

Verification:
- Two identical `POST /api/upwork-os/jobs/<id>/outcome` calls produced **one**
  row (`dddddddd-…-dd:offer`); the unique index rejects a direct duplicate
  insert.
- Read-only reconciliation `scripts/upwork-outcome-duplicates.mjs`:
  `artifacts/upwork-revenue-os/outcome-duplicates.json` → 4 outcomes / 4 jobs /
  0 unkeyed / 0 same-stage repeat groups. No production read or mutation.
- `client_contracts` remains the sole revenue authority (unchanged).

## 4. Regression & five-surface replay

- Targeted suites green: data-integrity transfer, active enforcement,
  task execution, Upwork Revenue OS, contract attribution, profile/cross-surface
  parity, release readiness.
- Five surfaces replayed on the patched build (`BASE=http://127.0.0.1:3219`,
  isolated clone): **PASS**, email lane `30 assigned / 12 completed / 18
  remaining`, 12 distinct `source_event_ids` behind the number, figures persist
  across reload.

## 5. Release

Full integrated CI (`lint-typecheck-build`, `test`, `release-gate`) is required
green on the exact release SHA before dispatch. Deploy through the authorized
`deploy.yml` workflow with the release-gate certification step; production SHA
and migrations verified after activation.

External blocker carried forward: authenticated production inspection still
requires an owner session; none was available in this session.

## 6. Production closure

- Deploy run `50038113648` **success**; log: `release gate certified for
  883f497d…: lint-typecheck-build, test, release-gate all succeeded`.
- Migrations: `applied=2 failed=0` — `20261236000000_upwork_outcome_event_key.sql`,
  `20261237000000_transfer_atomic.sql`.
- Production: `GET /api/version` → **`883f497`, `env=production`**, build
  `2026-12-17T11:08:13Z`.
- Routes: `/upwork` 307, `/upwork/catalog` 307, `/login` 200.
- Authenticated production inspection remains credential-blocked.

