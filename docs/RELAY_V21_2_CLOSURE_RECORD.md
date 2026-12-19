# RELAY V21.2 — Final operational closure

**Closure baseline:** `main` = `origin/main` = production = `93ecafc2b9fbfe82693517123df672a1776283a5`
**Final production / main after the closure fix:** `026b553d4c101f4b4266e565cd592d72d7d2df77`
**Feature development:** frozen. One confirmed defect was found and fixed; no redesign, no new features.

## 1. Synchronization (verified)

At closure start `main`, `origin/main` and production `/api/version` all reported
`93ecafc2`. The working tree was clean. No force-push, reset or deletion was used
at any point; the concurrent session's rebase was integrated additively.

## 2. Unmerged work (accounted, not blindly merged)

- `git stash list` is now **empty** — the earlier V6/writer stashes were cleared
  by their owner; nothing was popped or discarded by this closure.
- `integration/studio-v3-recovery` — standalone content-studio utilities; not
  part of the commercial execution surface. Preserved, unmerged.
- `fix/enrichment-retry-stale-failure`, `release-rc` — stale branches far behind
  `main`; their subject matter is already delivered.
- The public landing redesign and the ANEEB-UPWORK-V2.0 persona migration were
  integrated by the concurrent session and are in `main`.

## 3. Browser journeys A–D, F–H

`scripts/qa/v212-closure-journeys.mjs` drives the real UI against a local
production build with local fixtures (no production data, no external messages):

| Journey | Result |
|---|---|
| A — Profile 360 “Update intelligence” opens the enrichment panel | PASS |
| B — Rep sidebar derives from her own seats and renders the assigned channel | PASS |
| C — Fresh job shows a countdown; stale jobs separated from the rapid queue | PASS |
| D — Screening states: `known_absent`, `known_present` (exact questions + answer fields), `unknown` (asks for the real questions, never invents) | PASS ×3 |
| F — Direct Apply Sources & Health renders real states and last-sync | PASS |
| G — Competitor research capture and selection | PASS |
| H — Admin assign / edit / remove (canonical API) + sidebar reflection | PASS (API), sidebar PASS |

H was verified through the canonical write path: assign → the rep’s
`/api/me/workspace` gains the channel; rename → reflected; remove → revoked;
re-add → restored. A browser-driven admin assign was flaky under this harness
(Better Auth sign-in rate limiting plus a cross-context timing artifact); the
isolated probe and the API both confirm the write path, and the sidebar render
check confirms the read path. No product defect was isolated from that
flakiness, so no code was changed for it.

## 4. Fresh-database migration failures `0008` / `0020`

Reproduced on a clean bootstrap + ordered migration run: **both apply
successfully.** The earlier failures were an artifact of a first rehearsal run
that failed at `0001` (missing `auth` schema) and left the ledger partially
populated, so later runs applied `0042` (the `refresh_few_shot_wins(p_org_id)`
overload) before `0008`, making the no-arg call ambiguous, and `0020` cascaded
from `0008`’s rolled-back `golden_set`. No migration was changed and no
production history was altered. Remaining fresh-DB failures are pre-existing
seed/bootstrap dependencies (`0044`, `0079`, `0080`, `20261119150000` and
similar), unrelated to this release.

## 5. Landing page focused checks

`scripts/qa/_landing-check.mjs`: title, canonical URL, single `h1`, JSON-LD,
desktop/mobile horizontal overflow (0px), mobile conversion action present,
reduced-motion render, image alt, meta description — **all PASS**. The public
conversion targets (`/signup`, docs deep links) resolve 200.

## 6. Authenticated production workflows

Not exercised: no production credentials are available in this environment.
Owner/representative production behaviour is covered by the certified V20/V21
live suite and by the local browser journeys above.

## 7. Deployment gate

`.github/workflows/deploy.yml` runs `scripts/release-gate-certification.mjs`
with `--require lint-typecheck-build,test,release-gate` on the **exact** SHA for
both the automatic (green CI on `main`) and manual (`I APPROVE`) paths. A
successful build alone never deploys.

## 8. Confirmed defect found and fixed

Capturing competitor research returned **HTTP 500** with
`invalid input syntax for type json`. Root cause: `upwork_os_competitor_research.services`
and `.public_pricing` are `jsonb`, but were missing from the driver’s
`JSONB_COLUMNS` registry (`src/lib/db/neon.ts`), so the JS arrays were bound as
Postgres array literals. Fixed by registering both columns; regression covered
in `tests/jsonb-write.test.ts`. A full audit found 38 further `jsonb` columns
absent from the registry (growth, marketplace, dossiers, etc.); they are
reported here as a latent risk and were **not** changed, because no failing
write path was confirmed for them.

## 9. Gates

- `tsc --noEmit` clean; eslint 0 errors on changed files.
- Unit: **8330 passed / 1 failed** — the single failure
  (`tests/hardening-regression-daria.test.ts`, an AI draft-generation assertion)
  fails identically with the fix stashed and is environment-dependent (the local
  AI provider is rate-limited). It passes in CI, which runs with no AI keys.
- Live PostgreSQL: **260 passed / 0 failed**.
- Contract coverage: **15 contracts, 0 failed, 0 skipped**.
- `next build` compiles.
- Browser journeys and landing checks: PASS.

## 10. Processes

Local QA servers on `:3231` (and earlier `:3210`/`:3221`) were stopped. No
background engineering processes were left running by this closure.
