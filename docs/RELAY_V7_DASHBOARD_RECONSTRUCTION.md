# Relay V7 — Dashboard Reconstruction

**Branch:** `feat/relay-v7-dashboard-reconstruction`  
**Status:** V7.1 certification complete on local disposable Postgres (auth journeys green, SQL reconciled, populated after screenshots reviewed). Base commit `732fa58b` + uncommitted V7.1 polish/seed/e2e fixes in working tree — do not push/PR without owner approval.  
**Authority preserved:** [`RELAY_ACCOUNTING_CONTRACT.md`](./RELAY_ACCOUNTING_CONTRACT.md) — every target/completion headline continues to derive from `getOrganizationDailySummary` / `lanePersonalTarget`; V6.8 ACCT-D10 net task completions; V6.9 Upwork apply idempotency; org business date via org-clock.

---

## 0. Current surface map (researched)

| Route | Surface today | Role |
|---|---|---|
| `/dashboard` | Role branch: `AdminDashboard` \| `V4ManagerHome` \| `V4RepHome` | All authenticated |
| `/team` | `TeamCommandCenter` | Manager+ |
| `/team/[repId]` | Rep 360 — 6 tabs (overview / profiles / work / leads / activity / performance) | Manager+ |
| `/admin/command-center` | `AdminTeamCommand` | Admin/owner |
| `/admin/activity` | Heatmap | Admin/owner |
| `/admin/targets` | WorkSetup | Admin/owner |

**Nav:** Team domain for manager+; Admin domain for admin/owner.

**Admin dashboard today** (`admin-dashboard.tsx` + `load-admin-dashboard.ts`): 8 snapshot tiles, localStorage section order, interventions, team table (progress / replies / followups / status), 14-day trend, 8 outcome tiles, compact heatmap, recent activity. No period navigation (always “today”). Heatmap cells are not drillable. Trend charts raw `daily_accountability` target/completed (non-canonical allocation risk). Customize layout is low-value chrome.

**Rep home today** (`v4-rep-home.tsx`): day control, profiles today, next actions, tasks, trend — present but owner-rated ~2–3/10 overall.

**Rep 360 today:** six nested tabs — heavy and fragmented.

---

## 1. Honest current-state critique (14 dimensions)

Scores are relative to an ops command center that should answer “what’s on fire, who’s behind, what do I do next?” in under 10 seconds.

| # | Dimension | Score | Critique |
|---|---|---|---|
| 1 | **IA** | 3/10 | Three overlapping “team truth” homes (`/dashboard` admin, `/team`, `/admin/command-center`) plus a sixth nested Rep 360. Operators cannot tell which is canonical. Period is missing, so history lives elsewhere (`/admin/activity`) instead of on the primary surface. |
| 2 | **Layout** | 4/10 | Admin page is a vertical stack of equal-weight panels. Snapshot → interventions → table → trend → outcomes → heatmap → activity reads as inventory, not a decision path. Customize-order chrome suggests the product is unsure of hierarchy. |
| 3 | **Typography** | 5/10 | `DashHeader` / `Panel` from `dashboard/kit` are sound (display title, mono eyebrow). Body surfaces still mix tile counts, table density, and chart labels without a clear primary/secondary metric voice. Outcome tiles compete with snapshot tiles. |
| 4 | **Color** | 5/10 | Bone/ink/line + status tones exist and are AA-aware in kit. Overuse of equal “stat tile” chips flattens urgency — danger/warning do not own a dedicated intervention band. Heatmap intensity is decorative without interaction affordance. |
| 5 | **Spacing** | 4/10 | Panels are consistently padded, but eight + eight tiles create noise. Section gaps do not encode priority; everything is ~equal air. |
| 6 | **Hierarchy** | 3/10 | No single “org day truth” band that leads. Completions vs requirement vs unallocated are buried among vanity/outcome tiles. Trend and heatmap both narrate “last N days” without a parent period control. |
| 7 | **Nav** | 4/10 | Role domains are correct in spirit (Team vs Admin), but command-center duplication and Rep 360 depth fight the dashboard. Managers bounce Team ↔ Dashboard ↔ Rep tabs. |
| 8 | **Viz** | 3/10 | Recharts trend is useful but feeds non-canonical raw counts. Heatmap is glanceable yet dead (no cell click). Two time visuals + no period selector = false precision. |
| 9 | **Interaction** | 3/10 | Customize layout, non-clickable heatmap, limited row → Rep workspace depth. Interventions exist but are not the page’s primary action loop. Period / compare / drill are absent. |
| 10 | **A11y** | 5/10 | Kit panels carry `aria-label`; tables/rows are partially keyboardable via UI system. Color-only heatmap intensity and tile walls fail non-visual users. Period controls (future) must be labeled and URL-shareable. |
| 11 | **Mobile** | 3/10 | Tile grids and dual time charts collapse poorly. Rep home is closer to usable; admin command density is desktop-first without a mobile “what’s urgent” strip. |
| 12 | **Functional completeness** | 5/10 | Pieces exist (interventions, team table, day control, Rep 360 data) but not as one workflow. Missing: reporting period, drillable matrix, unified reps management, canonical trend. |
| 13 | **Data credibility** | 4/10 | Contract module is strong; dashboard trend/tiles risk bypassing it. Owner distrust (2–3/10) tracks non-canonical numbers and duplicate homes more than missing widgets. |
| 14 | **Workflow efficiency** | 3/10 | Admin cannot scan → intervene → open rep day without route hops. Rep cannot trust “my day” vs org expectation. Manager sits between thin `V4ManagerHome` and heavy Team CC / Rep 360. |

**Bottom line:** The accounting brain is ahead of the dashboard face. V7 reconstructs face and IA without rewriting the brain.

---

## 2. Component audit

Disposition: **KEEP** (ship as-is or light polish) · **IMPROVE** (same component, better contract/UX) · **MERGE** (fold into another) · **REPLACE** (new component, retire old) · **REMOVE**.

| Component / surface | Path (approx.) | Disposition | Rationale |
|---|---|---|---|
| `dashboard/kit` (`DashHeader`, `Panel`, `StatTile`, tones) | `src/components/dashboard/kit.tsx` | **KEEP** | Canonical dashboard primitives; bone/ink alignment. |
| UI system v2 (`PageHeader`, `DataTable`, `FilterBar`, badges) | `src/components/ui/*` | **KEEP** | Use for reps table / filters; no new DS. |
| `AdminDashboard` shell | `admin-dashboard.tsx` | **REPLACE** | Rebuild section hierarchy; keep loader seams where canonical. |
| `load-admin-dashboard` | `load-admin-dashboard.ts` | **IMPROVE** | Period params; force summary via `getOrganizationDailySummary`; drop raw trend semantics. |
| Snapshot tiles (8) | admin dashboard | **MERGE** → Exec summary | Collapse into 4–5 contract metrics + remaining/status. |
| Outcome tiles (8) | admin dashboard | **MERGE** / **REMOVE** majority | Keep only outcomes that drive intervention; rest to Insights/reports. |
| Customize layout (localStorage order) | admin dashboard | **REMOVE** | Fixed product hierarchy beats per-user chrome. |
| Interventions block | admin + `intervention-menu` | **IMPROVE** | Promote to Intervention Center; clearer severity + one-click actions. |
| Team table (progress/replies/followups/status) | admin dashboard | **IMPROVE** → Team execution | Same idea; columns tied to personal targets + status; row opens rep workspace. |
| 14-day trend chart (Recharts) | admin dashboard | **IMPROVE** | Keep Recharts; feed canonical period series; share period control with matrix. |
| Compact heatmap | admin dashboard / admin activity | **MERGE** | One Daily Matrix (heatmap + drill). Retire decorative duplicate. |
| Recent activity feed | admin dashboard | **IMPROVE** | Keep as trailing section; filter by period; link to ledger/event. |
| `/admin/command-center` (`AdminTeamCommand`) | admin | **MERGE** → Admin Dashboard | Duplicate org truth home. Redirect or thin alias. |
| `/admin/activity` standalone heatmap | admin | **MERGE** → Daily Matrix on dashboard | Deep link `?period=` / matrix focus; keep route as redirect if needed. |
| `/admin/targets` WorkSetup | admin | **KEEP** | Setup stays out of daily ops dashboard. |
| `TeamCommandCenter` (`/team`) | team | **IMPROVE** / **MERGE** with manager view | Manager’s primary team surface; align metrics with admin exec summary subset. |
| `V4ManagerHome` | `/dashboard` manager branch | **MERGE** → Manager dashboard = team-focused home | Avoid third thin home. |
| `V4RepHome` | `/dashboard` rep branch | **REPLACE** structure | Keep day control + useful blocks; rebuild My Day hierarchy. |
| Rep day control | coverage / rep home | **KEEP** / **IMPROVE** | Org-clock aligned; wire to period when viewing history. |
| Profiles today / next actions / tasks (rep) | v4-rep-home | **IMPROVE** | Reorder under My Day; cut trend noise for reps. |
| Rep 360 (6 tabs) | `/team/[repId]` | **REPLACE** IA | Four sections (not six nested tabs): Overview, Work, Profiles/Leads, Activity. |
| Team heatmap / contribution heatmaps | team / performance | **MERGE** patterns | Shared matrix primitive; one interaction model. |
| Recharts dependency | `package.json` | **KEEP** | No chart library swap. |
| `@tanstack/react-table` | not required | **SKIP** (recommend against) | Existing `DataTable` + URL sort covers ops tables unless virtualization/column pinning becomes a hard requirement. |
| Bone / ink / line / status tokens | global CSS | **KEEP** | No new palette or DS. |

---

## 3. Proposed information architecture

### 3.1 Admin Dashboard (`/dashboard` for admin/owner) — canonical org day

**Purpose:** Org execution command center for the selected reporting period (default: today / org business date).

**Owns:** Exec summary, team execution, daily matrix, intervention center, period control.  
**Does not own:** Target setup (`/admin/targets`), deep analytics reports, AI usage, etc.

**Route fate:** `/admin/command-center` → redirect to `/dashboard` (or `/dashboard?view=exec`). `/admin/activity` → `/dashboard?focus=matrix` (or equivalent).

### 3.2 Rep Dashboard (`/dashboard` for rep)

**Purpose:** “What is my day / what do I do next?” under personal targets (`lanePersonalTarget` / `getRepDailySummary`).

**Owns:** My Day header, next actions, profiles on me, tasks, commitments, recent work.  
**Does not own:** Org-wide matrix or other reps’ performance.

### 3.3 Admin Reps Management

**Purpose:** Roster + individual workspace — manage people, not duplicate the org scoreboard.

| Layer | Route | Content |
|---|---|---|
| Roster | `/team` (admin/manager) or `/admin/people` entry that lands on same table pattern | Filterable reps table: status, assigned/completed/remaining, attendance, open interventions |
| Individual | `/team/[repId]` | Four-section workspace (see §4.3), period-aware |

### 3.4 Manager view

**Purpose:** Team slice of admin truth — same metric contracts, scoped to managed reps.

- `/dashboard` (manager) = team exec summary + interventions for reports + link into roster.  
- `/team` = full team execution table + matrix for the team.  
- No separate “manager-only” metric definitions.

```
Admin/Owner          Manager                 Rep
─────────────        ───────────             ─────────
/dashboard  ──org──► /dashboard ──team──►    /dashboard ──me──►
/team roster         /team roster            (no roster)
/team/[repId]        /team/[repId]           (self via My Day + deep links)
/admin/targets       (read/limited)          —
```

---

## 4. Section hierarchy (concrete)

### 4.1 Admin Dashboard

1. **Overview header** — org name/context, business date + **period control**, primary CTA (e.g. open interventions count), link to targets setup.
2. **Exec summary** — contract metrics only: `requirement`, `assigned`, `unallocated`, `completed`, `remaining` (+ attendance rollup if cheap). No vanity eight-tile wall.
3. **Team execution** — per-rep table: personal assigned / completed / remaining, status, replies/followups only if operationally actionable; row → `/team/[repId]`.
4. **Daily matrix** — period heatmap/grid; **cells clickable** → rep × day drill (rep workspace or filtered ledger).
5. **Intervention center** — ranked blockers (unallocated requirement, behind reps, overdue followups, attendance gaps); actions inline.
6. **Recent work** (secondary) — period-scoped activity strip; not competing with exec summary.

Trend chart lives as a companion to Daily matrix (same period), not a third disconnected narrative.

### 4.2 Rep Dashboard

1. **My Day** — personal assigned / completed / remaining for selected day; check-in/close via day control.
2. **Next actions** — ordered queue (what to do now).
3. **Profiles** — seats/channels on me today.
4. **Tasks** — assigned tasks with **ACCT-D10 net** completion truth.
5. **Commitments** — promises/followups due in period.
6. **Recent work** — my credited activity (idempotent Upwork apply / ledger-safe).

### 4.3 Admin / Manager — Reps management + individual workspace

**Roster:** one reps table (search, status, progress, interventions).  

**Individual workspace** — replace 6 tabs with **4 sections** (in-page sections or shallow tabs, not nested labyrinth):

| Section | Absorbs today’s tabs |
|---|---|
| Overview | overview + performance headlines |
| Work | work + tasks/commitments |
| Profiles & leads | profiles + leads |
| Activity | activity (+ period) |

---

## 5. Design system decisions

| Decision | Choice |
|---|---|
| Design system | **No new DS.** Reuse `src/components/dashboard/kit.tsx` + UI system v2. |
| Tokens | **bone / ink / line / stone / graphite** + existing status / orange / cobalt tones. |
| Charts | **Recharts stays.** Period-aware series from canonical loaders. |
| Tables | Prefer existing `DataTable`. **Do not add `@tanstack/react-table`** unless a concrete need appears (virtualization, column pin/resize at scale). Recommendation: **against** for V7. |
| Icons / motion | Existing patterns only; no decorative motion competing with interventions. |
| Customize layout | **Removed** — hierarchy is product-owned. |
| Density | Ops-dense (UI system defaults); mobile gets urgency-first single column. |

---

## 6. Metric contract stubs

All org headlines: `getOrganizationDailySummary`. All rep headlines: `getRepDailySummary` / `lanePersonalTarget`. Business date: org-clock (`orgDate` / `businessDateRange`), never browser TZ alone.

| Name | Meaning | Source | Denominator | Drill-down |
|---|---|---|---|---|
| **Tracked** | Sum of unique active lane targets | `summary.tracked` | — (population size) | Ledger / lanes |
| **Requirement** | Targetable lanes only | `summary.requirement` | — | Unallocated + assigned split |
| **Assigned** | Solo full target or Σ allocations | `summary.assigned` | Tracked (invariant: assigned + unallocated = tracked) | Rep rows / allocations |
| **Personal** (rep) | That rep’s `lanePersonalTarget` sum | `getRepDailySummary.assigned` / personal | Rep’s assigned | Rep lanes |
| **Unallocated** | `tracked - assigned` | `summary.unallocated` | Tracked | Lanes with no allocation |
| **Completed** | Σ lane `completed_count` once each | `summary.completed` | Requirement (headline %) or Assigned (execution %) — **label which** | Matrix cell → contributions |
| **Remaining** | Expectation − completed (surface-defined: requirement vs personal) | summary / rep summary | Same as headline expectation | Behind reps |
| **Requirement assigned / unallocated** | Targetable split | summary fields | Requirement | WorkSetup / allocations |
| **Task completions (net)** | Completions minus reopenings in window | V6.8 ACCT-D10 (`task_events` net) | Tasks in window | Task workspace |
| **Upwork applied** | Idempotent apply credit | V6.9 apply path + ledger | Applies attempted | Job / event |
| **Attendance** | Check-in / close | `getAttendanceSummary` / `rep_day` | Active reps in period | Rep day |

**Explicit non-contract:** raw `daily_accountability.target_count` charted as org truth — **forbidden** on V7 dashboards.

---

## 7. Reporting period presets

Default: **today** = org business date.

| Preset | `?period=` | Resolved range |
|---|---|---|
| Today | `today` | `[bizToday, bizToday]` |
| Yesterday | `yesterday` | day − 1 |
| 2 days ago | `2d_ago` | day − 2 |
| Last 3 days | `last_3` | inclusive window ending bizToday |
| Last 7 days | `last_7` | … |
| Last 14 days | `last_14` | … |
| Last 30 days | `last_30` | … |
| Custom | `custom` | requires `?from=YYYY-MM-DD&to=YYYY-MM-DD` (org calendar) |

**URL state rules:**

- Single day presets may omit `from`/`to`; loaders resolve via org-clock.
- Custom **requires** both `from` and `to`; invalid → fall back to `today` + warning.
- `period` is shareable and back-button safe (FilterBar philosophy).
- Multi-day views: exec summary uses **window aggregates** with labeled semantics; matrix shows per-day cells; personal “My Day” defaults to single day even if admin is on a range (rep can opt into range later).

---

## 8. What to remove / merge

| Item | Action |
|---|---|
| Duplicate Admin Command Center vs Admin Dashboard | **Merge** into `/dashboard`; redirect `/admin/command-center`. |
| Customize layout chrome | **Remove**. |
| Overlapping heatmap + orphan trend narratives | **Merge** into Daily Matrix + one period-bound trend. |
| Standalone `/admin/activity` as second home | **Merge** into matrix focus on dashboard. |
| Eight snapshot + eight outcome tile walls | **Collapse** to exec summary + selective outcomes. |
| Rep 360 six nested tabs | **Replace** with four sections. |
| `V4ManagerHome` as third thin home | **Merge** into manager dashboard / team alignment. |
| Non-canonical raw accountability trend | **Remove** semantics; replace with contract series. |

---

## 9. Implementation workstream ownership

| Workstream | Owns | Depends on |
|---|---|---|
| **A — Product UX / IA** (this doc) | Critique, IA, section hierarchy, DS decisions, metric stubs, period model, remove/merge list | Accounting contract (read-only) |
| **B — Data / loaders** | Period-aware loaders; canonical summary wiring; matrix cell payloads; ACCT-D10 / Upwork-safe series | A contracts; `accountability.ts` |
| **C — Admin Dashboard UI** | Overview → exec → team → matrix → interventions | A hierarchy; B loaders; kit |
| **D — Rep Dashboard UI** | My Day hierarchy rebuild | A; B rep summaries; day control |
| **E — Reps management / Rep workspace** | Roster table; 6→4 section Rep workspace | A IA; C/D patterns |
| **F — Nav & redirects** | Command-center / activity redirects; role home branching cleanup | A route fate |
| **G — QA / credibility** | Invariant tests on dashboard numbers; period URL tests; screenshot before/after | B–F |
| **H — Artifacts** | `artifacts/v7-before/` and `artifacts/v7-after/` captures | Stages 1–2 then post-UI |

**Sequencing:** A (done as Stage 1–2 doc) → B period + canonical metrics → C/D in parallel → E → F redirects last (avoid dead links) → G continuous.

---

## 10. Status & artifacts

| Stage | Scope | Status |
|---|---|---|
| 1 | Current-state audit (14 dimensions) | **Done** |
| 2 | IA + component dispositions + metric/period contracts | **Done** |
| 3 | Loader + period implementation | **Done** — `src/lib/reporting/{period,day-matrix,load-execution-matrix}.ts` |
| 4 | Admin Dashboard reconstruction | **Done** — period nav, exec summary, matrix, interventions |
| 5 | Rep Dashboard reconstruction | **Done** — My Day → next actions → profiles → tasks → commitments → history |
| 6 | Reps management + Rep 360 | **Done** — `/team` roster-first; 6 tabs → 4 sections |
| 7 | Visual refinement | **In progress** — before shots captured; after shots blocked by auth rate-limit |
| 8 | Certification | **Partial** — typecheck clean; 82+ related unit tests green; Playwright journey file added; live auth rate-limited |

### Before screenshots (`artifacts/v7-before/`)

Captured 2026-12-03 against Scout on **http://localhost:3001** (port 3000 was Nomadic Care). Org: bpulse · Asia/Karachi · 6 people · zero-data / no sending profiles. See `artifacts/v7-before/NOTES.md`.

- `admin-dashboard-desktop.png` / `admin-dashboard-mobile.png`
- `admin-team-desktop.png` / `admin-team-rep-desktop.png` (Ahmad)
- `admin-command-center-desktop.png` / `admin-activity-desktop.png` / `admin-targets-desktop.png`
- `rep-dashboard-desktop.png` / `rep-dashboard-mobile.png` / `rep-tasks-desktop.png`

Observed BEFORE issues to watch in V7: dense empty admin pages; uniform “No sending profile assigned”; **rep mobile bottom-nav overlapping mid-scroll content**.

### After screenshots (`artifacts/v7-after/`)

Captured 2026-12-03 against `http://127.0.0.1:3002` with storageState auth + disposable seed. See `artifacts/v7-after/NOTES.md`.

**Visual review (14 dimensions, populated data):** hierarchy/period control 8; typography 7; color/status cells 7; spacing 7; layout 8; density 7; tables 8; charts 7; nav 7; interaction (matrix/period) 8; mobile (Chromium) 6 (WebKit outstanding); a11y 6; operational clarity 8; craft 7. Weak spots fixed in-loop: period strip overflow scroll, missing-day grammar, mobile main bottom padding, seed targeting app DB so screenshots are not empty-login shells.

---

## 11. Implementation changes (shipped on branch)

| Area | Change |
|---|---|
| Reporting period | URL `?period=` / `?from=` / `?to=` presets including today, yesterday, two_days_ago, last_3/7/14/30, custom |
| Period totals | `aggregatePeriodDays` — multi-day headlines sum daily populations (not final-day-only) |
| Execution matrix | Personal assigned vs credited per rep × day via `lanePersonalTarget`; clickable cells → `/team/[repId]?tab=activity&from=&to=` |
| Admin dashboard | Removed customize chrome + 8+8 tile wall; 5 exec metrics; intervention center; team table; matrix + trend |
| Admin redirects | `/admin/command-center` → `/dashboard`; `/admin/activity` → `/dashboard?focus=matrix` |
| Nav | Team “Reps”; Admin Team Command → `/dashboard`; Activity History → period matrix deep link |
| Rep home | My Day hierarchy; next actions first; commitments day-off safe |
| Manager home | Team exceptions first, then personal next actions |
| Rep 360 | overview / work / activity / management (+ legacy tab remap) |
| QA seed | `scripts/qa/v7-dashboard-seed.mjs` provisions profiles/seats/plans/allocations/accountability/tasks |
| SQL reconcile | `scripts/qa/v7-sql-reconcile.mjs` vs `artifacts/v7-seed/truth.json` |
| Tests | `tests/v7-period-aggregation.test.ts`, reporting/matrix unit tests, `playwright.v7.config.ts` + storageState journeys |

### Removed / replaced

- Customize layout localStorage chrome
- Duplicate Admin Command Center / Activity History as separate homes (redirected)
- Raw `daily_accountability.target_count` trend semantics (replaced by personal-assigned series)
- Eight outcome tiles on the admin home
- Six nested Rep 360 tabs
- Per-test password logins in V7 Playwright (replaced by role `storageState`)

---

## 12. Functional matrix (browser certification)

| Surface | Principal actions | Unit / contract | Browser-tested |
|---|---|---|---|
| **Admin Dashboard** | Period switch (today → yesterday → last_3 → last_7); exec metrics; interventions; team table; matrix; redirects | Yes | **Pass** (5/5 Playwright projects, Chromium) |
| **Rep Dashboard** | My Day; next actions; profiles; commitments visible under seeded assignment | Yes | **Pass** (rep-desktop storageState) |
| **Manager Dashboard** | Team exceptions → `/team`; personal next actions | Yes | Partial (no dedicated manager storageState in this run) |
| **Admin Reps Management** | Roster; open UUID rep; Overview/Work/Activity/Management | Yes | **Pass** (admin-desktop) |

### Auth strategy (fixed)

Root cause of earlier failures: repeated password logins against Better Auth / app rate limiting, plus seed writing to `.env.test` DB (`relay_staging_local`) while `next dev` read `.env.local` (`relay_local_mac`). Fix: one login per role → `e2e/.auth/{admin,rep}.json`; `SKIP_V7_GLOBAL_SETUP=1` for reruns; seed loads `.env.local` with `override: true` and creates full plan/seat infra so matrix totals surface.

### SQL reconciliation evidence

```
today.completed 23 = truth
last_3.completed 56 = truth
last_7.completed 102 = truth
window_30.completed 383 = truth
plan.target 20 · effective_from 2026-11-04 · seats 5
```

UI Last 7 days: Credited work **102** of **140** assigned (matches truth). UI Today: **23** of **20**.

### Remaining issues

1. Safari/WebKit mobile certification outstanding (browser not installed here).
2. Manager mutation denial journey not automated in this Playwright project.
3. Live mutation asserts (reassign task → DB row) still thin — seed creates overdue tasks; persistence path exists but full admin reassign e2e not expanded.
4. Admin Recent activity feed may stay empty depending on live feed source vs `action_events`.
5. Working tree not pushed; no PR until owner approval.

---

## 13. Release notes (draft)

**Relay V7 — Dashboard reconstruction** rebuilds Admin Home, Rep Home, and Reps management into one operational system: period-aware reporting, a clickable daily execution matrix, fewer duplicate admin homes, and a four-section rep workspace. Metrics continue to derive from the V6.8/V6.9 accounting contract (`lanePersonalTarget`, net task completions, Upwork apply idempotency, org business date).

---

## Appendix — accounting invariants (do not regress)

```
assigned + unallocated = tracked
requirementAssigned + requirementUnallocated = requirement
personal = assigned - unseatedAllocationUnits
requirement ≤ tracked
lane.completed = Σ lane.contributions
```

Org business date via org-clock; V6.8 net task completions; V6.9 Upwork apply idempotency. Dashboard reconstruction changes presentation and routing — not these definitions.
