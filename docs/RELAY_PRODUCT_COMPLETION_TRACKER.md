# Relay — Product Completion Tracker

> **Single progress record for the Relay full-product completion program.**
> Update this file after every certified page. Never mark a page complete because
> it renders — a page is complete only when its important actions and workflows
> function end to end.

## 0. Session state (verified, not assumed)

| Item | Value | Verified by |
|---|---|---|
| Date | 2026-12-02 | — |
| Working branch | `feat/relay-v65-completion-baseline` (V6.5 completion program) | `git rev-parse HEAD` |
| Focused P0 branch | `fix/analyzer-selected-profile` @ `1773cb44` on `origin`, based on `origin/main` — Analyzer fix only | `git ls-remote` |
| `origin/main` | `05b48317` (merge of PR #86) | `git fetch` + `git log` |
| Branch vs main | **6 ahead / 1 behind** (the 1 behind is the PR #86 merge commit, already an ancestor) | `git rev-list --left-right --count` |
| Working tree | clean | `git status --short` |
| PR #83 / #84 / #85 | MERGED | `gh pr list` |
| PR #86 | **MERGED** 2026-12-01T22:16:41Z | `gh pr list` |
| App routes `(app)` | **80** | `find src/app/(app) -name page.tsx` |
| Non-app routes | 4 (`/onboarding`, `/inbox-fixture`, `/studio/drafts/new`, `/studio/drafts/[id]`) | `find |
| Public/landing routes | 29 + 1 | `find` |
| API route handlers | 281 | `find src/app/api -name route.ts` |
| Test files | 465 (454 in `tests/` + helpers) | `ls tests \| wc -l` |
| Disposable PostgreSQL | **available** — `127.0.0.1:5433/relay_staging_local`, 219 migrations, 186 tables, roles `relay_app`/`relay_service`; `relay_browser_qa` for browser QA | `psql` + `pg_isready` |

**Correction to the brief:** the brief states "PR #86 remains open". It is merged.
`origin/main` already contains Slice C Part 2. No rebase/reconciliation was needed.

### Baseline quality gates (this session)

| Gate | Result |
|---|---|
| `tsc --noEmit` | **clean** |
| `eslint .` | **0 errors**, pre-existing warnings only |
| `vitest run` (deterministic) | **6340 passed / 29 skipped / 0 failed** |
| `vitest run --config vitest.live.config.mts` | **202 passed / 17 skipped / 0 failed** |
| `npm run qa:contracts` | 80 passed |
| `npm run build` | pass |
| Browser journey (Admin→Rep) | 19/19 |
| Browser journey (Analyzer selected profile) | **26/26** |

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
| Work Setup allocations | `replacePlanAllocations()` via `/api/admin/targets/[id]/allocations` | deterministic hardening + **real PostgreSQL regressions** |
| Task assign/reassign/complete | `/api/tasks`, `loadUnifiedTasks` | tests |
| Lead owner | `/api/leads/[id]/owner` | tests |
| Admin team command (per-rep) | `/api/admin/team-command/[repId]` | tests |

**Resolved:** `replacePlanAllocations` is now one physical transaction with
cross-org validation, lane-target validation, duplicate prevention,
compare-and-set revision protection, and rollback on partial failure (F4).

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
| Live DB / RLS | `npm run test:live` | **runs** — disposable cluster on `127.0.0.1:5433`; 186 passed / 3 pre-existing failures (see §10) |
| Authenticated E2E | Playwright | **not run** — needs owner-approved environment/credentials. The 20-step Admin→Rep journey is covered against real PostgreSQL by `tests/admin-rep-journey-live.test.ts` |

---

## 5. Certification log

| Date | Scope | Result |
|---|---|---|
| 2026-12-02 | Baseline typecheck / lint / deterministic suite | 2 red tests found and fixed (§6) |
| 2026-12-02 | Extraction regression: connector-phrase company | Fixed deterministically; 235 extraction tests pass |
| 2026-12-02 | Navigation duplicate: Work "Team Tasks" | Removed from rail + palette; 75 nav tests pass |
| 2026-12-02 | Disposable PostgreSQL unblocked | `.env.test` pointed at a dead port; live suite now runs |
| 2026-12-02 | Work Setup allocation integrity (F4) | Atomic + guarded; 6 real-PostgreSQL regressions pass |
| 2026-12-02 | Admin→Rep journey (F5) | 20 steps pass against real PostgreSQL with RLS clients |
| 2026-12-02 | Research-run schema + RLS fixtures | 3 pre-existing live failures cleared; live suite 196 passed / 0 failed |
| 2026-12-02 | Authenticated browser journey | **19/19 checks pass** in production mode with real Better Auth sessions; 8 screenshots |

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

### F4 — Work Setup allocation integrity (Phase: transaction)

`replacePlanAllocations` wrote update-in-place → insert → deactivate with no
transaction of its own; its docstring called that a known shortcut. Both real
callers happened to wrap it, but the function was not safe to call directly and
performed no validation of its own.

**Fix** (`src/lib/operations/work-setup-write.ts`):
- the whole replacement runs in ONE transaction when the provider has one and
  the caller is not already inside one;
- `DbClient.inTransaction` lets a write join the caller's transaction instead of
  nesting a second connection (`saveWorkSetup` path);
- cross-organization guard — the plan row must belong to the actor's org;
- lane-target sum validation (stored target or explicit override);
- one seat per rep, positive integer shares;
- optional `expectedRevision` compare-and-set → `409 CONFLICT`;
- a partial write **throws**, so the transaction rolls the whole lane back;
- removed shares are deactivated, never deleted (credited history preserved);
- fails closed (`TRANSACTION_UNSUPPORTED`) when the provider has no transaction.

The route surfaces `expectedRevision` and maps `CONFLICT` → 409.

**Verified:** `tests/work-setup-hardening.test.ts` → 11 passed;
`tests/work-setup-allocations-live.test.ts` → **6 passed against real
PostgreSQL**, including a trigger-injected failure that proves ROLLBACK (the
successful update is undone with the failed insert) and the `dpa_active_uniq`
partial unique index rejecting a duplicate active seat.

### F5 — Admin → Rep journey (Phase 4/6)

`tests/admin-rep-journey-live.test.ts` drives the 20 acceptance steps through
canonical writers and real RLS clients (`dbClientFor(authUserId)`), against the
disposable PostgreSQL:

admin assigns a profile (`configureCoverage`) → sets a daily target and
allocates the lane (`saveWorkSetup`) → assigns a task (`createAssignedTask`) →
the rep sees the profile and the task (`listExecutableIdentitiesForRep`,
`listAssignedTaskRows`) → completes the task (`completeAssignedTask`) → records
one valid activity (`record_activity_event`) → the ledger credits **exactly one**
(`daily_accountability`) → dashboard / team workload / rep performance all
reflect it → a follow-up is reassigned (`reassignAssignedTask`) → both rep
dashboards update → assignment and coverage history survives → cross-org access
is denied → a stale `expectedRevision` returns `CONFLICT` → summary totals
reconcile to direct SQL.

`saveWorkSetup` now resolves the org business date from its own client instead
of a request-scoped Supabase, so the canonical writer runs outside a request and
uses the organization date rather than UTC.

**Verified:** 1 passed; fixture self-cleans (0 rows left behind).

---

### F6 — Analyzer uses the SELECTED profile (P0)

**Reported symptom.** The Analyzer displayed two sender profiles. Selecting Aneeb
and clicking **Analyze** returned *"Something failed. That profile is not
available to you. Choose one of your assigned profiles."*

**Root cause (two defects, one contract).**

1. The Analyzer's **Sender match** panel is fed by the org-wide routing ranking
   (`senderRouting.rankings` ← `loadSenderCandidates`, which returns *every*
   active profile in the organization). Every row rendered a **Use this sender**
   button. But `/api/prospect/analyze` resolved the selection against the
   actor's **assignment-scoped** candidate set (`listAssignedProfiles`). Any
   profile the actor did not hold a seat on was therefore displayed as
   selectable and then refused — an OWNER/ADMIN was refused an organization
   profile they are authorized to use.
2. The route swallowed a profile-load failure into `profiles = []`, which
   produced the **same** "not available to you" message for a data/load problem.
   Missing data was reported as missing authorization.

**Fix — one canonical eligibility contract**
(`src/lib/profiles/analysis-eligibility.ts`), read by both surfaces:

| Role | Eligible profiles |
|---|---|
| OWNER / ADMIN | every active profile in the organization |
| MANAGER | the canonical executable scope (a profile is analyzable only when the manager holds a seat) |
| REP / MEMBER | the same canonical executable scope (owned, operator, coverage) |

The organization is a hard boundary; cross-organization ids never resolve.
Analyzing with a profile stays separate from sending with it.

- `GET /api/profiles?assigned=1` (the Analyzer selector) and
  `POST /api/prospect/analyze` now both call `listAnalysisEligibleProfiles`, so
  an offered profile is always an acceptable one.
- `loadSenderProfiles` / `loadSenderCandidates` accept the canonical eligibility
  set, so the ranking's `accessibleToRep` is exactly the set the endpoint
  validates against.
- The route reports a profile-load failure as *"Your sender profiles could not be
  loaded. Reload the page and try again."* — never as an authorization verdict.
- The result carries `selectedProfileName` and `selectedProfileKnowledgeReady`;
  the UI renders **"Analyzed using: Aneeb"** and a *Profile data incomplete*
  notice with a **Complete the profile** link instead of an access error.

**UI behaviour.** Only an eligible ranking row is a button; every other profile
is a labelled, non-interactive row naming who holds it. A manual selection is
never overwritten (the workspace default is corrected, a hand-made pick is not),
and the selection is persisted in the prospect draft so a refresh keeps it.

**Files changed.** `src/lib/profiles/analysis-eligibility.ts` (new),
`src/app/api/prospect/analyze/route.ts`, `src/app/api/profiles/route.ts`,
`src/lib/relay/sender-suggestion.ts`, `src/lib/relay/routing-context.ts`,
`src/components/prospect/prospect-analyze.tsx`,
`src/components/prospect/prospect-result.tsx`, `src/lib/prospect/draft.ts`.

**Tests.**
- `tests/analyzer-selected-profile.test.ts` — role rules, the selector/analyze
  parity, and the sender-ranking UI (a held profile is never a "Use" action).
- `tests/analyzer-eligibility-live.test.ts` — real RLS clients against the
  disposable PostgreSQL: owner org scope, member executable scope, selector set
  == analyze candidate set, held profile refused, and per-profile match scores
  computed from each profile's own knowledge.
- Source contracts updated in `tests/profile-assignment-parity.test.ts`,
  `tests/profile-onboarding-contracts.test.ts`,
  `tests/upwork-profile-assignment.test.ts`,
  `tests/prospect-lead-flow-contracts.test.ts`.

**Browser evidence.** `scripts/qa/v65-analyzer-selected-profile.mjs` — production
build, real Better Auth sessions, disposable database: **16/16 checks**. Selecting
Aneeb analyses as Aneeb (`selectedProfileId` + `selectedProfileName`), switching
to Fiza clears the Aneeb attribution, a refresh keeps the selected sender and the
result, a held profile is not offered to a rep, a rep's unauthorized analyse is
refused, a cross-organization profile id is refused, and an incomplete profile
analyses with a data warning. Screenshots: `docs/qa-shots/analyzer-01…02`.

> **Provider note.** In this run every AI provider was unavailable
> (`opencode/groq/longcat: missing_credentials`, `openai: 429`), so the V3
> pipeline used its built-in deterministic fallback. Sender eligibility and
> sender selection run **after** scoring and are provider-independent, so the
> selection evidence above is unaffected. No fallback output was fabricated by
> this change.

---

### F7 — Analyzer final certification (P0 close-out)

**1. No truncation.** `listAnalysisEligibleProfiles` pages `revenue_identities`
with `.range()` (500/page, ordered by id) and chunks the profile allow-list
(200/call). `tests/analyzer-eligibility-live.test.ts` provisions **505 eligible
profiles / 505 identities** and asserts every one is discovered — the old
`.limit(500)` dropped the tail.

**2. End-to-end binding.** The browser journey selects Aneeb and asserts the
server's own provenance: `selectedProfileId` = Aneeb's canonical id,
`selectedProfileName` = "Aneeb", `senderRankings` entry `senderId` = Aneeb with
`accessibleToRep: true`, and `Analyzed using: Aneeb` on screen. **Verified
profile-specific evidence** from the run:

```json
{"senderId":"…0001","name":"Aneeb","platform":"linkedin","profileMatch":70,
 "reasons":["Strong skill overlap: react, node, node.js",
           "Verified proof directly relevant to lead needs"],
 "primaryProof":"Built a React and Node tenant portal for a property SaaS",
 "knowledgeReady":true,"accessibleToRep":true}
```

The match is computed from `loadSenderCandidates`, which reads that profile's
`primary_skills` / `technologies` / `service_capabilities` / `specialties` and
its proof cards; the connection note is generated from `bestSender` +
`bestSenderProof`. Persistence binds the same id: `captureProspect` stores
`senderProfileId` and the selected `revenueIdentityId`.

**3. No cross-sender leak.** The analysis cache key (`analysisFingerprint`) and
the in-process SSE cache key include the selected `profileId` **and**
`identityId`, and the legacy dedup key now carries the profile too. Switching to
Fiza re-runs with Fiza's id and produces `Analyzed using: Fiza` with no Aneeb
attribution.

**4. Fallback ≠ live generation.** The route now returns `decisionProvider`,
`decisionModel`, `decisionFallback` and `extractionFallback`. The result panel
shows **"AI provider unavailable — deterministic fallback … Scores and reasoning
are unverified. Treat them as a draft, not a provider-generated recommendation."**
The browser journey asserts the banner's presence matches the server flag, so a
live result can never carry it.

**5. Role matrix (real persisted assignments).** OWNER (`owner.stg`) and ADMIN
(`admin.stg`) are offered the org profiles and analyse with Aneeb; MANAGER
(`manager.stg`) and REP (`member.stg`) are not offered them and their analyse is
refused; a signed-in org-B user is refused. `tests/analyzer-eligibility-live.test.ts`
also proves **analysis permission ≠ sending permission**: the owner may analyse
with Hassan's profile while `listExecutableIdentitiesForRep` (the canonical
sending scope) excludes it.

**6. Incomplete profile data.** The route returns
`selectedProfileKnowledgeGap` (skills / headline / approved proof, read from the
profile and `getProfileEvidence`). The result panel names the missing fields and
offers **Complete the profile**. No credentials or experience are fabricated.

**7. Gates.** Deterministic, live PostgreSQL/RLS, contracts, production build and
authenticated Playwright all run (see §0). Live AI personalization stays
**BLOCKED** while provider credits are unavailable — every result in this run is
flagged as a deterministic fallback.

---

## 10. Live PostgreSQL — state and failures

The disposable cluster is `127.0.0.1:5433/relay_staging_local` (219 migrations,
186 tables, roles `relay_app` / `relay_service`). `.env.test` pointed at a dead
port `5439`; corrected to `5433` (gitignored, local only).

`npx vitest run --config vitest.live.config.mts` → **0 failed** after this
program's fixes. Three pre-existing failures were found and cleared:

| File | Root cause | Fix |
|---|---|---|
| `tests/research-live.test.ts` | `content_research_runs.id` had no default — the migration that added `default gen_random_uuid()` was a silent no-op behind `create table if not exists` | new migration `20261202150000_research_runs_id_default.sql` + corrected source migration |
| `tests/studio-rls-adversarial.test.ts` | fixture created a draft revision only for the owner persona, so a MEMBER had no same-org row to see (the policy is `own persona or org admin`, working as designed) | fixture now gives each role a revision it is entitled to |
| `tests/release-rls.test.ts` | same fixture gap for the MANAGER role | fixture now gives MANAGER and MEMBER their own revision |

The RLS policies themselves were **not** weakened: every assertion still proves
cross-organization rows are invisible and cross-org writes affect zero rows.

---

## 11. Authenticated browser journey (real sessions, real routes)

`scripts/qa/v65-browser-journey.mjs` runs against a production build of the app
(`next start`) pinned to a **separate disposable database**
(`relay_browser_qa` on `127.0.0.1:5433`, built by `staging-bootstrap.mjs` +
`staging-fixtures.mjs`). It signs in with real Better Auth credentials
(`admin.stg@org-a.test` / `member.stg@org-a.test` / `bowner.stg@org-b.test`),
drives the real route handlers through `page.evaluate(fetch)`, and reconciles
the result against direct SQL.

**Result: 19/19 checks passed.**

| # | Check |
|---|---|
| 1–3 | admin signs in; dashboard, Team Command Center and Work Setup render |
| 4 | assignment dry-run reports `ready` |
| 5 | admin assigns a profile (primary + operator) through `/api/team/assignments` |
| 6 | admin assigns a task through `/api/tasks` |
| 7–8 | rep signs in and sees the assigned task |
| 9 | rep completes the task (`DONE`) |
| 10–11 | rep records one valid activity; the ledger credits **exactly one** (2 → 3) |
| 12 | admin reassigns a follow-up; the record shows the new assignee |
| 13 | mobile viewport (390×844, touch) renders the rep task view |
| 14 | cross-org assignment is rejected — `Profile not found in this organization` |
| 15 | cross-org task write is rejected — `403` |
| 16–17 | task is `DONE` and the credit is persisted in `daily_accountability` (SQL) |

Screenshots: `docs/qa-shots/01…07` (desktop admin dashboard / Team / Work Setup,
rep tasks, post-reassign, mobile tasks, mobile Team).

### Environment notes (important)

- `.env.local` in the working tree points at the **production** Aiven database.
  The browser journey must never run against it. It runs with explicit
  `DATABASE_URL` / `SERVICE_DATABASE_URL` overrides pointed at
  `relay_browser_qa`.
- A separate git worktree was used because the project's primary `next dev`
  server (user-owned, port 3000) holds the dev lock.
- Dev-mode-only artifact found: over plain HTTP the proxy defers its auth
  redirect, so an unauthenticated `/dashboard` returns **500** instead of
  redirecting to `/login`. In production mode it correctly returns `307 →
  /login?next=%2Fdashboard`. Not fixed here (dev-only, and the proxy bypass is
  deliberate for the secure-cookie prefix).

### 11.1 Analyzer selected-profile journey

`scripts/qa/v65-analyzer-selected-profile.mjs` (fixtures:
`scripts/qa/analyzer-fixtures.mjs`) adds two organization profiles — **Aneeb**
(React/Node/PostgreSQL) and **Fiza** (Python/Django/AWS) — plus an **Empty
Profile** with no skills or proof, none of which any rep holds a seat on.

**Result: 26/26 checks passed** against a production build (`V3_CANONICAL=true`)
on `relay_browser_qa`.

| # | Check |
|---|---|
| 1–3 | the Analyzer offers Aneeb and Fiza, and Aneeb's option carries its canonical profile id |
| 4 | the pre-analysis summary reads "Prospecting as · LinkedIn · Aneeb" |
| 5 | selecting Aneeb and clicking Analyze reports "Analyzed using: Aneeb" |
| 6 | switching to Fiza reports "Analyzed using: Fiza" with no stale Aneeb attribution |
| 7–8 | a refresh keeps the selected sender **and** the completed analysis |
| 9 | the ranking lists each profile separately (not one shared sender model) |
| 10 | the server returns `selectedProfileId` = Aneeb and `selectedProfileName` = Aneeb |
| 11 | the ranking marks Aneeb analysable **and scores it from Aneeb's own data** — 70% match, "Strong skill overlap: react, node, node.js", proof "Built a React and Node tenant portal for a property SaaS" |
| 12 | the fallback banner's presence matches the server's `decisionFallback` / `extractionFallback` flag |
| 13 | the result reports `decisionProvider` / `decisionModel` (`deterministic_fallback` / `v3_fallback` in this run) |
| 14–16 | the empty profile still analyses; the server names the missing fields; the UI shows them and offers "Complete the profile" |
| 17 | a cross-organization profile id is refused — "That profile is not available to you." |
| 18–20 | a rep is not offered Aneeb/Fiza; a rep's unauthorized analyse is refused as unavailable, not as a generic failure |
| 21–22 | an OWNER is offered the org profiles and analyses using Aneeb |
| 23–24 | a MANAGER is not offered them and cannot analyse them |
| 25 | a signed-in org-B user's analyse is refused |

Screenshots: `docs/qa-shots/analyzer-01-selector.png`,
`analyzer-02-analyzed-aneeb.png`, `analyzer-03-incomplete-profile.png`.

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
| ~~Push denied~~ **Resolved 2026-12-02** — branch pushed to `origin` | `feat/relay-v65-completion-baseline` @ `9ca5aaf1` is on the remote | — |
| PR creation denied: `fizza04` can **push** but is not a collaborator (`must be a collaborator (createPullRequest)`) | The focused branch `fix/analyzer-selected-profile` @ `1773cb44` is on `origin`; no PR exists | Open https://github.com/aneebiqbal/bpule.relay/pull/new/fix/analyzer-selected-profile as a collaborator, or grant `fizza04` the **Triage** role |
| Production migration `20261202150000` not applied | Research-run inserts that omit `id` still fail in production | Owner reviews and applies the migration |
| Dev-only proxy artifact | Unauthenticated `/dashboard` over plain-HTTP dev returns 500 instead of redirecting to `/login`; production returns 307 correctly | Decide whether to harden the dev path |

---

## 10. V20.2 increment (2026-12-18)

Branch `release/v20-integration` @ `8197e6b1`. Certified `origin/main`
`6c243ef4` unchanged; production `883f497d` unchanged.

| Item | Status |
|---|---|
| Safe assignment removal (preview, classification, transactional end/delete) | Done (`6e292beb`) |
| Bulk end/delete with partial results | Done (`8197e6b1`) |
| Direct Apply submission crediting (idempotent) | Done (`55dc367f`) |
| Channel registry propagation (Team / Employee 360 / Profile 360 / Work Setup / Performance) | Done (`15480eae`) |
| Browser journeys A–D | PASS |
| Full unit suite | 8202 pass; 3 pre-existing failures also present at `603710e4` |
| Work templates as saved objects | Open — registry packs + Quick Assign apply them |
| AI-assisted channel configuration | Open (optional) |
| Fiverr / Contra dedicated workflows | Open — manual record path exists |
| Profile-optimization assignment from Profile 360 | Open — generic assignment exists |
| Independent security/RLS audit + release-gate certification | Open (owner-gated) |

Resumable: `git checkout release/v20-integration && git log --oneline -1`.
