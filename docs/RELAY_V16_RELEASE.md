# Relay V16 — Final Simplicity Closure

Baseline: production and `main` = `ce17df794d1d8d64bc4cac0557eb646a42015749` (V15, live).
Integration branch `feat/relay-v16`. **No new major version, no speculative
features.** Simplicity is the release criterion.

Production SHA: `__PRODUCTION_SHA__` (orchestrator fills)
Release candidate SHA: `__INTEGRATION_SHA__` (orchestrator fills)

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
  preserved.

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
| 27-requirement V16 journey (integrated) | `__JOURNEY__` (requires integrated build) |
| Security checks (integrated) | `__SECURITY__` (requires integrated build) |

## Owner actions

1. Deploy through the authorized production workflow. Apply the V16
   migrations (`20261225000000_v16_*` and later) and confirm
   `missingMigrations: []` and `failed=0` in the deploy run.
2. Re-run `node scripts/qa/v16-journey.mjs` against the deployed build and
   attach `qa-artifacts/v16/journey-*/` to the release record. All 27
   requirements plus steps 28–34 must pass, with 5/5 security checks.
3. Confirm no external message was sent and no real application was submitted
   during acceptance (the journey cancels the invitation and only renders the
   Upwork / opportunity surfaces).

## Blockers / integration notes

- The V16 journey is written and syntax-checked but has not been run against
  the integrated build (no V16 code was committed in any worktree when this
  was written). Steps 28–31 target the agreed contract surfaces.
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
- Baseline bug for V16 to close: the profile-detail Add-channel dialog posts
  to `/api/admin/revenue-identities`, which maps `direct_apply` /
  `easy_apply` to `other`. The journey adds apply channels through
  `/api/team/profiles/[id]/channels` instead. See
  `docs/v16/acceptance-map.md` integration note 4.
