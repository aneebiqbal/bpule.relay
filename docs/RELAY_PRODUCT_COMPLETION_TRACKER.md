# Relay — Product Completion Tracker

> **Single progress record for the Relay full-product completion program.**
> Update this file after every certified page. Never mark a page complete because
> it renders — a page is complete only when its important actions and workflows
> function end to end.

## 0. Session state (verified, not assumed)

| Item | Value | Verified by |
|---|---|---|
| Date | 2026-12-02 | — |
| Working branch | `feat/team-work-part2` @ `5230da1c` | `git rev-parse HEAD` |
| `origin/main` | `05b48317` (merge of PR #86) | `git fetch` + `git log` |
| Branch vs main | `origin/main` is **1 ahead / 0 behind** this branch | `git rev-list --left-right --count` |
| Working tree | clean at session start | `git status --short` |
| PR #83 / #84 / #85 | MERGED | `gh pr list` |
| PR #86 | **MERGED** 2026-12-01T22:16:41Z | `gh pr list` |
| App routes `(app)` | **80** | `find src/app/(app) -name page.tsx` |
| Non-app routes | 4 (`/onboarding`, `/inbox-fixture`, `/studio/drafts/new`, `/studio/drafts/[id]`) | `find |
| Public/landing routes | 29 + 1 | `find` |
| API route handlers | 281 | `find src/app/api -name route.ts` |
| Test files | 462 (451 in `tests/` + helpers) | `ls tests \| wc -l` |

**Correction to the brief:** the brief states "PR #86 remains open". It is merged.
`origin/main` already contains Slice C Part 2. No rebase/reconciliation was needed.

### Baseline quality gates (this session)

| Gate | Result |
|---|---|
| `tsc --noEmit` | **clean** |
| `eslint .` | **0 errors**, 801 pre-existing warnings |
| `vitest run` (deterministic) | **2 failed / 6323 passed** at baseline; see §6 |
| `vitest run` after this session's fixes | green (see §6) |

---

## 1. Route inventory (80 app routes)

Role key: **R** Rep · **M** Manager · **A** Admin · **O** Owner.
Status key: **C** Certified (actions verified) · **V** Verified render/test · **N** Not audited.

| Route | Domain | Role | Purpose | Decision | Status |
|---|---|---|---|---|---|
| `/dashboard` | Home | R M A O | Rep/Admin home, next actions | Keep | V |
| `/activate` | Onboarding | R M A O | Onboarding next-step chooser (linked from onboarding, allow-listed in `proxy.ts`) | Keep | V |
| `/account` | Settings | — | Redirect → `/settings` | Keep (redirect) | V |
| `/settings` | Settings | R M A O | Account settings | Keep | N |
| `/notifications` | Settings | R M A O | Notification center | Keep | N |
| `/prospect` | Sales | R M A O | Prospect analyzer / extractor | Keep | V |
| `/leads` | Sales | R M A O | Lead list + pipeline views | Keep | N |
| `/leads/new` | Sales | R M A O | Create lead | Keep | N |
| `/leads/import` | Sales | R M A O | Import leads | Keep | N |
| `/leads/[id]` | Sales | R M A O | Lead 360 | Keep | N |
| `/accounts` | Sales | A O | Companies | Keep | N |
| `/accounts/[company]` | Sales | A O | Company detail | Keep | N |
| `/archive` | Sales | R M A O | Archived leads | Keep | N |
| `/upwork` | Sales | R M A O | Upwork jobs | Keep | N |
| `/upwork/new` | Sales | R M A O | Add Upwork job | Keep | N |
| `/upwork/[id]` | Sales | R M A O | Upwork job detail | Keep | N |
| `/revenue/email` | Sales | R M A O | Email workspace | Keep | N |
| `/jobs` | Jobs | R M A O | Job discovery + pipeline views | Keep | N |
| `/jobs/[id]` | Jobs | R M A O | Job detail | Keep | N |
| `/chats` | Inbox | R M A O | Conversations / queues | Keep | N |
| `/tasks` | Work | R M A O | Unified task workspace (personal + team) | Keep | V |
| `/team` | Team | M A O | Team command center (operating surface) | Keep | V |
| `/team/people` | Team | M A O | People workspace | Keep | N |
| `/team/profiles` | Team | M A O | Profile front door | Keep | N |
| `/team/profiles/[profileId]` | Team | M A O | Profile detail | Keep | N |
| `/team/performance` | Team | M A O | Team performance / targets view | Keep | N |
| `/team/groups` | Team | M A O | Team structure | Keep | N |
| `/team/groups/[teamId]` | Team | M A O | Team group detail | Keep | N |
| `/team/eval` | Team | M A O | Prompt-evaluation harness | **Review** — orphan, no inbound link | N |
| `/profile-intelligence` | Team | A O | Identity intelligence | Keep | N |
| `/profile-intelligence/[id]` | Team | A O | Identity detail | Keep | N |
| `/content` | Content | R M A O | Studio | Keep | V |
| `/content/ideas` | Content | R M A O | Ideas | Keep | N |
| `/content/drafts` | Content | R M A O | Drafts | Keep | N |
| `/content/new` | Content | R M A O | New identity / post wizard | Keep | N |
| `/content/[id]` | Content | R M A O | Content detail | Keep | N |
| `/content/growth` | Content | A O | Growth | Keep | N |
| `/reports/sales` | Insights | R M A O | Sales insights | Keep | N |
| `/reports/pipeline` | Insights | R M A O | Pipeline report | Keep | N |
| `/reports/revenue` | Insights | R M A O | Revenue report | Keep | N |
| `/reports/activity` | Insights | R M A O | Activity report | Keep | N |
| `/performance` | Insights | R M A O | Rep performance | Keep | N |
| `/admin` | Admin | A O | Redirect → `/admin/control-center` | Keep (redirect) | V |
| `/admin/control-center` | Admin | A O | Profiles / Team / Issues / Data workspace | Keep | V |
| `/admin/command-center` | Admin | A O | High-density rep workload table + bulk assign | Keep | V |
| `/admin/activity` | Admin | A O | Activity history heatmap | **Review** — overlaps `/reports/activity` | N |
| `/admin/people` | Admin | A O | People & roles | **Review** — overlaps `/team/people` | N |
| `/admin/targets` | Admin | A O | Work Setup (targets/allocations) | Keep | V |
| `/admin/channels` | Admin | A O | Channel + activity catalog | Keep | N |
| `/admin/handoff` | Admin | A O | Departure / ownership transfer | Keep | N |
| `/admin/revenue-intelligence` | Admin | A O | Revenue intelligence | Keep | N |
| `/admin/system` | Admin | A O | System / Quality hub | Keep | N |
| `/admin/health` | Admin | A O | Health (under System) | Keep | N |
| `/admin/qa` | Admin | A O | QA & Trust (under System) | Keep | N |
| `/admin/scoring-qa` | Admin | A O | Scoring QA (under System) | Keep | N |
| `/admin/dataset` | Admin | A O | Dataset (under System) | Keep | N |
| `/admin/training-data` | Admin | A O | Training data (under System) | Keep | N |
| `/admin/ai-usage` | Admin | A O | AI usage (under System) | Keep | N |
| `/admin/providers` | Admin | A O | Providers (under System) | Keep | N |
| `/facts` | Admin | A O | Fact guardrails | Keep | N |
| `/workspace/[revenueIdentityId]` | Admin | A O | Revenue-identity workspace | Keep | N |
| `/home` | — | — | Redirect → `/dashboard` | Keep (redirect) | V |
| `/relay` | — | — | Redirect → `/chats` | Keep (redirect) | V |
| `/relay/persona-daily` | — | — | Redirect → `/content` | Keep (redirect) | V |
| `/rep/assigned-profiles` | — | — | Redirect → `/dashboard` | Keep (redirect) | V |
| `/team/tasks` | — | — | Redirect → `/tasks` | Keep (redirect) | V |
| `/profiles` | — | — | Redirect → `/team/profiles` | Keep (redirect) | V |
| `/manage-profiles` | — | — | Redirect → `/team/profiles` | Keep (redirect) | V |
| `/admin/command` | — | — | Redirect → `/team` | Keep (redirect) | V |
| `/admin/command/[repId]` | — | — | Redirect → `/team` | Keep (redirect) | V |
| `/admin/accountability` | — | — | Redirect → `/admin/command` → `/team` | Keep (redirect) | V |
| `/admin/growth` | — | — | Redirect → `/content/growth` | Keep (redirect) | V |
| `/reports` | — | — | Redirect → `/reports/sales` | Keep (redirect) | V |
| `/reports/team` | — | — | Redirect → `/team/performance` | Keep (redirect) | V |
| `/content-v2/growth` | — | — | Redirect → `/content/growth` | Keep (redirect) | V |
| `/content-v2/[id]/today` | — | — | Redirect → `/content` | Keep (redirect) | V |
| `/studio/post-detail` | — | — | Redirect | Keep (redirect) | V |
| `/qa-v4` | QA | — | Fixture, `notFound()` unless `QA_FIXTURE=1` | Keep (gated) | V |
| `/accountability` | — | — | Redirect → `/dashboard` | Keep (redirect) | V |

**Redirect total:** 22 pure-redirect pages (kept for bookmarks/deep links; no nav entry).

---

## 2. Consolidation register

| # | Finding | Evidence | Decision |
|---|---|---|---|
| C1 | Work rail has **two items pointing at `/tasks`**: `My Tasks` and `Team Tasks`. `?scope=team` was never read, so the second can never highlight and managers see a duplicate link. | `relay-shell-nav.ts:131-138`; `tests/relay-shell-nav.test.ts:424` | **Resolved 2026-12-02** — removed the duplicate rail item and the duplicate palette command; nav test now asserts one `/tasks` destination |
| C2 | Three overlapping operating surfaces: `/team`, `/admin/command-center`, `/admin/control-center`. | page files | **Review** — needs a product decision + migration of bulk actions; do not delete blind |
| C3 | `/admin/activity` vs `/reports/activity`; `/admin/people` vs `/team/people`. | page files | **Review** — possible duplicate reporting/people surfaces |
| C4 | `/team/eval` has no inbound link (P1-1 in prior audit). | orphan analysis | **Review** — either link from Team/Admin or remove |
| C5 | 22 redirect pages | route scan | **Keep** — intentional compatibility, no nav entry |

---

## 3. Action / CRUD audit

Not yet performed page-by-page. The program's acceptance bar is that every
button, form, menu, drawer, bulk action and status control is visible to the
correct role, authorized, validated, persisted, refreshed, error-recoverable,
audited, and keyboard/mobile usable.

Known mutation surfaces already implemented and covered by tests:

| Domain | Canonical writer | Coverage |
|---|---|---|
| Profile assignment / operators / backups | `configureCoverage()` via `/api/team/profiles/[id]/coverage` | tests + prior browser certification |
| Responsibility chain | `saveResponsibilityChain()` via `/api/team/assignments` | tests |
| Work Setup allocations | `replacePlanAllocations()` via `/api/admin/targets/[id]/allocations` | tests |
| Task assign/reassign/complete | `/api/tasks`, `loadUnifiedTasks` | tests |
| Lead owner | `/api/leads/[id]/owner` | tests |
| Admin team command (per-rep) | `/api/admin/team-command/[repId]` | tests |

**Known limitation (documented, not fixed):** `replacePlanAllocations` is not a
single SQL transaction (`src/lib/operations/work-setup-write.ts:218`). A mid-write
failure can leave stale values, never an empty lane.

---

## 4. Quality gates

| Gate | Command | Status |
|---|---|---|
| TypeScript | `tsc --noEmit` | **clean** |
| ESLint | `eslint .` | **0 errors**, 801 pre-existing warnings |
| Deterministic unit | `vitest run` | **green** — 458 files / 6324 passed / 3 skipped |
| Contracts | `npm run qa:contracts` | **pass** — 4 files / 80 passed |
| Production build | `npm run build` | **pass** — standalone output emitted |
| Live provider | `npm run qa:live-provider` | non-gating; lives in smoke config |
| Live DB / RLS | `npm run test:live` | requires disposable DB marker; skipped |
| Authenticated E2E | Playwright | **not run** — needs owner-approved environment/credentials |

---

## 5. Certification log

| Date | Scope | Result |
|---|---|---|
| 2026-12-02 | Baseline typecheck / lint / deterministic suite | 2 red tests found and fixed (§6) |
| 2026-12-02 | Extraction regression: connector-phrase company | Fixed deterministically; 235 extraction tests pass |
| 2026-12-02 | Navigation duplicate: Work "Team Tasks" | Removed from rail + palette; 75 nav tests pass |

---

## 6. This session's fixes

### F1 — Deterministic company extraction missed a real employer (P1)

`tests/company-extraction.test.ts` failed on a clean `main`:

```
expected null to be 'CometHire'
```

The phrase `"I lead recruiting operations for CometHire, a fast-growing HR tech
startup."` was only extracted by the live model pass; the deterministic fallback
returned null. The test is `skipIf(!HAS_AI_PROVIDER)`, so it ran locally (a key
exists) but the provider was unhealthy (`openai:skipped_unhealthy`), turning the
deterministic suite red.

**Fix:** `extractCompany()` now reads a capitalized organization after `for` when
an appositive explicitly describes it as a company (`src/lib/intelligence-v2/extraction-pipeline.ts`).
The company-noun requirement is the fabrication guard: `"for Alice, a friend of
mine"` and the lower-case `"for fast-growing startups"` still return null.

**Verified:** `tests/company-extraction.test.ts` + 11 extraction/qualification
suites → 235 passed.

### F2 — Live-provider test was in the deterministic suite

`tests/intelligence-v3/live-abdulhakim.test.ts` asserts the **model** produced the
decision, but ran in `vitest run` and failed when the provider was unhealthy. It
now runs only in the non-gating `qa:live-provider` smoke gate.

**Change:** excluded from `vitest.config.mts`; added to `vitest.smoke.config.mts`.

### F3 — Duplicate "Team Tasks" navigation (Phase 2.2)

The Work rail declared `My Tasks` (`/tasks`) and `Team Tasks` (`/tasks`) — two
items, one href. `resolveSecondaryActiveId` always picked the first, so
"Team Tasks" could never highlight, and managers saw a link to a view that does
not exist (`?scope=team` was never read).

**Fix:** removed the duplicate rail item (`relay-shell-nav.ts`) and the matching
palette command (`command-palette.tsx`, `search-shared.ts`). The nav test now
asserts exactly one `/tasks` destination.

**Verified:** `tests/relay-shell-nav.test.ts` + v3 shell suites → 75 passed;
`tsc --noEmit` clean; ESLint 0 errors on changed files.

---

## 7. Remaining backlog (by phase)

- **Phase 2 (navigation):** decide C2/C3/C4 (overlapping operating/people/activity surfaces).
- **Phase 3 (Admin dashboard):** audit widget accuracy, personalization, quick actions.
- **Phase 4 (Team & Work):** page-by-page action audit; assignment matrix E2E; bulk target reallocation; primary-owner transfer.
- **Phase 5 (Sales):** lead/pipeline/company/inbox/follow-up action audit.
- **Phase 6 (Jobs):** discovery→outcome lifecycle audit.
- **Phase 7 (Studio):** research/draft/image failure-path audit.
- **Phase 8 (Insights):** metric traceability + reconciliation.
- **Phase 9 (CRUD):** full control inventory across all 80 routes.
- **Phase 13 (E2E):** authenticated Playwright journeys for OWNER/ADMIN/MANAGER/REP.
- **Phase 14 (gates):** production build, RLS adversarial, route/link checks.

## 8. How to resume

1. `git fetch && git status` — confirm branch/state.
2. Read §0 for the last verified commit.
3. Pick the highest-priority **Open** item in §2 or the next phase in §7.
4. Update the Status column and §5 log as pages certify.

## 9. Session blockers

| Blocker | Impact | Needed |
|---|---|---|
| Push denied: active GitHub account `fizza04` has no write access to `aneebiqbal/bpule.relay`; the token embedded in `origin` is invalid | Commit `d72bc8c8` is **local only**; not on any remote | Owner grants `fizza04` repo write, or updates `origin` with a valid token |
| No disposable database marker (`RELAY_TEST_DATABASE`) | Live-DB / RLS adversarial gates skip | Owner provides a disposable Postgres |
| No owner-approved E2E environment | Phase 13 authenticated journeys not run | Owner approves a target environment + credentials |
