# Relay V18 — persistent backlog

This file supersedes `docs/RELAY_V17_BACKLOG.md` as the open-item ledger.
Items already closed during V18 are listed at the bottom with their evidence.

## Release status

| Item | State |
|---|---|
| Integration authority | `release/v18-integration` @ `c988721d` (pushed to `origin`) |
| Production | `883f497d` (`/api/version`, `state: live`) — **not this release** |
| Owner action | open a PR / merge `release/v18-integration` into `main`, then dispatch `Deploy Relay` with `confirm_production_release == "I APPROVE"` |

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

## Decisions needed (code-ready, policy-gated)

- **Intent classifier: question without `?`.** A genuine buying cue can keep a
  decline. Either accept the deterministic resolver or extend the classifier and
  re-run the full negative-intent matrix + golden set.
- **Team “follow-ups” metric semantics.** Team shows a status-lane count; Today /
  Chats show the canonical Inbox policy count. Either relabel the Team copy or
  switch it to `getInboxCountsForRepIds`.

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
