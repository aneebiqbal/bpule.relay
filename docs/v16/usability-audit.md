# V16 `/team` usability audit (Agent 3, read-only)

Date: 2026-12-12 · Auditor: Agent 3 (read-only + QA harness owner)
Harness: `scripts/qa/v16-usability.mjs` · App under audit: `feat/relay-v15` @ `1094e59c`
(production `f8360b1`; the only diff is `docs/RELAY_V15_BACKLOG.md`).

## 0. Execution status — read this first

**The harness could not be run against the current build.** The harness defaults to
`BASE_URL=http://127.0.0.1:3200`; nothing listens on 3200. Two Next servers are up:

| Port | Build | Dir | DB | Verdict |
|---|---|---|---|---|
| 3201 | `next-server v16.3.4`, buildTime 2026-12-11T19:26Z | `/private/tmp/v16/bugs` @ `475fde39` (base `ce17df79` = V15) | `relay_local_mac` | stale V15-based bugs worktree |
| 3202 | buildTime 2026-12-11T20:47Z | same | same | stale fallback instance |

Neither matches the current `/team` source, and neither points at the harness's
`relay_v15_design` staging DB. Running the harness against them would produce
invalid measurements, so **no live timings are reported below**. The table in §2 is
a source-derived click inventory (the exact counts the harness records), and §3
lists the persistence signal each workflow waits for. The orchestrator must serve
the current build on 3200 (or set `BASE_URL`) before a real run.

Production inspection was read-only and succeeded (§4).

> Snapshot note: during the audit the shared checkout was clean at `1094e59c`;
> by the time this report was written other agents had left in-flight edits in
> unrelated files (`/admin/targets` routes, scheduler, org-clock, etc.). None of
> the files cited below were modified (`git status` for every cited path is
> empty), but line numbers are a snapshot of `1094e59c`.

## 1. Method and counting convention

Counts are the harness's own convention (`Workflow` in `scripts/qa/v16-usability.mjs`):

- pointer click on a button/link/checkbox = 1 click;
- native select open + choose = 1 click **and** 1 select (a user must open the
  control, then pick);
- typed input = 1 click + 1 fill; an automatic blur-save is not counted again;
- login, fixture seeding, `goTeam()` and screenshots are setup and never counted;
- `timeMs` = first in-`/team` action → completion signal. **That is an automation
  timing, not human usability.** Every completion signal below is a network OK /
  dialog detach, i.e. sub-second. Human cost is the click/select/fill count and
  the "extra clicks" flags in §5.

## 2. Eleven management actions — source-derived inventory

"Route" is the client-visible transition. "Persistence signal" is what the harness
waits on (the earliest point the write is confirmed).

| # | Action | Clicks | Selects | Fills | Route transition | Required fields | Write / persistence signal |
|---|---|---|---|---|---|---|---|
| 1 | Add rep | 4 | 0 | 2 | none (drawer) | name, email (role defaults MEMBER) | `POST /api/team/people` OK; drawer detaches |
| 2 | Create profile | 4 | 0 | 1 | none (inline panel) | name | `POST /api/team/profile-onboarding` OK; name input detaches |
| 3 | Assign primary | 2 | 1 | 0 | none | `primaryRepId` (server) | `POST /api/team/assignments` OK |
| 4 | Assign backup | 4 | 0 | 0 | none (drawer) | profile must already have a primary (Apply disabled otherwise) | `POST /api/team/assignments` OK |
| 5 | Add channel | 5 *(4 if default kind usable)* | 1 *(0)* | 1 | none (inline panel) | channel, channel name | `POST /api/team/profiles/[id]/channels` 201 |
| 6 | Change target | 3 | 0 | 0 | none | `primaryRepId` (server); lane value | `POST /api/admin/work-setup` OK |
| 7 | Assign task (channel task) | 6 | 2 | 1 | none | title + ≥1 assignee | `POST /api/team/tasks` 201 |
| 8 | Reassign task | 2 | 1 | 0 | none | active, in-scope assignee | `PATCH /api/team/tasks/[id]` OK |
| 9 | Pause work | 4 | 0 | 0 | none | `primaryRepId` (server) | `POST /api/admin/work-setup` OK (with `overrides`) |
| 10 | Review progress | 1 | 0 | 0 | **`/team` → `/team/[repId]`** | none | none (read) |
| 11 | Follow up | 3 | 0 | 1 | none (dialog) | assignee + title | `POST /api/tasks` 201 |

Totals (worst case, add-channel chooses a kind): **38 clicks, 5 selects, 6 fills
= 49 interactions**; 10 of 11 actions stay on `/team`, 1 navigates to a detail
route. The harness's own `leftTeam` flag will report **0** for all of them, because
`inTeam()` treats `/team/...` as in-team (`scripts/qa/v16-usability.mjs:45`).

### Human extra-click flags (things the automation count hides)

- **Review progress**: 0 clicks if read inline (roster progress, Profiles
  `completed / target`, channel `completed / target`). The harness instead takes
  the rep-name link → 1 click + a route transition to Rep 360.
- **Assign backup / change target / pause on an unstaffed profile**: dead end.
  The user must first assign a primary (Profiles tab + primary select = 2 clicks)
  or abandon the action. The canonical fixture set ships such a profile first.
- **Add channel**: the kind `<select>` defaults to LinkedIn; a user must open it
  (+1 click) whenever the profile already has LinkedIn, which is the common case.
- **Follow up**: the Task-type control is mislabeled (D1); a user may reopen it
  (+1 click) or not trust the displayed "Review".
- **Add rep / create profile / assign task / reassign task / assign primary**: no
  extra clicks beyond the table.

### Route transitions in detail

- 1–9, 11: no `framenavigated` transition; the command center opens a drawer /
  inline panel and calls `router.refresh()` after the write.
- 10 (`reviewProgress`): the harness clicks the first `a[href^="/team/"]` on the
  People roster, which is the rep-name link (`team-workload-table.tsx:353`) →
  client-side navigation to `/team/[repId]` (Rep 360). The inline roster already
  shows progress, so the harness measures a navigation the user need not make.

### Duplicate selections / duplicate entry points

Within the command center the same write is reachable through more than one
control (different scope, same action):

- **Assign primary**: profile-card select (`team-command-center.tsx:1158-1168`),
  `AssignmentDrawer` primary (`assignment-drawer.tsx:212-233`, opened from
  People → Assign `:390-398`), and `ChannelTargetEditor` "Authorized operator"
  (`channel-target-editor.tsx:447-458`).
- **Assign backup**: profile-card **Backups** drawer (`team-command-center.tsx:1123-1138`)
  and `ChannelTargetEditor` "Backup operator" (`channel-target-editor.tsx:461-473`).
- **Add channel**: profile-card inline form (`team-command-center.tsx:1139-1151`)
  and `/team/profiles/[id]` → Add channel (`team-profile-detail.tsx:117`, `:740-797`).
- **Change target / pause**: `ChannelTargetEditor` in `/team`
  (`team-command-center.tsx:1330-1340`), the same editor on
  `/team/profiles/[id]` (`team-profile-detail.tsx:468`), and `/admin/channels/[identityId]`.
- **Assign task**: Work quick-create (`team-command-center.tsx:1466-1508`), header
  Quick task (`:160-168`), People → Task (`:399-407`), Channel task (`:1312-1328`),
  Work row Remind (`:1874-1884`), Rep 360 `AssignTaskButton`
  (`src/app/(app)/team/[repId]/page.tsx:170`).

No `<select>` was found to contain duplicate option values.

## 3. Time-to-confirmed-persistence (what the harness measures)

| Action | Confirmation point | Notes |
|---|---|---|
| Add rep | `POST /api/team/people` 200 + drawer detach | `invitePerson` writes pending invitation + auth account before responding |
| Create profile | `POST /api/team/profile-onboarding` 200 + input detach | route reports `status: ready/partial/failed`; harness only checks HTTP OK |
| Assign primary | `POST /api/team/assignments` 200 | `configureCoverage` is replace-and-reconcile |
| Assign backup | `POST /api/team/assignments` 200 | harness clicks **Apply** directly (no dry run) |
| Add channel | `POST …/channels` 201 | identity created, then `assignPrimaryResponsibility` if operator chosen |
| Change target | `POST /api/admin/work-setup` 200 | optimistic-concurrency `expectedRevision`; 409 on conflict |
| Assign task | `POST /api/team/tasks` 201 | 5-minute duplicate window (`findRecentDuplicate`) |
| Reassign task | `PATCH /api/team/tasks/[id]` 200 | `applyTeamTaskPatch` |
| Pause work | `POST /api/admin/work-setup` 200 | `overrides` persisted to `schedule_overrides`; `loadWorkSetup` returns them |
| Review progress | none | read-only |
| Follow up | `POST /api/tasks` 201 | `createAssignedTask` |

**Automation-timing caveat.** All of the above are response-OK signals. The
harness's `timeMs` will be dominated by network + `router.refresh()` and will look
excellent while saying nothing about human effort. The human cost is §2's counts
plus the extra-click flags in §5.

## 4. Production read-only inspection

Production `https://relay.bpulse.dev` `/api/version` → `sha f8360b1`, i.e. the
integrated V16 code (current `main`). Demo session `hassan@scout.dev` /
`scout-dev-password` **works** (`POST /api/auth/sign-in/email` 200, session cookie
issued). No writes were made; only GETs.

- `/api/me/status` → `isAdmin:false, isManager:true`; `/api/me/team` → org "BD".
- `/team` renders People / Profiles / Work. Because the demo actor is a MANAGER
  with no `MANAGE_REVENUE_IDENTITIES` / `MANAGE_TEAM_TARGETS`, the capability-gated
  controls are absent from the rendered DOM (RSC payload stripped): no **Add person**
  button, no **Profiles** header button, no **Add profile** button, no **Add channel**
  button, and no **Backups** button (the 8 "Backups" strings are the read-only
  column label, not a control). **Quick task**, per-row **Follow-up**, **Task** and
  **Transfer** are present (`canManageTasks` is true for managers —
  `command-center.ts:508`). The profile-card primary selects render disabled.
  (`canManageTargets` is passed explicitly from `isAdmin || isOwner || MANAGE_TEAM_TARGETS`
  at `src/app/(app)/team/page.tsx:32`, so the target editor is also hidden.)
- Duplicate routes are live and reachable: `/team/profiles` returns 200 (full
  `PersonProfilesWorkspace`), and the `/team` HTML contains links to
  `/team/[repId]` and `/team/profiles/[profileId]`. No `/team` link to the exact
  `/team/profiles` route was found (it is linked from other surfaces: lead
  conversation, Upwork job actions, command palette, rep Today).

**Conclusion for task 2:** the command center is the primary surface, but
duplicate management entry points **remain** under the `/team` namespace and are
linked from `/team` itself (§5 D2). The V16 consolidation is incomplete.

## 5. Confirmed defects

### App defects (reported, not edited)

| ID | Defect | Evidence (file:line) |
|---|---|---|
| D1 | `AssignTaskDialog`'s `KINDS` omits `FOLLOW_UP`, so People → **Follow-up** and Work → **Remind** open a dialog whose Task-type `<select>` has no matching option: it displays **Review** while the state and the submitted `kind` are `FOLLOW_UP`. | `src/components/tasks/assign-task-dialog.tsx:9-17`; triggered at `src/components/team/team-command-center.tsx:408-416` and `:1874-1884` |
| D2 | Duplicate management entry points remain under `/team`: `/team/profiles` (full surface), `/team/profiles/[profileId]` (Add channel, target editor, schedule), `/team/[repId]` Management tab. The command center links to the detail routes. | `src/app/(app)/team/profiles/page.tsx:17-67`; `src/components/team/person-profiles-workspace.tsx:412,455,457`; `src/components/team/team-profile-detail.tsx:117,155,468`; `src/app/(app)/team/[repId]/page.tsx:153,689-717`; links at `src/components/team/team-command-center.tsx:560,574,1401` |
| D3 | `/team/profiles/[id]` "Add channel" can send `direct_apply` / `easy_apply`, but `/api/admin/revenue-identities` coerces every unknown channel to `other`. The channel is stored wrong and its target pack is wrong. | `src/components/team/team-profile-detail.tsx:760,776-787`; `src/app/api/admin/revenue-identities/route.ts:70-72` (already flagged in `docs/v16/acceptance-map.md:152-158`) |
| D4 | `POST /api/admin/work-setup` rejects a missing `primaryRepId`, but the `/team` editor renders for unstaffed channels (e.g. the fixture "Solo profile"). The user can type a target or press pause and gets a bare 400 with no inline recovery. | `src/app/api/admin/work-setup/route.ts:52-54`; editor rendered unconditionally at `src/components/team/team-command-center.tsx:1330-1340` |
| D5 | `AssignmentDrawer` Apply is disabled unless the profile has a primary; opening **Backups** on an unstaffed profile is a dead end (no hint, no inline primary assign). | `src/components/team/assignment-drawer.tsx:157,321-328`; opened with `profile.primary?.repId ?? ''` at `team-command-center.tsx:1126-1133` |

### Harness defects

| ID | Defect | Status |
|---|---|---|
| D6 | `followUp` waited for `[role="dialog"]` filtered by `hasText: 'Add follow-up'`. The current dialog is `AssignTaskDialog`, titled **"Assign task"** (`assign-task-dialog.tsx:191`). The workflow always timed out. | **FIXED** → filter `hasText: 'Assign task'` |
| D7 | `assignBackup`, `changeTarget` and `pauseRecurring` picked the **first** profile. The canonical fixture set's first profile ("Solo profile", `0d000000-…-0003`) is deliberately unstaffed (no `identity_assignments`, no `profile_coverage` — `scripts/qa/v15-fixtures.mjs:192-217`), so Apply stayed disabled / the work-setup POST 400'd. | **FIXED** → new `openFirstStaffedProfile` + staffed-profile Backups picker (uses the profile card's existing primary select) |
| D8 | `reviewProgress` measures a navigation to Rep 360, not the inline progress view, and `leftTeam` counts `/team/...` as in-team, so detail-page navigation is never reported as leaving `/team`. | reported (measurement semantics) |
| D9 | `pauseRecurring(wf, templateName)` never uses `templateName`; the seeded recurring template is dead weight (an extra DB write per run). | reported |
| D10 | `changeTarget` uses raw `input.fill` (no `wf.fills`), while every other typed input goes through `fill()` (1 click + 1 fill). Its fills count is inconsistent. | reported |

### Harness edits made (only `scripts/qa/v16-usability.mjs`)

1. `followUp` dialog filter `'Add follow-up'` → `'Assign task'`.
2. Added `cardOf()` / `primaryValue()` / `openFirstStaffedProfile()`; `changeTarget`
   and `pauseRecurring` now expand the first profile that already has a primary.
3. `assignBackup` now clicks **Backups** on the first staffed profile instead of
   `.first()`.

`node --check scripts/qa/v16-usability.mjs` passes. No app code was touched.

## 6. Cache topology — is shared cache state required?

**No.** The deployment is a single process.

- Caches are in-process module state:
  - `src/lib/ai/cache.ts:22` `ContentCache` (Map + LRU + TTL);
  - `src/app/api/prospect/analyze/route.ts:194` `analyzeCache` and `:198`
    `extractionCache` (module-level `Map`, `CACHE_TTL_MS = 5min` at `:199`);
  - `src/lib/ai/runtime/index.ts:338` `resultCache` (`ContentCache`, 15-min TTL);
  - `src/lib/content/intelligence/genome.ts:13` `genomeCache` (24h TTL).
- Deployment: `deploy/activate.sh:106` runs
  `HOSTNAME=127.0.0.1 PORT=3000 RELAY_GIT_SHA="$SHA" pm2 start server.js --name relay`.
  There is **no** `-i` / `--instances`, no ecosystem file, no cluster mode; the
  build is `output: "standalone"` (`next.config.ts:4`) and the health check hits
  `127.0.0.1:3000`. One PM2 process serves every request, so module-level caches
  are shared across all requests in that process.
- Consequence: the "in-process cache" limitation (`docs/RELAY_V15_BACKLOG.md:64`,
  `docs/RELAY_PLATFORM_P0_CLOSURE.md:21`, `docs/v16/bugs.md:165`) is **not a
  defect for the current topology**. Shared/external cache state would only become
  required if PM2 cluster mode or multiple instances were introduced. No
  infrastructure change is needed or recommended.

## 7. What the orchestrator must do to get a real run

1. Serve the current build on `127.0.0.1:3200` (or export `BASE_URL`).
2. Re-point `.env.local` / re-seed `relay_v15_design` with
   `RELAY_STAGING_DATABASE_URL=postgres://mac@127.0.0.1:5433/relay_v15_design`
   and `node scripts/qa/v15-fixtures.mjs` so org A is in the canonical state.
3. Run `node scripts/qa/v16-usability.mjs` (optionally `SHOTS=1`).
4. Treat the resulting `timeMs` as automation timing; use the click/select/fill
   counts and §5 as the usability signal.

## 8. Skipped / not verified

- No live browser run (no current-build server) → no measured `timeMs`, no
  screenshots, no screenshots-backed confirmation of the post-fix selectors.
- Did not exercise the demo session's management controls (capability-gated).
- Did not audit `/admin/channels` / `/admin/targets` internals beyond the two
  defects above; they are out of the eleven-action scope.
- Did not run the app's unit tests; this is a static + read-only audit.
