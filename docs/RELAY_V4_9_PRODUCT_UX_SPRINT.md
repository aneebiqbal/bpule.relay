# RELAY V4.9 — Product UX Sprint Record

**Branch:** `integration/studio-v3-research` (working tree; nothing committed or pushed)
**Date:** 2026-12-01
**Scope:** audit-first product/UX defect closure across navigation, admin ops,
rep workspace, design system and permissions. No migrations, no production writes.

---

## 0. Honest scope statement

The brief asked for a complete product reinvention. The repository **already
contains** the reinvention from prior sprints (V4.5–V4.8, documented in
`docs/RELAY_V4_6_*`, `RELAY_V4_7_*`, `RELAY_V4_8_*`, `RELAY_MANAGEMENT_UI_SIMPLIFICATION.md`,
`RELAY_UI_SYSTEM_V2.md`):

- `src/lib/navigation/relay-shell-nav.ts` — one canonical, role-aware IA with
  primary domains + secondary rails, breadcrumbs, mobile More sheet.
- `src/components/v4/primitives.tsx` + `globals.css` — the token system,
  double-bezel panels, chips, drawers, focus traps.
- `/team` is the Team/Admin command center; `/dashboard` is the Rep workspace;
  `/admin/targets` is Work Setup; `/admin/system` is the quality-tool index.

So this sprint **audited the real repository and fixed the defects the audit
proved**, instead of rewriting working code. Nothing was deleted; no route was
removed; no capability was lost.

### Method

Five parallel read-only audits (routes/nav, admin ops, rep workspace, design
system/a11y, backend permissions) + a full automated gate run + an authenticated
browser pass against a disposable local Postgres.

---

## 1. Baseline gates (before changes)

| Gate | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `npm run build` | exit 0, route table emitted |
| `eslint .` | 0 errors, 787 warnings |
| `vitest run` | 6 failed / 6132 passed / 5 skipped |
| `tests/relay-shell-nav.test.ts` + product/cross-surface contracts | 86 passed |

The 6 failures were **not** product defects: they are deterministic demo-path
suites that silently switched to the live provider because `.env.local`
contains an `OPENAI_API_KEY`. Root cause fixed (§2.1).

---

## 2. Fixes delivered

### 2.1 Test determinism (root cause)

`generateDraft` / `runEval` chose demo-vs-live from ambient credentials, so the
"demo-only" suites (`bd-pipeline`, `draft-quality`, `revenue-loop-dogfood`) went
live whenever a key was present.

- `src/lib/ai/draft.ts` — `generateDraft(input, { demo?: boolean })`; the demo
  branch is now `options?.demo || !hasProvider()`.
- `src/lib/ai/eval.ts` — `runEval(cases, version, { demo?: boolean })` threads
  the flag through.
- The three suites pass `{ demo: true }` explicitly.

Result: those 25 tests pass with the ambient key present; the remaining two
failures are genuinely live-provider tests that **skip in CI** (`.github/workflows/ci.yml`
runs `pnpm test` with no keys).

### 2.2 Navigation / deep-link correctness

| Defect | Fix |
|---|---|
| `/team/eval` had **zero** inbound links (orphan) | Linked from Admin → System / Quality (`admin/system/page.tsx`); the Team rail is pinned by contract tests to exactly 4 operating surfaces + Structure, so it was not added there. |
| Admin drill-downs used `?filter=…`, which `parseLeadsQuery` ignored → every alert opened the unfiltered All view (~15 links) | `pipeline-utils.ts` maps legacy `filter` aliases (`new`, `won`, `followup`, `reply`, `contacted`, `missing_profile`) to canonical presets; `view` still wins. |
| Attention cards linked `/team/:id?focus=replies|followups|priority`, which the rep page never read | `attention-policy.ts` now links the real destinations: `/chats?rep=…&view=waiting_me|followups`, `/leads?view=high_priority&owner=…`. |
| Admin surfaces linked `/admin/command`, a redirect stub → `/team` | Repointed to `/team` (and the palette entry to `/admin/control-center`). |
| Command-palette "Command Center" opened `/admin/command` (redirect to Team) | Now opens `/admin/control-center`. |
| Palette "Open Growth" was visible to reps but `/content/growth` is admin-only | `search-shared.ts` gains `ADMIN_ONLY_COMMANDS`; gated by `commandVisible`. |
| Global search identity hits linked `/admin/revenue-identities#id`, a redirect that drops the anchor | Both stores now link `/profile-intelligence?tab=identities`. |
| `/inbox-fixture` was anonymously reachable and absent from the proxy | Added to `PROTECTED_PREFIXES` (enforced in production HTTPS). |

### 2.3 Rep workspace correctness

- `daily-actions/project.ts` no longer recommends **WAITING** (blocked) tasks.
- The projection no longer **silently drops** open unified tasks whose kind is
  not REPLY/ASSIGNED/FOLLOW_UP (CONNECT, PROPOSAL, RESEARCH, REVIEW, ADMIN,
  MEETING, CUSTOM) — previously the queue could read "caught up" while real work
  was pending. They now surface as `TASK` rows.
- New contract tests pin both behaviours.

### 2.4 Design system / accessibility

- **Invalid `text-slate` / `bg-slate` (48 + 3 occurrences)** generated no CSS at
  all; `status-word.tsx` rendered **invisible** dots for `skip` / `new` / `dead`
  and muted text fell back to full-strength ink. Replaced with the `stone` token.
- **Invalid `bg-bg-bone-raised` (3)** → `bg-bone-raised` (cards were transparent).
- **Six `aria-modal` dialogs had no Escape, no focus trap, no scroll lock**
  (`leads-table`, `provider-sources`, `lifecycle-dialog`, `rep-operating-plan`,
  `manage-people-dialog`, `upwork-job-actions`). Added
  `src/components/ui/use-modal-a11y.ts` and wired all six.

### 2.5 Backend permissions

The 2026-11-07 audit flagged three `/api/admin` routes as auth-only. **All three
are already fixed** (`can(..., 'VIEW_TEAM_ANALYTICS')`). No live caller remains.
`/api/jobs/import` is intentionally allowlisted (manual job import is a
rep-available UI action writing the shared jobs table) — documented, not a gap.

---

## 3. Route map (before → after)

No route was added or removed. The IA is unchanged from the V4.5–V4.8
consolidation; what changed is **reachability**.

| Surface | Before | After |
|---|---|---|
| `/team/eval` | orphan (0 inbound) | reachable from Admin → System / Quality |
| `/inbox-fixture` | anonymously reachable | behind auth in production |
| `/admin/command` | linked from admin surfaces (redirect stub) | links go to `/team` |
| `/leads?filter=…` | rendered unfiltered All | renders the requested preset |
| `/team/:id?focus=…` | no-op | `/chats?rep=…` / `/leads?view=high_priority` |
| `/admin/revenue-identities#id` | redirect drops anchor | `/profile-intelligence?tab=identities` |

Nav (unchanged, verified by `relay-shell-nav.test.ts`): Home · Sales · Jobs ·
Inbox · Work · Team · Content · Insights · Settings · Admin, with role-gated
secondary rails and the mobile More sheet.

---

## 4. Verification evidence

| Gate | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `eslint` on changed files | 0 errors |
| `vitest run` | **2 failed / 6140 passed / 5 skipped** — the 2 are live-provider tests that skip in CI |
| `tests/relay-shell-nav.test.ts` | 42 passed |
| sales/workspace contracts | 80 passed |
| daily-action contracts | 19 passed |
| `npm run build` | exit 0, route table emitted |
| Authenticated staging E2E | 19/19 passed (§5.1) |
| Deep-link browser check | 7/7 passed (§5.2) |

Note: `tests/accountability-service.test.ts` is a real-DB test that is flaky
under full-suite parallel load (30 s alone); it passed in isolation and on re-run.
It is unrelated to these changes.

---

## 5. Authenticated browser pass

Disposable local Postgres (`127.0.0.1:5433/relay_staging_local`), rebuilt with
`scripts/qa/staging-bootstrap.mjs` + `staging-fixtures.mjs`, app started with
`.env.staging`. Real Better Auth sessions, real Postgres/RLS.

### 5.1 `scripts/qa/staging-e2e.mjs` — 19/19 passed

- manager signs in; queue shows teammate- and member-owned conversations; **no
  org-B data leak**; opens a teammate thread; sees message history; intelligence
  pane loads; composer names a sending profile; refresh keeps selection; no page
  errors.
- member sees own conversations; does not see an identity with no seat/coverage.
- direct API for an out-of-scope conversation → **404**; cross-org conversation →
  **404**.
- suspended account refused at `/login`.
- Admin Work Setup renders; real save → **200**; stale revision → **409**;
  over-target allocation → **400**.

### 5.2 Deep-link fix, verified in the browser — 7/7 passed

| Check | Result |
|---|---|
| admin signs in | ok |
| `/leads?filter=new` opens the **New** view | ok |
| `/leads?filter=won` opens the **Won** view | ok |
| `/leads?filter=followup` opens **Follow-ups** | ok |
| `/team/eval` renders (no longer orphaned) | ok |
| Admin → System links the Eval Harness | ok |
| no page errors | ok |

Note: `/inbox-fixture` returns 200 in `next dev` over plain HTTP because the
proxy deliberately skips its session check outside production HTTPS
(`src/proxy.ts:86`). The new `PROTECTED_PREFIXES` entry is enforced in
production.

---

## 6. Part 2 — data correctness and completion (this branch)

Branch `feat/v4.9-product-ux`, rebased onto `origin/main` (`fa3242c9`); the
Part-1 working tree was stashed and reapplied cleanly.

### 6.1 The three critical data defects — fixed

| Defect | Root cause | Fix |
|---|---|---|
| **Suppressed leads re-entered the queue** | `rankNextActions` step 2 derived actions from raw `input.leads`, bypassing the suppression `buildRelayQueue` applies. | `NextBestActionInput.suppressedLeadIds`; both `/dashboard` and `/tasks` hoist one suppression read and feed the queue **and** the ranker. Test: `SUPPRESSED_LEADS_NEVER_REINTRODUCED`. |
| **Shared-lane target vs own contribution** | `buildProfilesToday` compared the rep's own `completedCount` against the **account-wide lane** `targetCount`; a shared, unallocated lane made the rep read "0 of 30 / Behind". | Reuse the store's canonical `personalTargetCount` (`allocation ?? (shared ? 0 : laneTarget)`) for `remaining`/`status`; the card shows the personal commitment and marks a shared-unallocated lane "Shared plan" instead of blaming the rep. Tests: `SHARED_LANE_PERSONAL_COMMITMENT`, `SHARED_LANE_NO_FALSE_SHORTFALL`. |
| **Upwork due follow-ups never appeared** | `/dashboard` filtered `status !== 'APPLIED'` before the projection, making the projection's `APPLIED` follow-up branch unreachable. | Keep APPLIED jobs, filter candidates with the exported `upworkDailyAction` predicate, then let the projection rank. Tests: `UPWORK_APPLIED_FOLLOWUP_SURFACES`. |

### 6.2 Rep Today — honest states

- Rep day state (Missed / At risk / Critical) now drives the status pill via
  `repDayStateLabel`; `MISSED` no longer reads "Working today".
- Non-working days suppress target shortfalls and the progress bar across
  `v4-rep-home`, `daily-jobs` and the per-profile cards ("Numbers are not due
  today").
- The work window now comes from the org `OperatingPolicy`
  (`workdayStart`/`workdayEnd`) instead of a hard-coded 9–17; the responsibility
  workspace loads and forwards the policy.
- `dayVerdict(0,0,…)` returns a neutral "No numbers today" when no target is
  assigned.
- `SEND_MESSAGE` shows its canonical CTA ("Send message"), not "Reply".

### 6.3 Admin Command Center — every metric drills down

- Team stat strip: working → `/team`, target → `/admin/targets` (admin) or
  `/team/performance?view=targets` (manager), coverage → `/team`,
  acknowledgement → `/team/profiles`, replies → `/chats?view=waiting_me`,
  overdue → `/tasks?view=overdue&scope=team`, unassigned → `/team/profiles?view=unassigned`.
- Admin home: `Fact` takes an href; replies/overdue link out; movement rows are
  links; the Work Setup action is unconditional.
- Availability is surfaced in the operator card; pending approvals render even
  when every profile is COVERED; the action-queue label uses the true total
  (render capped at 12).
- `/team` now forwards `isAdmin || isOwner || MANAGE_TEAM_TARGETS` as
  `canManageTargets`.

### 6.4 Incidental root-cause fix found by the browser pass

`computeAccountRevision` called `client.raw` **detached**; the Postgres/Neon
`raw` reads `this.executor`, so every Work Setup save carrying an
`expectedRevision` returned HTTP 400 on the Postgres provider. Present on
`origin/main`; fixed by binding. Test:
`calls raw as a this-bound method…`.

### 6.5 Fixture correctness

`scripts/qa/staging-fixtures.mjs` reused one id for both allocation rows, so the
manager's share was silently dropped (`on conflict do nothing`). Fixed; the
staging DB now provisions both allocations.

---

## 7. Verification (final)

| Gate | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `eslint .` | 0 errors (796 warnings) |
| `vitest run` | **2 failed / 6306 passed / 16 skipped** — both are live-provider tests that skip in CI |
| `npm run build` | exit 0, route table emitted |
| `scripts/qa/staging-e2e.mjs` | **19/19** |
| Data-fix browser check | **5/5** (shared lane, 3 drill-downs, suppressed lead) |

Live-provider failures, honestly classified: `tests/company-extraction.test.ts`
and `tests/intelligence-v3/live-abdulhakim.test.ts` require a working
`OPENAI_API_KEY`; `.github/workflows/ci.yml` runs `pnpm test` with no keys, where
they skip.

---

## 8. Remaining risks / not done

- The rep next-action queue still does not surface **weekly trend / activity
  evidence** (computed by the dead `rep-home-view` payload); that is a feature,
  not a defect.
- Three overlapping primitive generations (`ui/`, `v3/`, `v4/`) and ~30 dead
  tokens remain; no caller was migrated, so nothing was deleted.
- `/api/admin/performance`, `/rep-performance`, `routing-opportunities` are
  correctly gated but have no live caller (latent).
- No screenshots: the harness cannot hold a desktop window; DOM/HTTP evidence
  was used instead.
- No production migration, deploy, or data change was performed.

---

## 9. GO / NO-GO

**GO** for merge and staging verification: typecheck, lint, build, the
deterministic unit suite and the authenticated browser passes are green, and no
capability was removed.

**NO-GO for production activation** until the owner confirms the live-provider
test classification and completes the usual release checklist (credential
rotation, deployed-SHA verification).
