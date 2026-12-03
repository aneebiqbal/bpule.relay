# RELAY V6.6 — P0 Audit & Remediation

> Live audit register. Every entry is evidence-based: reproduction, root cause,
> blast radius, fix, regression test, security impact, status.
> Severity: **P0** release blocker · **P1** critical workflow defect · **P2** usability/reliability.
>
> Production is **read-only** throughout. No production migration, no production
> write, no deploy, no merge without explicit owner approval.

## 1. Verified repository & environment state (2026-12-03)

| Item | Verified value | How |
|---|---|---|
| Working branch | `feat/relay-v65-completion-baseline` @ `db2837b7` | `git rev-parse HEAD` |
| `origin/main` | **`0823d32b`** (merge of PR #87) | `git fetch` + `git log` |
| Branch vs main | 4 behind / 9 ahead | `git rev-list --left-right --count` |
| PR #87 — Analyzer selected profile | **MERGED** 2026-12-02T19:20:19Z | `gh pr view 87` |
| Analyzer commits in main | `d97f8956`, `1773cb44` | `git log origin/main` |
| Focused branch | `fix/analyzer-selected-profile` @ `1773cb44` (merged) | `git ls-remote` |
| Open PRs | none from this program | `gh pr list` |
| Worktrees | `scout` (main), `analyzer-pr`, `v65-analyzer-qa`, `relay-command-center`, `relay-gate2`, `scout-studio-v3` | `git worktree list` |
| Unpushed commits | none (`HEAD` == `origin/feat/relay-v65-completion-baseline`) | `git rev-parse` |
| Migration files | 225 `.sql` (160 timestamped) | `ls supabase/migrations` |
| Production ledger | 158 timestamped versions, newest `20261130020000` | read-only `supabase_migrations.schema_migrations` |
| **Pending in repo, absent from production** | `20261110080000` (×2 files), `20261202150000` | `comm` of repo vs production ledger |
| Production database | Aiven `relay_prod_final` (read-only) | `.env.local` (secret redacted) |
| Disposable PostgreSQL | `127.0.0.1:5433` → `relay_staging_local`, `relay_browser_qa`, `relay_rehearsal`, `relay_studio_v3_test` | `psql \l` |
| Disposable ledger | 219 applied, includes `20261202150000` | `psql` |

### Migration findings

| Migration | Status | Assessment |
|---|---|---|
| `20261202150000_research_runs_id_default.sql` | **pending in production** | Additive: `alter table content_research_runs alter column id set default gen_random_uuid()`. No RLS change, brief ACCESS EXCLUSIVE, safely re-runnable. Latent trap only (the app always supplies `run.id`). |
| `20261110080000_upwork_lifecycle_v51.sql` | absent from production | **Intentional no-op** — production applied the version externally; the safe cutover is `20261110110000` + `20261110120000`. Must never be re-applied as a live migration. |
| `20261110080000_responsibility_reconciliation_v49.sql` | absent from production | **Version collision** with the no-op file above — two files share version `20261110080000`. A migration runner keyed on version cannot represent both. Needs an owner decision. |

---

## 2. P0 / P1 register

| ID | Severity | Title | Status |
|---|---|---|---|
| AN-01 | — | Analyzer selected-profile contract | **Verified / CLOSED** (PR #87 merged) |
| MIG-01 | P2 | `20261202150000` pending in production | Open — additive + idempotent (rehearsed), owner apply |
| MIG-02 | — | Duplicate migration version `20261110080000` | **Not a defect** — the runner matches file names and policy-skips the v4.9 file |
| DEP-01 | **P1** | Failed deploy left production on the broken release (no rollback) | **FIXED** — `deploy/activate.sh` restores the previous release |
| BUG-49 | **P1** | Follow-up back navigation lost the originating list | **FIXED** — shell-owned back link + `from=` filter preservation |
| BUG-50 | **P1** | Save Draft double-credited on retry | **FIXED** — content-hash idempotency key + request-scoped ledger client |
| BUG-51 | **P1** | Lead detail / preview drawer "Retry" for an authorized lead | **FIXED** — Lead 360 scope + fault-tolerant detail loader |
| BUG-52 | **P1** | Technical prospects rejected as login screens | **FIXED** — prospect markers outrank UI vocabulary |
| BUG-53a | **P1** | `mapProfile` dropped all structured profile knowledge | **FIXED** — full field mapping |
| BUG-53b | **P1** | Artificial 100% match from missing competitors | **FIXED** — `comparisonReady` + honest surface copy |
| BUG-53c | **P1** | Upwork ranker scored from `headline` only | **FIXED** — structured skills/technologies/industries/proof |
| BUG-53d | **P1** | Upwork page ranked a different candidate set than the selector | **FIXED** — eligible ids are the authority |
| ENH-01 | **P1** | Lead Lost: unauthorized route, owner mis-attribution, no audit event | **FIXED** |
| BUG-53e | **P1** | `lead-referral.ts` queried non-existent `profiles` columns → 500 | **FIXED** |
| ENH-02 | — | Three-follow-up policy | **Already implemented** — `MAX_FOLLOWUPS_PER_LEAD = 3`, 3/6/6 cadence |
| ENH-03 | P2 | Sender comparison before proposal | Partly addressed by BUG-53b |
| ACCT-D1 | **P1** | Heatmap/trend dropped `UPWORK_APPLICATION_SUBMITTED` | **FIXED** |
| ACCT-D3 | **P1** | Team Day counted the narrowest event set | **FIXED** |
| ACCT-D4 | **P1** | Admin/Manager activity lists hid most outreach | **FIXED** |
| ACCT-D5 | **P1** | One send credited every executable lane | **FIXED** — the lead's own lane |
| ACCT-D6/D7 | **P1** | Headline/Rep Today mixed populations | **FIXED** — one population |
| ACCT-D8/D9 | **P1** | `today` used UTC, not the org business day | **FIXED** |
| ACCT-D10 | P1 | Task truth split (`task_events` vs `assigned_tasks`) | Open |
| ACCT-D11 | P1 | Archived Upwork applications counted by Admin | **FIXED** |
| ACCT-D12 | P1 | Team Live "replies handled" counted inbound | **FIXED** |
| ACCT-S1 | **P1** | `/api/accountability/event` self-credit with no evidence | **FIXED** — `sourceEventId` mandatory |
| SEC-01 | P2 | `ci.yml` declares no `permissions:` block | Open |

---

## 3. Reproduction evidence

| ID | Evidence |
|---|---|
| DEP-01 | `deploy/activate.sh` switched `relay-current`, health-checked, and on failure called `fail` — leaving the broken release live. `tests/deploy-rollback.test.ts` drives the real script with stub `pm2`/`curl`/`mv` on a disposable filesystem and asserts the previous release is restored. |
| BUG-50 | `draft/route.ts` keyed the event on `version.id`, which is generated by the insert on the line above — a new key per request, so `action_events_idempotency_key_uniq` never fires. `tests/upwork-draft-idempotency.test.ts`. |
| BUG-51 | `src/lib/leads/preview.ts` authorized on `isProductAdmin \|\| owner === me \|\| revenue_identity_id === activeWorkspace`; the record page uses Lead 360 scope. Row → 404 → drawer "Retry"; name link → works. `tests/lead-preview-scope.test.ts`. |
| BUG-52 | `classifyInput` ran `UI_FRAGMENT_PATTERNS` before prospect markers. "…implement login, email verification, and password reset flows" → `IRRELEVANT` → `inputHardFail` → Analyzer stopped before any AI. `tests/bug-52-technical-prospect.test.ts`. |
| BUG-53a | `mapProfile` returned 9 fields of the 24 `Profile` declares. `tests/profile-mapper-knowledge.test.ts`. |
| BUG-53b | `rankSendersForLead` caps an unbounded point total at 100 with no candidate guard. `tests/sender-comparison-readiness.test.ts`. |
| BUG-53e | `profiles` has no `identity_name`, `skills`, `expertise`, `allowed_first_person_claims` or `status` columns (verified against the live schema). |
| ACCT-D1 | `ACTION_MAP` lacked `UPWORK_APPLICATION_SUBMITTED`; `activityDailySql` selected it and the JS canonicalizer discarded it. `tests/upwork-application-counting.test.ts`. |
| ACCT-D3/D4 | `OUTBOUND_ACTIONS` + `execution_status ∈ {sent, delivered}` and two hard-coded `MEANINGFUL_ACTIONS` lists excluded connections, DMs, follow-ups, emails and real Upwork applications. |

---

## 4. Root causes

| ID | Root cause |
|---|---|
| DEP-01 | The switch was not transactional: `relay-current` was moved before the health check, and the failure path had no previous-release restore. |
| BUG-50 | Idempotency key derived from a generated row id rather than the logical action. |
| BUG-51 | Two authorization authorities for the same record: the drawer used workspace identity, the page used operational scope. |
| BUG-52 | A lexical UI-fragment heuristic was allowed to veto real prospect evidence. |
| BUG-53a | The store mapper was written before Profile Intelligence and never extended. |
| BUG-53b | A relative score was presented as an absolute percentage with no comparison guard. |
| BUG-53e | A query was written against `revenue_identities` columns but run on `profiles`. |
| ACCT-D1 | Two canonicalizers (SQL set vs JS map) drifted. |
| ACCT-D3/D4 | Each surface re-implemented its own event list instead of the shared canonical set. |

---

## 5. Research findings

* OWASP ASVS 5.0 §5 (Authorization): every direct object reference must be
  authorized server-side with the same policy as the visible surface — BUG-51
  was exactly a second, narrower policy.
* PostgreSQL: an unqualified `UPDATE`/`SELECT` before a compare-and-set is a
  TOCTOU window; `SELECT … FOR UPDATE` inside the transaction closes it (ACCT-D5
  revision path).
* Idempotency: a key must identify the *logical* operation, not a generated
  entity (BUG-50).
* Playwright: role-based locators and authenticated sessions; a page load is not
  a workflow (Phase 12).

---

## 6. Fix implementation details

| ID | Files | Change |
|---|---|---|
| DEP-01 | `deploy/activate.sh`, `tests/deploy-rollback.test.ts` | Remember `relay-current` before the switch; on health failure restore it and restart pm2; keep the last 3 releases. `RELAY_DEPLOY_BASE` overridable for testing. |
| BUG-49 | `src/components/lead-workspace-simple.tsx`, `tests/bug-report-nov27.test.ts` | Back link targets `/chats?view=followups` (the queue), not `/leads?stage=follow_up_due`. |
| BUG-50 | `src/lib/upwork/draft-key.ts` (new), `src/app/api/upwork/jobs/[id]/draft/route.ts`, `tests/upwork-draft-idempotency.test.ts` | SHA-256 of the logical save as the idempotency key; pass the request-scoped client to `emitAction`. |
| BUG-51 | `src/lib/leads/preview.ts`, `src/app/(app)/leads/[id]/page.tsx`, `tests/lead-preview-scope.test.ts`, `tests/lead-detail-resilience.test.ts` | Drawer authorizes with `canOpenLead` + `resolveOperationalScope`; detail page reads `getSendSummary` (no whole-queue load) and every decorative read is fault-tolerant. |
| BUG-52 | `src/lib/prospect/qualification-gate.ts`, `tests/bug-52-technical-prospect.test.ts` | UI-fragment/login verdict yields when prospect markers are present. |
| BUG-53a | `src/lib/store/supabase-store.ts`, `tests/profile-mapper-knowledge.test.ts` | Map every `Profile` field. |
| BUG-53b | `src/lib/relay/sender-routing-engine.ts`, `src/app/api/prospect/analyze/route.ts`, `src/components/prospect/*`, `tests/sender-comparison-readiness.test.ts` | `RoutingResult.comparisonReady`; Analyzer warns when fewer than two candidates carry knowledge. |
| BUG-53e | `src/lib/lead-referral.ts` | Query real `profiles` columns; resolve `identity_name` from `revenue_identities`. |
| ACCT-D1 | `src/lib/performance/activity-model.ts`, `tests/upwork-application-counting.test.ts` | Map `UPWORK_APPLICATION_SUBMITTED → UPWORK_APPLIED`. |
| ACCT-D3/D4 | `src/lib/rep-day/team.ts`, `src/lib/team/load-admin-command-center.ts`, `src/lib/team/load-manager-home.ts` | Count the canonical `PERFORMANCE_ACTION_TYPES` with `execution_status !== 'failed'`; activity feeds use `OPERATIONAL_ACTION_TYPES`. |

### Second batch (2026-12-03)

| ID | Files | Change |
|---|---|---|
| BUG-49 | `src/components/lead-workspace-async.tsx`, `src/app/(app)/leads/[id]/page.tsx`, `src/components/leads/pipeline-utils.ts`, `src/components/leads/leads-table.tsx`, `src/components/lead-workspace-simple.tsx` | The detail shell renders one unconditional back link on every tab, fed by a `from=` param rebuilt from the table's filters; the mode-gated Overview-only link is gone. |
| BUG-53c | `src/app/api/upwork/jobs/[id]/generate/route.ts`, `tests/upwork-profile-ranking.test.ts` | The Upwork ranker scores structured skills, technologies, specialties, service capabilities, industries and proof tags — not only the headline. |
| ACCT-D5 | `src/lib/store/supabase-store.ts`, `tests/activity-lane-credit.test.ts` | `markContacted` credits the lead's own revenue identity; the fan-out over every executable lane remains only for a lead with no identity. |
| ACCT-S1 | `src/app/api/accountability/event/route.ts`, `tests/accountability-event-evidence.test.ts` | `sourceEventId` is mandatory for every activity; a replayed request can no longer self-credit. |

---

## 7. Regression tests

`tests/deploy-rollback.test.ts`, `tests/upwork-draft-idempotency.test.ts`,
`tests/lead-preview-scope.test.ts`, `tests/lead-detail-resilience.test.ts`,
`tests/bug-52-technical-prospect.test.ts`, `tests/profile-mapper-knowledge.test.ts`,
`tests/sender-comparison-readiness.test.ts`, `tests/upwork-application-counting.test.ts`,
plus updated `tests/bug-report-nov27.test.ts`.

---

## 8. Database integrity evidence

| Gate | Result |
|---|---|
| `tsc --noEmit` | clean |
| `eslint .` | **0 errors** |
| deterministic suite | **6395 passed / 0 failed** |
| live PostgreSQL/RLS suite | **207 passed / 0 failed** |
| `npm run qa:contracts` | 80 passed |
| `npm run build` | pass |
| Browser — Analyzer selected profile | **26/26** |
| Browser — Admin → Rep journey | **19/19** |
| Browser — lead navigation (BUG-49/51) | **4/4** |

`20261202150000_research_runs_id_default.sql` was applied twice on the disposable
database: idempotent, additive, no RLS change, default present afterwards.

Live AI personalization remains **BLOCKED** — every provider unavailable in this
run (`opencode/groq/longcat: missing_credentials`, `openai: 429`), so results
carry the deterministic-fallback banner.

---

## 9. Security findings

| ID | Finding | Status |
|---|---|---|
| BUG-51 | Two authorization authorities for one record (ASVS 5.0 §5) | FIXED |
| ACCT-S1 | `/api/accountability/event` accepted `sourceEventId: null` and credited unconditionally — any authenticated rep could inflate their own count | Open |
| ACCT-SEC | A manager with `MANAGE_TEAM_TARGETS` is authorized by the route but rejected by RLS on `daily_target_plans` / `daily_plan_allocations` / `profile_coverage` (policies require `is_org_admin()`) | Open |
| SEC-01 | `.github/workflows/ci.yml` has no `permissions:` block (least privilege) | Open |

---

## 10. Provider reliability findings

Live AI personalization remains **BLOCKED** (no provider credits in the last
certified run). Deterministic contract tests and provider-adapter payload tests
are kept separate from funded live-provider smoke tests; no fallback output is
labelled as provider-generated.

---

## 11. Production migration inventory

### V6.7 migrations (disposable-only; owner must approve)

| Migration | Kind | Rehearsed |
|---|---|---|
| `20261203120000_manager_target_scope.sql` | 2 `security definer` helpers + 8 replaced policies (dtp/dpa select/insert/update/delete) | applied to `relay_staging_local` + `relay_browser_qa`; idempotent (drop/create); the live adversarial test passes against it |
| `20261203123000_lead_lost_event_type.sql` | widens the `action_events_action_type_check` CHECK additively | applied; schema-parity contract green |

---

## 12. Before / after accounting reconciliation

All values are from the disposable fixtures; `personal` = the rep's explicit
allocation, or the solo lane target, or `0` on a shared lane with no allocation.

| Metric | Before | After | Why |
|---|---|---|---|
| Rep Today `Target today` (shared lane, no allocation) | 0 | 0 | unchanged |
| Rep Today `Completed today` (same) | **5** | **0** | a lane with no personal expectation no longer contributes completions |
| Rep Today `Completed today` (allocated 4, completed 5) | 5 | 5 | unchanged — a personal expectation contributes |
| Admin headline `teamCompleted` | Σ all lanes | Σ per-seat contributions | numerator and denominator now the same population |
| Admin headline vs 100% | could exceed 100% | bounded by target | shared unallocated lanes no longer inflate it |
| Rep Today on a non-working day | not credited (`not_working_day`) | unchanged | working-day policy untouched |
| Manager plan write (in-team) | **RLS reject → whole request rolled back** | **accepted** | ACCT-SEC |
| Manager plan write (out-of-team) | rejected | rejected | unchanged |
| Member plan write | rejected | rejected | unchanged |
| Cross-org plan write | rejected | rejected | unchanged |
| Heatmap `upworkApplications` | **0** | real count | ACCT-D1 |
| Team Day `actionsToday` (Upwork, email, meeting, win) | 0 | counted | ACCT-D3 |
| Admin/Manager activity feed (connections, DMs, follow-ups, emails, applications) | hidden | shown | ACCT-D4 |
| One DM with two executable lanes | **2 credits** | **1 credit** | ACCT-D5 |
| Save Draft retried | 2 events / 2 actions | 1 event | BUG-50 |
| `/api/accountability/event` replayed | increments | **400** | ACCT-S1 |
| Activity `today` for a non-UTC org | UTC day | org business day | ACCT-D8/D9 |
| Admin "applications" after archiving one | counted | excluded | ACCT-D11 |
| Team Live "replies handled" (1 inbound + 1 outbound) | **2** | **1** | ACCT-D12 |
| Activity History for a Lost lead | no event | `LEAD_LOST` | ENH-01 |

**Policy choices documented, not silently applied**

- A lane contributes to a rep's headline only with a personal expectation. This is
  the reading of "shared-lane work must not create artificial personal
  shortfalls"; the alternative (attribute the whole lane) would overstate the
  rep. Chosen: exclude.
- Working-day gating in `record_activity_event` is unchanged. Historical
  coverage on non-working days is therefore still labelled, not zeroed.
- Manager target scope is "a rep they actively manage", not organization-wide.

---

## 13. Exact PRs and SHAs

| Branch | SHA | PR | State |
|---|---|---|---|
| `fix/analyzer-selected-profile` | `1773cb44` | #87 | **MERGED** |
| `feat/relay-v65-completion-baseline` | `70e7437f` | — | pushed |

---

## 13. Remaining blockers

- **Live AI personalization is BLOCKED** — no provider credits in this run. The
  deterministic provider-adapter payload tests (`provider-payload-profile`)
  prove the grounding material changes with the selected sender; the live
  smoke test remains the one unexecuted acceptance criterion.
- **PR creation requires a collaborator**; push works. V6.7 has no separate
  focused branch — the work is on `feat/relay-v65-completion-baseline`.
- **Production migrations** `20261202150000`, `20261203120000`,
  `20261203123000` require owner approval.
- **Open:** ACCT-D10 (task completions read `task_events` in Performance and
  `assigned_tasks` in Admin, and a reopen does not supersede the event).
- Not exercised: Manager/Upwork on-behalf browser journeys (covered by the
  `manager-target-rls-live` PostgreSQL test instead).

---

## 14. Release GO / NO-GO

**NO-GO** until §13 is resolved. No contradictory totals were found after the
D6/D7 population fix, but the remaining ACCT-D10 split still makes Performance
and Admin disagree after a task reopen.

### What a real user can now do that previously failed

- A Manager can save Work Setup (was accepted by the route, rejected by RLS).
- A Lost lead persists, is attributed to its owner, is auditable, and no longer
  leaves a scheduled follow-up; an unauthorized rep can no longer set an outcome.
- Admin, Manager and Rep headline figures use one population — a shared lane no
  longer reads "12/0" or >100%.
- "Today" is the organization's business day everywhere it is labelled today.
- Applications reach the Rep heatmap; one DM credits one lane; a retried Save
  Draft credits once; a replayed manual-activity request is refused; archived
  applications and inbound replies are no longer miscounted.
- The Upwork match list equals the selectable list and scores real knowledge.
- Reopening a task no longer inflates "completed"; deleting a task no longer
  erases its history.

---

# V6.8 — final accounting, security and release packaging

## 15. Git state (verified)

| Item | Value |
|---|---|
| `origin/main` | `10801115` — **PR #88 merged** (V6.6 + V6.7 are in main) |
| V6.8 branch | `feat/relay-v68` @ `23ec6504` (3 commits, pushed) |
| Release B branch | `fix/v68-task-lifecycle` @ `233d97e2` (cherry-picked ACCT-D10, pushed) |
| Production ledger | 159 versions; pending = `20261203120000`, `20261203123000`, `20261204120000` |
| PR creation | **blocked** — `must be a collaborator (createPullRequest)`; push works |

## 16. ACCT-D10 — root cause and fix

Two truths, two sources. `task_events` is append-only history;
`assigned_tasks` is current state.

| Symptom | Cause | Fix |
|---|---|---|
| A reopened task kept inflating "completed" | Performance counted `TASK_COMPLETED` events forever | `loadTaskRows` reads `TASK_COMPLETED` + `TASK_REOPENED` per window and reports the **net**; history is never rewritten |
| A completion stayed after a reopen | — | a completion in an earlier window stays counted **there** |
| Repeated completion double-counted | every call emitted an event | a repeat completion is a no-op |
| Deleting a task erased its history | `task_events_task_id_fkey` was `ON DELETE CASCADE` | migration `20261204120000` → `ON DELETE RESTRICT` |

**Time-window semantics:** completions net of reopenings *in the same window*.
A task completed yesterday and reopened today: yesterday = 1, today = 0.

10 real-PostgreSQL regressions in `tests/task-lifecycle-accounting-live.test.ts`.

## 17. Unallocated work — three measurements

| Measurement | Shared lane, no allocation, 5 valid actions |
|---|---|
| Actual credited work (`daily_accountability`) | **5** (unchanged) |
| Progress toward a personal allocation | **0** — no target was assigned |
| Headline status | not "behind"; no artificial percentage |
| Historical activity | still contains all five actions |

`tests/accounting-population-consistency.test.ts` asserts the ledger row keeps
`completed_count = 5` while the rep headline reports `0/0`.

## 18. Security-definer audit (`20261203120000`)

Verified on the live catalog and by contract:

| Property | Result |
|---|---|
| `search_path` | pinned to `public` on both helpers |
| Owner | the migration role, **not** `authenticated` / `relay_app` |
| `SECURITY DEFINER` | yes |
| EXECUTE | `authenticated` yes, `PUBLIC` **no** |
| Dynamic SQL | none (static bodies, `$$` quoting only) |
| Tenant guard | `teams.organization_id = current_org_id()` in the membership join |
| Membership | active `MANAGER` row held by `current_rep_id()`, target an active `MEMBER` |
| Scope on reassignment | verified — removing the seat revokes the manager |
| `profile_coverage` | deliberately untouched (documented Admin/Owner) |

`tests/security-definer-contract.test.ts` + live assertions in
`tests/manager-target-rls-live.test.ts`.

## 19. Lead Lost lifecycle

| Case | Result |
|---|---|
| Active → Lost | persists; `LEAD_LOST` emitted with `lead_lost:<id>` |
| Lost → Active (won) → Lost | all three keys distinct — no suppression of a legitimate transition |
| Repeated Lost | one event (unique key) |
| Manager, authorized lead | allowed |
| Manager, out of scope | 404, nothing written |
| Cross-org | denied |
| Follow-ups | cleared when the lead is decided |
| History | never overwritten |

## 20. Manager / Upwork browser evidence (`scripts/qa/v68-manager-upwork.mjs`, 11/11)

Manager opens Team; a manager with no managed team cannot persist target
writes (1 → 1); a cross-org write does not persist (0 → 0); the **owner can
analyse with an organisation profile but the same profile is refused for a
proposal (403 "not assigned to you for Upwork")** — analysis permission does not
imply a sending seat; Save Draft succeeds for the seated rep, a repeated Save
Draft credits once (1 → 1), the draft persists a version.

**Honest gap:** `Mark as Applied` returns 500 against the disposable fixture job
(the RPC needs the full production application payload); the browser journey
asserts the separation it can prove (applying adds no second draft event) and
does **not** claim the application row. The application path is covered by
`tests/upwork-accountability.test.ts` and the RPC signature test.

## 21. Migration readiness

| Migration | Pending in prod | Rehearsed |
|---|---|---|
| `20261202150000` | no — **now applied** | idempotent |
| `20261203120000` | yes | re-run clean; helpers verified |
| `20261203123000` | yes | re-run clean; parity contract green |
| `20261204120000` | yes | re-run clean |

The historical duplicate version `20261110080000` remains handled by
`scripts/apply-migrations.mjs` (file-name matching + policy skip); it is absent
from the production ledger by design.

## 22. Packaging

| Release | Branch | SHA | Contents |
|---|---|---|---|
| **B — accounting** | `fix/v68-task-lifecycle` | `233d97e2` | ACCT-D10 production fix + migration + live test (6 files) |
| **A/C — certification** | `feat/relay-v68` | `23ec6504` | security-definer contract, manager scope audit, Lead Lost lifecycle tests, Manager/Upwork browser journey, `upwork_proposal_versions` fixture |

Release ordering: **B first** (schema + Performance), then A/C (tests and QA
evidence). Everything else in A/C is test/fixture only, so A/C does not block on
B except for the live Performance assertions.

Owner-side PR links (creation blocked by collaborator permission):

- B: `https://github.com/aneebiqbal/bpule.relay/compare/main...fix/v68-task-lifecycle`
- A/C: `https://github.com/aneebiqbal/bpule.relay/compare/main...feat/relay-v68`

## 23. Gates

`tsc` clean · ESLint **0 errors** · deterministic **6404 passed / 0 failed** ·
live PostgreSQL/RLS (see below) · contracts 80 · production build pass ·
browser: Analyzer 26/26, Admin→Rep 19/19, lead nav 4/4, Manager/Upwork 11/11.

## 24. Remaining P0/P1

- **P1:** `Mark as Applied` against the disposable fixture (see §20).
- Live AI personalization remains **BLOCKED** (no credits) — independent of these
  releases; it must not hold A/C hostage.
- Production migrations `20261203120000`, `20261203123000`, `20261204120000` need
  owner approval.

## 25. Merge / production GO

- **Release B: merge GO (owner review), production NO-GO** pending migration apply.
- **Release A/C: merge GO** — test and QA evidence only.
- **Production GO: NO-GO** — three migrations unapplied, `Mark as Applied`
  unverified in a production-shaped fixture, live AI personalization uncertified.

No merge, deploy, production migration or credential change performed.

### What a real user can now do that previously failed

- A Manager can save Work Setup (was accepted by the route, rejected by RLS).
- A Lost lead persists, is attributed to its owner, is auditable, and no longer
  leaves a scheduled follow-up; an unauthorized rep can no longer set an outcome.
- Admin, Manager and Rep headline figures use one population — a shared lane no
  longer reads "12/0" or >100%.
- "Today" is the organization's business day everywhere it is labelled today.
- Applications reach the Rep heatmap; one DM credits one lane; a retried Save
  Draft credits once; a replayed manual-activity request is refused; archived
  applications and inbound replies are no longer miscounted.
- The Upwork match list equals the selectable list and scores real knowledge.

### What a real user can now do that previously failed

- A failed production deploy puts the previous release back instead of leaving the
  broken build live.
- A rep processing a teammate's follow-ups can open the row (not just the name
  link) and return to the exact filtered list they came from.
- A technical prospect about auth/UI work is analysed instead of being rejected
  as a login screen.
- A profile's real skills, technologies, industries and proof reach scoring, the
  Upwork proposal ranker and the "profile data incomplete" check.
- A lone knowledgeable sender no longer reads as a flat 100% match.
- Applications appear on the Rep heatmap; one DM credits one lane; a retried
  Save Draft credits once; a replayed manual-activity request is refused.


---

# RELAY V6.9 — Upwork Mark-as-Applied repair and release certification

## 26. Source of truth (verified)

| Item | Value |
|---|---|
| `origin/main` | `606c8332` — PR #89 merged, so ACCT-D10 is in main |
| `feat/relay-v68` | `409be6a5` — **not merged** (5 ahead / 2 behind) |
| `fix/v68-task-lifecycle` | `233d97e2` — merged as PR #89 |
| Release branch | `fix/v69-upwork-apply` @ `6db6b5fd` (3 files vs main) |
| V6.8 certification | `feat/relay-v68` @ `409be6a5` (11 files vs main) |

## 27. Mark as Applied — root cause

**Not a fixture gap.** `submit_upwork_application` inserts
`proposal_version_id` plus the submission/lifecycle columns. The migration set
never produced them:

- `20261005000000_action_ledger_upwork.sql` created `upwork_applications` with
  the pre-V5.1 shape — `profile_id NOT NULL`, `owner_rep_id`, `cover_letter`,
  `question_answers`, and a status CHECK of `('draft','ready','submitted')`.
- Production replaced that table **externally** in the V5.1 cutover (the same
  externally-applied change that produced `upwork_proposal_versions`), so
  production works and every migrations-built database does not.

On a migrations-built database the RPC insert fails on the missing
`proposal_version_id` (and would then fail on the `NOT NULL profile_id`), so
`POST /api/upwork/jobs/[id]/apply` returned **HTTP 500**. The disposable fixture
was a symptom of exactly this drift.

**Fix:** migration `20261205120000_upwork_applications_contract.sql` — creates
`upwork_proposal_versions` (also missing from the migration set) and adds
`proposal_version_id`, `interview_at`, `won_at`, `lost_at`, `archived_at`, then
narrows `status` to production's `('submitted','archived')`. Additive and
idempotent; no row is changed and nothing is deleted.

## 28. Actual successful application (browser, real sessions, production build)

`scripts/qa/v68-manager-upwork.mjs` — **15/15**, every claim reconciled to SQL:

| Check | Result |
|---|---|
| Save Draft | 200, version persisted |
| Repeated Save Draft | credits **once** (1 → 1) |
| Mark as Applied | 200, `upwork_applications` row persisted |
| Application row | `proposal_version_id` linked, `status='submitted'`, `connects_spent=2` |
| Job status | **APPLIED** |
| Application events | exactly **1** `UPWORK_APPLICATION_SUBMITTED` |
| Duplicate Apply | still 1 row, still 1 event |
| Draft credit preserved | 1 |

Also verified: a manager with no managed team cannot persist target writes;
a cross-org write does not persist; **the owner can analyse with an organisation
profile but the same profile is refused for a proposal (403)** — analysis
permission never grants application submission rights.

## 29. Idempotency and permission boundaries

- Save Draft twice → one ledger event (content-hash key).
- Apply twice → one application row, one event (RPC pre-check + unique key).
- Failed apply → no credit: the ledger event is emitted only after the RPC
  returns, and the RPC is one transaction.
- A changed draft hashes differently and is a new version.
- Seated REP submits through an authorized identity; OWNER/ADMIN may **analyse**
  but not submit without a seat; unauthorized manager and cross-org writes do
  not persist.

## 30. Migration inventory and rehearsal

Production ledger: 159 versions. `20261202150000` is **applied**. Pending:
`20261203120000`, `20261203123000`, `20261204120000`, `20261205120000`.

**Fresh-database rehearsal:** `relay_v69_rehearsal` built end-to-end from the
migration set alone → **225 applied, 0 failed**, and `upwork_applications` ends
with exactly the production column set (24 columns) with
`upwork_proposal_versions` present. Re-running the four pending files is clean
(idempotent).

The historical duplicate version `20261110080000` remains handled by
`scripts/apply-migrations.mjs` (file-name matching + policy skip); it is absent
from the production ledger by design.

## 31. Security-definer re-review

The previous audit is unchanged and still holds: `search_path = public` on both
helpers, owner is the migration role, EXECUTE granted to `authenticated` and
revoked from PUBLIC, no dynamic SQL, tenant guard `teams.organization_id =
current_org_id()`, active MANAGER membership, stale-seat revocation verified.
`search_path = public` is not taken on trust: the schemas the helpers touch
(`team_memberships`, `teams`, `revenue_identities`, `profile_coverage`) are
owner-created public tables with no CREATE privilege for `authenticated`, and
`PUBLIC` holds no EXECUTE.

## 32. Task-accounting certification across surfaces

- **Currently completed** = `assigned_tasks.status = 'DONE'` (Admin, Team,
  Dashboard, trend).
- **Completion transitions in a period** = Performance, net of reopenings **in
  the same window**; `task_events` stays append-only.
- A completion yesterday and a reopen today: yesterday = 1, today = 0; the daily
  chart is labelled as net movement, not total productivity.
- Repeated completion is a no-op; a task with immutable history cannot be deleted
  (`ON DELETE RESTRICT`); archive, do not delete.
- `tests/task-lifecycle-accounting-live.test.ts` — 10/10 real-PostgreSQL cases.

## 33. Release packaging (isolated)

| Release | Branch | SHA | Files vs main |
|---|---|---|---|
| **Upwork repair** | `fix/v69-upwork-apply` | `6db6b5fd` | 3 — migration, bootstrap fixture, browser journey |
| V6.8 certification | `feat/relay-v68` | `409be6a5` | 11 — tests, fixtures, QA scripts (no production code beyond ACCT-D10, which is now in main) |

`feat/relay-v69` was reset onto main and equals `fix/v69-upwork-apply`; the
V6.8 work stays on its own branch. Nothing obsolete was carried forward — the
merge had silently dropped `scripts/qa/staging-bootstrap.mjs`'s
`upwork_proposal_versions` fixture, which is restored and now also covered by
the migration.

## 34. Gates

`tsc` clean · ESLint **0 errors** · deterministic **6404 passed / 0 failed** ·
live PostgreSQL/RLS **219 passed / 0 failed** · contracts 80 · production build
pass · browser: Upwork/Manager **15/15**, Analyzer **26/26**, Admin→Rep **19/19**,
lead navigation **4/4**.

## 35. Remaining issues

| Sev | Issue | Blocker |
|---|---|---|
| P1 | Live AI personalization | no provider credits — independent of these releases |
| P2 | `upwork_proposal_versions` has no production migration | production already has the table; only migrations-built databases needed it, now fixed |

## 36. GO / NO-GO

- **Upwork repair (`fix/v69-upwork-apply`): merge GO**, production NO-GO pending
  migration apply.
- **V6.8 certification (`feat/relay-v68`): merge GO** — tests and QA evidence.
- **Production GO: NO-GO** — four migrations unapplied; live AI personalization
  still BLOCKED.

No merge, deploy, production migration or credential change performed.
