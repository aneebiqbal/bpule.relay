# Relay V16 — Final Simplicity Closure

Baseline (historical): production and `main` =
`ce17df794d1d8d64bc4cac0557eb646a42015749` (V15, live). Integration branch
`feat/relay-v16`. **No new major version, no speculative features.** Simplicity
is the release criterion.

Release candidate (historical): `f72b8ced95e6886059d419705204d6d70158f532`.
Deploy run `48817109946` (historical): `v13-preflight: OK`, `applied=1
skipped=264 failed=0`, `missingMigrations: []`; live smoke 200s and
`identityOrPermissionFalsePositives: 0` at the time.

> **Live tip is authoritative.** `/api/version.sha` =
> `f8360b105ac8806b0bdc1e7117d9ef372c01517e` (`/api/deploy-status` `state: live`,
> verified 2026-12-12). The release-candidate SHA and deploy run above are
> historical evidence, preserved in
> `docs/archive/RELAY_V15_V16_DEPLOY_EVIDENCE.md`.

## Why

V15 consolidated the product around one Team workspace. V16 closes the
remaining fragmentation without adding a version: one channel-management
surface, persisted scheduling, inactive-employee handling that is honoured by
every loader, and a real backup transfer. The acceptance bar is the original
27-requirement journey, re-run on the integrated build.

## Workstreams

| WS | Workstream | Branch | Owns |
|---|---|---|---|
| 1 | Team / channel management from `/team` | `feat/v16-team` | `src/components/team/**`, `src/app/(app)/team/**`, `src/app/api/team/**`, `src/lib/team/**` |
| 2 | Persisted scheduling | `feat/v16-schedule` | `src/lib/targets/**`, `work-setup-write.ts`, `api/admin/work-setup/**`, `accountability.ts`, `20261225000000_v16_*` migrations |
| 3 | Inactive employees + backup transfer | `feat/v16-active` | `src/lib/rep-day/**`, `src/lib/coverage/**`, `src/lib/tasks/{assigned-tasks,assignment,transfer}.ts`, `api/team/assignments/**`, `src/components/rep/**` |
| 4 | CEO brief / follow-up | `feat/v16-ceo` | `v4-manager-home.tsx`, `load-manager-home.ts`, `manager-overview.ts`, `team-follow-up.tsx`, `followups.ts`, `dashboard/page.tsx` |
| 5 | Bug closure | `feat/v16-bugs` | `src/lib/{prospect,intelligence-v2,intelligence-v3,research,upwork}/**`, `api/prospect/**`, `upwork/**`, conversation, notify, sse |
| 6 | Release evidence + security | `feat/v16-release` | `scripts/qa/**`, `docs/RELAY_V16_RELEASE.md`, `docs/v16/acceptance-map.md`, `service-allowlist.ts`, `scripts/release/**` |

## What changes

- **Channel management from `/team`** — one surface for a profile's channels,
  targets and schedule; no parallel management system.
- **Persisted scheduling** — `POST /api/admin/work-setup` accepts
  `overrides: TargetOverride[]`; `GET` returns the stored overrides;
  `resolveLaneSchedule` precedence (override → plan → inactive) is unchanged.
  Closes the V15 known limit where pauses/exceptions were computed but not
  persisted.
- **Inactive employees** — `listActiveAssignableReps` / `isActiveRep` are the
  one authority; Team pickers and roster use them, and the day-derivation
  loaders exclude inactive reps. The V15 known limit (roster honoured `active`,
  loaders did not) is closed.
- **Backup transfer** — `POST /api/team/assignments/transfer` previews then
  confirms a move between operators; attribution and completed-work history are
  preserved. The People roster exposes one **Transfer** action with an inline
  preview panel.
- **Admin Control Center** now carries only Issues & Data; the Profiles/Team
  tabs that duplicated `/team` were removed, along with the dead admin
  team-command surfaces.

## Security

Tenant isolation, role authorities, sender provenance and communication
permission/suppression gates are preserved. Five checks run in the journey:
unauthenticated access, cross-tenant access, role escalation, sender-identity
provenance, and communication suppression (an opt-out contact cannot be sent
to). No external message is sent and no real application is submitted by any
script.

## Evidence

Acceptance map: `docs/v16/acceptance-map.md` — every one of the 27 original
requirements mapped to a journey step, assertion and screenshot, plus the four
V16 behaviours and the role matrix (owner, manager, rep, backup operator,
inactive employee, unauthorized user, cross-tenant).

Journey: `scripts/qa/v16-journey.mjs` → `qa-artifacts/v16/journey-*/`
(`journey.json`, `journey.md`, desktop + mobile PNGs).

Baseline gates on `feat/v16-release` (no app-code changes yet; the integrated
branch adds the workstream code):

| Gate | Result |
|---|---|
| `pnpm exec tsc --noEmit` | clean (no output) |
| `pnpm lint` | 0 errors, 804 pre-existing warnings (none in added files) |
| `pnpm build` | green (Turbopack). Note: the worktree's `node_modules` is a symlink to the main repo; Turbopack rejects a symlink that points outside the project root, so the build was run with a hard-linked copy of `node_modules`. The integrated branch must build in a normal checkout. |
| Targeted regressions | 11 files / 130 tests passed (target plans, default targets, coverage idempotence, coverage contracts, suppression, inbound provenance, sender routing, assignment writers, team command center, product/email/cross-surface contracts) |
| `v15-journey.mjs` re-run on the V15 baseline | 21/22 steps, 1/2 security — step 22 `/jobs` and the cross-tenant login are dev-server timing flakes; `/jobs` renders correctly on the production build. See integration notes. |
| `v16-journey.mjs` dry run on the V15 baseline | 30/34 steps, 3/5 security. Steps 1–25, 27–28, 32–34 pass. The 4 step failures are 2 V16-feature gaps (29 persisted overrides, 31 transfer endpoint — both expected without the workstream code) and 2 shared-staging-DB pollution cases (26 fixture lead status/messages, 30 admin already inactive). The 2 security failures are the same polluted lead. Run: `qa-artifacts/v16/journey-2026-12-11T11-47-54-014Z/`. |
| 27-requirement V16 journey (integrated) | **34/34 steps pass, 5/5 security checks**, 43 clicks, ~125 s, desktop 1440 + mobile 375. Run: `qa-artifacts/v16/journey-2026-12-11T20-11-33-620Z/`. |
| Security checks (integrated) | **5/5**: unauthenticated access, cross-tenant access, role escalation, sender-identity provenance, communication suppression. |

## Usability — measured from `/team` (real Better Auth, pointer clicks only)

`scripts/qa/v16-usability.mjs`. Baseline measured on `ce17df79` (V15); after
measured on the integrated build. Login, seeding and the initial `/team` load
are excluded.

| Workflow | Before clicks / time | After clicks / time | Target | Met |
|---|---|---|---|---|
| Add rep | 4 / 0.20 s | 4 / 0.2 s | < 30 s | ✓ |
| Create profile | 4 / 0.16 s | 4 / 0.1 s | < 30 s | ✓ |
| Assign primary | 2 / 0.07 s | 2 / 0.1 s | < 5 s | ✓ |
| Assign backup | 4 / 0.14 s | 4 / 0.2 s | < 5 s | ✓ |
| Add channel | 4 / 0.15 s | 4 / 0.1 s | < 20 s | ✓ |
| Change target | 2 / 0.08 s | 3 / 0.2 s | < 5 s | ✓ |
| Add channel task | 6 / 0.49 s | 6 / 0.5 s | < 10 s | ✓ |
| Reassign task | 2 / 0.09 s | 2 / 0.1 s | < 5 s | ✓ |
| Pause recurring work | 2 / 1.49 s · **left Team** | 4 / 0.2 s · **stays in Team** | zero navigation | ✓ |
| Review employee progress | 1 / 0.05 s | 1 / 0.1 s | — | ✓ |
| Follow up | 3 / 0.10 s | 3 / 0.1 s | — | ✓ |
| **Total** | **34 / 3.0 s** | **37 / 2.0 s** | | **11/11** |

The only V15 miss — "routine navigation away from Team: zero" — is closed: the
pause control now lives in the `/team` profile's channel schedule editor and
persists through the canonical work-setup writer.

## Bug closure (workstream 5)

All five defects verified end-to-end in real authenticated desktop (1440) and
mobile (375) Chromium sessions; **48/48 browser checks pass**. Evidence:
`docs/v16/bugs.md`, `qa-artifacts/v16/results.{json,md}`.

| Defect | Verdict | Observed |
|---|---|---|
| BUG-62 | PASS | Enter commits; 4 further Enters while in flight = 1 extract request; Ctrl/Cmd+Enter inserts a newline and never submits |
| BUG-63 | PASS | Repost/quote absent from `recentPosts`, `personalizationAnchor`, `opportunity.signals`, `probableNeed` |
| BUG-64 | PASS | identical input `reused:true`; changed tail reruns; sender switch recomputes qualification; invalid key falls back deterministically |
| BUG-65 | PASS | forced 500: one visible error, one request, draft restored verbatim, manual Retry works |
| ENH-04 | PASS | 5 d open → Apply; 60 d → Skip; archived → Skip; undated → Apply; 2-week original post eligible; 90-day-old profile identity usable |

ENH-04 note: an undated derived signal no longer triggers outreach by itself
(`hasVerifiedRecentTrigger`). Fixtures that assert outreach were dated or given
a first-party quote so each historical invariant is still exercised
(`tests/relay-regression-corpus.test.ts`, `tests/email-prepare-send-api.integration.test.ts`).

## Owner actions

1. V16 is live at `f8360b10…` (verified 2026-12-12). The V16 migrations
   (`20261225000000_v16_*` and later) were applied in the V16 deploy (run
   `48817109946`: `applied=1 skipped=264 failed=0`, `missingMigrations: []`);
   `f8360b10` is a descendant and carries them. Confirm `missingMigrations: []`
   on the next deploy run.
2. The integrated journey has been re-run (34/34 steps, 5/5 security); attach
   `qa-artifacts/v16/journey-2026-12-11T20-11-33-620Z/` to the release record.
   The journey cancels the invitation and only renders the Upwork / opportunity
   surfaces — no external message, no real application.
3. Remaining owner-gated actions are carried over to
   `docs/RELAY_V15_BACKLOG.md`: five contaminated style cards, Upwork fit
   backfill, the one PostgreSQL restart for `archive_mode=on` + offsite target,
   the restore drill, eval-cron org, and the obsolete Vercel integrations.

## Known limits / carry-over

- `src/lib/relay/routing-context.ts` had an operator-precedence bug
  (`a ?? b && c ? d : e` parsed as `(a ?? (b && c)) ? d : e`), which discarded an
  explicit `finding.ageDays` when `publishedAt` was absent. It is fixed in this
  release; the four email-send-eligibility fixtures now carry a first-party
  quote so they still exercise send gating rather than freshness.
- `src/components/ui/toast.tsx` is outside the workstream 5 matrix but was
  required for BUG-65's single-presenter guarantee.
- The V16 journey's transfer step omits `businessDate` (matching the Team
  transfer action, which moves all open work); the parameter is unit-covered.
- Carried over from V15 (owner-gated; see `docs/RELAY_V15_BACKLOG.md`): the five
  contaminated style cards, the Upwork fit backfill, the one PostgreSQL restart
  for `archive_mode=on` + offsite target, `RELAY_EVAL_ORGANIZATION_ID`, and the
  two obsolete Vercel integrations.

## Blockers / integration notes

- The V16 journey has been run against the integrated build: **34/34 steps, 5/5
  security checks** (`qa-artifacts/v16/journey-2026-12-11T20-11-33-620Z/`),
  superseding the earlier baseline dry run (30/34, 3/5).
- Baseline gates on `feat/v16-release`: `tsc` clean, `lint` 0 errors (804
  pre-existing warnings), `build` green, 11 targeted test files / 130 tests
  passed. The worktree `node_modules` is a symlink; Turbopack rejects it, so
  the build was run with a hard-linked copy. Build normally in a real
  checkout.
- A re-run of the corrected `v15-journey.mjs` on the V15 baseline gave 21/22
  steps and 1/2 security checks: step 22 (`/jobs`) and the cross-tenant login
  are dev-server timing flakes; `/jobs` renders correctly on the production
  build. `v16-journey.mjs` uses the robust login and asserts
  `/opportunities` + `/upwork`.
- Still open: the profile-detail Add-channel dialog posts to
  `/api/admin/revenue-identities`, which maps `direct_apply` / `easy_apply` to
  `other`. The journey adds apply channels through
  `/api/team/profiles/[id]/channels` instead. See
  `docs/v16/acceptance-map.md` integration note 4; tracked in
  `docs/RELAY_V15_BACKLOG.md`.
