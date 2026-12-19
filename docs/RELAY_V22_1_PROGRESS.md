# RELAY V22.1 — Admin operating experience: delivery record

**Date:** 2026-12-19
**Baseline production:** `3ebbb15f` (`relay.bpulse.dev/api/version.sha`)
**Checkpoint before this batch:** `bce74e7c`

## 1. Delivered and verified in this batch

### Sidebar / information architecture
- The global sidebar no longer lists individual professional profiles. It carries
  exactly nine destinations: Today, Team, Sales, Projects, Studio, Profiles,
  Reports, Integrations, Settings (Admin/Growth remain role-gated utilities).
- Sales owns channel-level navigation: Overview, LinkedIn, Upwork, Email,
  Direct Apply, Optimization, plus additional authorized channels derived from
  the caller's identities. Each channel renders **once**, however many profiles
  use it; accounts are selected inside `/sales` behind a searchable profile
  selector. Deep links `/workspace/[id]` still resolve with their own auth,
  URL and history.
- `/sales` is a real route (also added to the proxy protected prefixes) and
  scopes by role: admins see authorized organization workspaces, reps see
  assigned workspaces.
- 100+ profiles cannot expand the sidebar: there are no per-profile rows at all
  (browser-asserted zero `/workspace/` anchors in the rail).

### Today (mandatory redesign)
- Replaced the executive composition with four signals: **Working team,
  Completed work, Client replies, Needs decision**.
- Main content is now: compact live team list (employee, profile, channel,
  operational state, presence, last operation), an actionable attention queue,
  and date-scoped recent activity.
- Commercial analytics, hourly distribution and historical follow-up statistics
  were removed from Today (Reports keeps the report family). Redundant counters
  and the duplicate activity projections are gone from this surface.
- Attention rows carry a concrete action and deep link: task → exact task,
  commitment → exact lead, coverage gap → responsibility directory. Stale
  commitments are separated under "Historical backlog · not same-day work".
- Non-working days show an explicit banner and never imply attendance.

### Historical dates
- One snapshot-date authority (`resolveOwnerTodaySnapshotDate`) drives the
  selector; the range bug from V22.1 batch 1 stays fixed (browser-verified).
- Activity drill-down and Recent activity are scoped to the selected business
  date; a historical date cannot present today's operations as its own.

### Tasks
- Preserved: Edit action, manager completion permission, stale-state/history
  refresh, relation-preserving duplicate, channel/job visibility.
- Added safe **Delete**: only open tasks with no logged progress; the row and
  its event history are retained in a terminal cancelled state.

### Employee 360
- Four primary views (Overview, Work, Profiles, Performance). Messages, Quality
  & feedback, Schedule & access remain reachable as contextual secondary views
  and keep their deep links.

### Profile updates
- "Update intelligence" is now reachable from the profile directory rows and from
  each Sales account (`/team/profiles/<id>?intelligence=1` opens the extraction
  pipeline immediately). PDF/DOCX/paste support, approval preview and revision
  preservation were already present and are reused — no new ingestion database.

## 2. Evidence

- `tsc --noEmit` clean; ESLint 0 errors (only pre-existing hook warnings).
- Unit suite: **8,360 passed / 0 failed** (638 files; 89 skipped).
- Contract coverage: 80 passed. Live PostgreSQL suite: **260 passed / 0 failed**.
- Production build: clean (`next build`).
- Browser acceptance (`scripts/qa/v221b-verify.mjs`, real build + fixture DB):
  four signals, zero profile rows in the rail, Yesterday resolves the prior
  business date with no stale parameter, Sales renders each channel once with a
  working profile search, Employee 360 shows four tabs + contextual views.
- Mobile (390×844): 0px horizontal overflow on `/dashboard`, `/sales`, `/team`.
- Screenshots: `qa-artifacts/v221/10…14` and `mobile-*.png`.
- `scripts/qa/postgres-txn-integration.mjs` fails identically on the baseline
  commit `bce74e7c` with a pre-existing `saveWorkSetup` environment failure
  (unrelated code paths untouched); reproduced in a clean worktree of the
  baseline, so it is not a regression from this batch.

## 3. Genuine remaining blockers (not claimed as accepted)

1. **Historical scope is incomplete.** Inbox counts, commitments, commercial
   window, unassigned-task counts and the assigned-task list still read current
   state on a historical date. Attention and activity are date-scoped; those
   payloads are not yet.
2. **Attention exactness is partial.** Task/commitment/coverage rows open exact
   records; client-reply rows still open the filtered inbox for that rep, not
   the individual conversation.
3. **Employee 360 secondary views are links, not embedded summaries.** They are
   reachable contextually but not folded into the four panels.
4. **Individual performance drill-downs** still lack per-identity/channel
   record links in the personal `/performance` surface.
5. **Extraction completeness** (employers, titles, dates, responsibilities,
   education, projects, services) was not re-audited against source evidence;
   the existing pipeline is reused unchanged.
6. **Task end-to-end browser proof** covers drawer Edit/Delete presence and the
   API contract; a full create→start→blocked→reschedule→reassign→duplicate→
   cancel→delete journey was not executed against the fixture.

## 4. Release status

**Owner approved production release.** Pushed to `main`; CI green; the
authorized Deploy Relay workflow released the exact certified SHA.

- Release tip: **`2adffc708753c9e2929ed13010e9629d3f2164fa`** (includes code
  `f27557a7`, delivery record `68640a96`).
- CI run: success for `2adffc7` (push event).
- Deploy run: **success**, `actions/runs/50507426924` (release gate required
  lint-typecheck-build, test, release-gate).
- Production verified: `https://relay.bpulse.dev/api/version.sha` returns
  `2adffc708753c9e2929ed13010e9629d3f2164fa`; `/api/version` reports
  `env=production`.
