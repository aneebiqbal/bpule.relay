# Relay V18 — persistent backlog

This file supersedes `docs/RELAY_V17_BACKLOG.md` as the open-item ledger.
Items already closed during V18 are listed at the bottom with their evidence.

## Release status

| Item | State |
|---|---|
| Integration authority | `release/v18-integration` @ `9acaf8f8` (pushed to `origin`) |
| Production | `883f497d` (`/api/version`, `state: live`) — **not this release** |
| Owner action | **merge done** — `origin/main` is `6c243ef4`; dispatch `Deploy Relay` with `release_sha=6c243ef4…` and `confirm_production_release == "I APPROVE"` (dispatch is admin-gated for this account) |

Branch push works from this account; **PR creation does not**
(`gh pr create` → `must be a collaborator (createPullRequest)`). That single
owner action is what keeps this release out of `main`.

## Open items (owner-controlled)

1. **Merge + deploy dispatch.** Merge `release/v18-integration`, confirm CI green,
   dispatch the authorized deploy for the exact merged SHA.
2. **Production migrations** (additive, safe): `20261239000000_identity_lifecycle_status`
   and `20261240000000_execute_recovery_job_kind`. Both were applied cleanly in a
   full fresh local install (279+2 applied, 0 failed).
3. **Historical remediation** (unchanged from V17, dry-run only here): five
   contaminated style cards, 16 Upwork application fit backfills. Production DDL
   access is still unavailable from this network.
4. **PostgreSQL PITR** — owner restart window + offsite destination/passphrase.
5. **Eval cron** — approve `RELAY_EVAL_ORGANIZATION_ID` + one pm2 restart.
6. **Obsolete Vercel GitHub App integrations** — GitHub admin action.
7. **ANEEB-UPWORK-V2.0 persona apply + conflicts.** Migration
   `20261264000000_v21_aneeb_upwork_persona_v2.sql` and lock
   `src/lib/upwork-os/persona-versions.ts` are prepared and validated
   (`tests/aneeb-persona-v2.test.ts`, 12 checks). Apply with the owner DDL
   credential, then confirm the six owner-approval conflicts in
   `docs/ANEEB_UPWORK_PERSONA_V2.md` §6 (Breakthrough Pulse founding date,
   Inovaqo date conflict, Codefinity overlap, catalog pricing approval, Noti.io
   Web3 exclusion, BD assignees).

## Decisions resolved in V18.1

- **Intent classifier: question without `?` — implemented (`7d619c3b`).**
  Unmarked questions are recognized; only an explicit buying cue (pricing) or a
  positive message reopens a closed thread, so an ambiguous question after a
  decline stays with a human. Regression: `tests/conversation-implicit-questions.test.ts`.
- **Team “follow-ups” semantics — verified canonical, no change needed.**
  `people.ts` already threads `getInboxCountsForRepIds` into the directory and
  separates stale historical outreach. See `docs/RELAY_V18.1_COMMERCIAL_EXECUTION.md`.
- **`di-3-relay` concurrent UI work — evaluated, not integrated.** Patch conflicts
  with the evolved files; its one verified a11y fix is already upstream; the
  optimistic-send change stays unverified in its worktree.

## Decisions still needed (policy-gated)

- None code-ready at this time.

## Preserved, not integrated

Uncommitted work found in isolated agent worktrees (left untouched on purpose):
`di-3-relay` carries conversation-send optimistic rollback/retry, Cmd/Ctrl+Enter
send, next-action intent adoption and a Reassign tooltip; `design-intelligence-cert`
carries broader lead-shell styling. These are untested against the current tree and
were not swept into the release candidate.

## Closed during V18

| Item | Evidence |
|---|---|
| Workforce OS integration onto `main` | merge `f232a1e3`; Employee 360 identity→channel tree, `loadTargets` correction, Profile 360 drawer, lifecycle-status migration, extended seat-authority RLS suite |
| Scheduler planned `EXECUTE_RECOVERY` but the DB CHECK rejected it | `20dbe805` + `20261240000000`; every planning pass threw, so the outbox drained nothing |
| Provider credential names outside the enrichment boundary | `20dbe805`; notes centralized in `provider-registry.providerRequirementNote` |
| Five reported live-suite failures | `studio-research-worker-live` 3, `responsibility-coverage-contracts` 1, `v631-email-target-contracts` 1 — all green |
| Repeatable staging fixture reset | `6911678e`; delete `task_events` before `assigned_tasks` |
