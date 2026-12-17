# Relay V18.1 — Release Closure

## Repository actions completed

| Step | Result |
|---|---|
| Remote `origin/main` before | `8ad37c0c` |
| Integration branch | `release/v18-integration` @ `6c243ef4` (fast-forward of `origin/main`) |
| Merge method | authorized direct fast-forward push (`git push origin release/v18-integration:main`); PR creation remains collaborator-gated |
| **`origin/main` after** | **`6c243ef433bd17b2ab46e8c01960bffc0fd577e1`** |
| Certified code SHA (ancestor of main) | `9acaf8f8` |

No force-push, no reset, no older SHA deployed. Every Workforce OS correction
(`f6d9c8dc` via merge `f232a1e3`) and every V18.1 correction is an ancestor of
`main`.

## CI and release gate on the exact main SHA

`gh api repos/aneebiqbal/bpule.relay/commits/6c243ef4…/check-runs`:

| Check | Conclusion |
|---|---|
| `lint-typecheck-build` | **success** |
| `test` | **success** |
| `release-gate` | **success** |

`scripts/release-gate-certification.mjs --sha 6c243ef4…`:
`release gate certified for 6c243ef4…: lint-typecheck-build, test, release-gate all succeeded`.

Local equivalents: unit **614 files / 8179 passed, 0 failed**; live PostgreSQL
**36 files / 234 passed, 0 failed**; contracts **15/15**; `next build` exit 0.

## Deploy — permission-blocked (owner action)

`gh workflow run "Deploy Relay"` → **HTTP 403 Must have admin rights to
Repository**. The workflow itself hard-gates on
`confirm_production_release == "I APPROVE"` plus repository SSH/DDL secrets, so it
cannot be dispatched from this account.

**One owner action:** dispatch `Deploy Relay` from `main` with
`release_sha = 6c243ef433bd17b2ab46e8c01960bffc0fd577e1` and
`confirm_production_release = I APPROVE`.

Production before/after this closure remains `883f497d` (`/api/version`,
`state: live`). Nothing older was deployed.

## Verified locally while production deploy is pending

Scheduler/outbox (`scripts/qa/v181-scheduler-check.ts`, disposable
`relay_staging_local`): `planned 57 · inserted 46 · failed 0 · deadLettered 0`;
**5 `EXECUTE_RECOVERY` rows created and drained to `done` on attempt 1**. Before
migration `20261240000000` the same planning pass threw on the job-kind CHECK, so
nothing drained.

Migrations `20261239000000` and `20261240000000` both applied cleanly in a full
fresh local migration install (0 failed). Production application happens through
the owner-dispatched deploy.

## Pending production verification (blocked by the same dispatch)

- Migrations recorded in the production ledger.
- Production scheduler persists/drains `EXECUTE_RECOVERY`.
- Authenticated owner and representative workflows against production data.
- Assignment / channel / conversation / commercial data consistency after
  migration.

## Honest gaps

- Legacy browser journeys: `v16-journey` still reports 19/34 steps because its
  selectors predate the sanctioned Workforce/Profile redesign (stale test, not a
  product defect). The current flows were verified directly instead
  (`v18-acceptance` PASS, `v68-manager-upwork` 15/15, add-channel probe 201).
  Selector repair is separate follow-up work.
- `di-3-relay` optimistic-send changes were deliberately **not** merged.

## Final SHAs

| What | SHA |
|---|---|
| `origin/main` (merged, CI + release-gate certified) | `6c243ef433bd17b2ab46e8c01960bffc0fd577e1` |
| Certified implementation tree | `9acaf8f8` |
| Production (unchanged, awaiting dispatch) | `883f497d` |
