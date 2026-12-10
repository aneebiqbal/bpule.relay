# Relay V15 — Information architecture audit (Agent 1)

Scope: `src/lib/navigation/**`, `src/components/v4/v4-app-shell.tsx`,
`src/components/shell/**`, `(app)/**/page.tsx` redirect shims, `(public)/docs/**`.
Baseline commit `5efeaeff` (`feat/v15-ia`). No production writes, no external sends.

## 1. Current navigation (before)

Primary sidebar, in order (`relay-shell-nav.ts`):

| # | Label | Href | Who | Secondary |
|---|---|---|---|---|
| 1 | Home | `/dashboard` | all | — |
| 2 | Sales | `/leads` | all | Prospects, Leads, Pipeline, Companies*, Import Leads, Upwork, Email |
| 3 | Jobs | `/jobs` | all | Ready Today, Prepared, In Progress, History, Discover, Sources & Health* |
| 4 | Inbox | `/chats` | all | Needs reply, Waiting, Follow-ups, All |
| 5 | Work | `/tasks` | all | My Tasks, Today, Overdue, Upcoming, Completed, Training, Opportunities, Feedback* |
| 6 | Team | `/team` | manager+ | Reps, People, Profiles, Performance, Training, Structure |
| 7 | Content | `/content` | all | Studio, Ideas, Drafts, Growth* |
| 8 | Insights | `/reports/sales` | all | Sales, Pipeline, Revenue, Activity, Performance |
| 9 | Settings | `/settings` | all | My Account, Notifications |
| 10 | Admin | `/admin/control-center` | admin+ | Team Command, Activity History, Control Center, People & Roles, Work Setup, Channels, Handoffs, Revenue Intelligence, Executive Brief, Knowledge, System / Quality |

`*` = role-gated. Mobile bottom bar: Home, Sales, Jobs, Inbox, More.

Problems: 10 primary destinations for five mental domains; four names for the
same daily surface (`Home` / `Today` / `Dashboard` / `Command Center`); `Work`
and `Inbox` are siblings of `Team` even though reps live in them; `Insights` is
a top-level domain that is really a Team function; `Team → Reps` and
`Team → People` and `Admin → People & Roles` are three rosters; `Content` and
`Studio` are two names for one surface; `/team`, `/team/people`, `/dashboard`,
`/admin/control-center`, `/admin/command` and `/admin/command-center` all claim
to be the operating center.

## 2. Journey audit

Click convention: 1 click per navigation control pressed from an arbitrary page
(primary, secondary, page tab, dialog trigger), not counting typing. Where two
surfaces exist, both are shown.

| Journey | Current route sequence | Clicks | Problem | Proposed consolidated destination |
|---|---|---|---|---|
| Adding a rep | Admin → People & Roles → Add person → Send (`/admin/people`) | 4 | Only reachable through Admin; Create → Invite Person points at the same page; "rep", "person", "people" used interchangeably | **Team → People → Add person** (inline in `/team` People tab) |
| Inviting an employee | Admin → People & Roles → Add person → Send (`/admin/people`) | 4 | Same dialog as "adding a rep"; two names, one action | **Team → People → Add person** (one dialog: email + role) |
| Creating a professional profile | Team → Profiles → Add profile (`/team/profiles`) **or** unlinked `/profile-intelligence` → New profile | 4 | Two creation surfaces (`/team/profiles` wizard, `/profile-intelligence` dashboard); `/manage-profiles` and `/profiles` both redirect to Profiles | **Team → Profiles → Add profile** (single wizard) |
| Assigning a profile / backup operator | Team → Profiles → Assign operators (5) **or** Team → `/team` → Assign people (4) **or** Admin → Work Setup `/admin/targets` (5) | 4–5 | Three assignment surfaces (`AssignmentDrawer`, per-channel Assign operators, WorkSetupManager); "operator", "seat", "assignment" mixed | **Team → Profiles → Assign operators** (one drawer: primary + operators + backups); Admin → Work Setup stays for bulk setup |
| Adding a LinkedIn channel | Team → Profiles → Add channel (5) **or** Admin → Channels `/admin/channels` (5) **or** `/profile-intelligence?tab=identities` (no nav) | 5 | Per-profile channels, a global catalog and a sending-identity manager are three models of the same object | **Team → Profiles → Add channel** (per profile); Admin → Channels stays the catalog |
| Adding an email channel | same three surfaces | 5 | same | same |
| Adding an Upwork channel | same three surfaces | 5 | same | same |
| Creating a channel-specific work target | Admin → Work Setup → profile/lane → save (5) **or** Team → Profiles → profile → Execution tab → target (6) | 5–6 | Targets editable in Work Setup, in the profile detail and in Setup Assistant; one plan per channel is not obvious | **Team → Profiles → daily target** inline; Admin → Work Setup for allocation |
| Assigning a task | Create → Assign Task (`/tasks?assign=1`) (4) **or** Work → New task (3) | 3–4 | `/tasks` and `/team/tasks` both route to tasks (`/team/tasks` is a shim); Create menu duplicates the page action | **Today → My Tasks / Team → Work → quick create** (assignee preselected) |
| Changing an assignment | Team → `/team` → Assign people → reseat → Apply (5) **or** Admin → Work Setup (5) | 5 | Reassignment requires the same drawer as first assignment but is discovered under three menus | **Team → Profiles → Assign operators** (edit in place) |
| Checking employee progress | `/dashboard` (1, owner admin view) **or** Team → Performance (2) **or** `/performance` (unlisted) **or** `/reports/team` (shim) | 1–2 | Five progress surfaces: dashboard, Team Performance, `/performance`, reports, training readiness | **Team → Performance** (managers); **Today** for personal |
| Following up | Inbox → Follow-ups → thread (3) **or** Today → next action | 3 | Inbox is a separate top-level domain; follow-up state is split between queue, dashboard card and manager feedback | **Today → Inbox → Follow-ups** |

Dead / legacy routes found: `/relay` (redirects to `/chats`), `/home`
(redirects to `/dashboard`), `/inbound` (no route; removed), `/archive`
(nav-listed under Sales, page is a thin archive), `/qa-v4` and `/activate`
(unlisted shell pages), `/accountability` (redirects to `/dashboard`),
`/admin/accountability` → `/admin/command` → `/team` (chain),
`/admin/command-center` and `/admin/activity` (redirects into Today),
`/reports/team` (redirects to `/team/performance`),
`/team/tasks` (redirects to `/tasks`), `/profile-intelligence/[id]`
(redirects to `/team/profiles/[id]`), `/manage-profiles`, `/profiles`,
`/content-v2/*`, `/studio/post-detail`. Historical records stay; only the
navigation entries are retired.

## 3. Target navigation (after)

`NAV_DOMAINS` is exactly, in order:

| # | Label | Href | Secondary |
|---|---|---|---|
| 1 | Today | `/dashboard` | My Tasks, Due Today, Overdue, Upcoming, Completed (reps), Training (reps), Consistency (reps), Inbox queue group |
| 2 | Team | `/team` | People, Profiles, Work, Performance, Insights, Pipeline, Revenue, Activity, Training, Structure |
| 3 | Sales | `/leads` | Prospects, Leads, Pipeline, Opportunities, Companies*, Import Leads, Upwork, Email |
| 4 | Projects | `/jobs` | Ready Today, Prepared, In Progress, History, Discover, Sources & Health* |
| 5 | Studio | `/content` | Studio, Ideas, Drafts, Growth* |
| 6 | Settings | `/settings` | My Account, Notifications |
| 7 | Admin | `/admin/control-center` | Control Center, People & Roles, Work Setup, Channels, Handoffs, Executive Brief, Revenue Intelligence, Knowledge, System / Quality |

Utility (Settings, Admin) sits below the divider. Mobile bottom bar:
Today, Team, Sales, More (reps: Today, Sales, Projects, More — Team is not
visible to reps, so the slot carries the next visible operating domain).

`Work/tasks` resolves to **Team** for manager/admin/owner and **Today** for reps;
`Inbox` and `Insights` are always secondary (Today / Team). Reports (`/reports/*`)
are manager-facing and live under Team; the rep's personal consistency view
(`/performance`) stays under Today so no rep surface is lost. Every old URL keeps
working; the only new shim is `/team/people` → `/team`.

## 4. Before / after click counts

| Journey | Before | After | Change |
|---|---|---|---|
| Adding a rep | 4 | 3 | −1 |
| Inviting an employee | 4 | 3 | −1 |
| Creating a professional profile | 4 | 3 | −1 |
| Assigning a profile / backup operator | 4–5 | 4 | −1 (one surface) |
| Adding a LinkedIn channel | 5 | 4 | −1 (one surface) |
| Adding an email channel | 5 | 4 | −1 |
| Adding an Upwork channel | 5 | 4 | −1 |
| Creating a channel-specific work target | 5–6 | 4 | −1/−2 |
| Assigning a task | 3–4 | 3 | −1 (one surface) |
| Changing an assignment | 5 | 4 | −1 |
| Checking employee progress | 1–2 | 2 | surfaces consolidated (5 → 2) |
| Following up | 3 | 3 | Inbox now one level under Today instead of top-level |

Counts are approximate and assume the Team workspace contract lands (People /
Profiles / Work tabs in `/team`); without it, Team journeys stay at the old
counts. The larger gain is one named place per job, not raw click arithmetic.

## 5. Duplicates, terminology, fragmented authority

- **Rosters**: `/admin/people` (org roles + invite), `/team` (command center),
  `/team/people` (member cards), `/profile-intelligence` (people profiles).
  Canonical: `/team` People tab for members; `/admin/people` only for org role
  administration.
- **Profiles**: `/team/profiles` (operator + channel + target management),
  `/profile-intelligence` (CV/proof enrichment), `/manage-profiles` and
  `/profiles` (shims). Canonical front door: `/team/profiles`.
- **Assignments**: `AssignmentDrawer` on `/team`, per-channel Assign operators on
  `/team/profiles`, `WorkSetupManager` on `/admin/targets`. One data path
  (`profile_coverage` PRIMARY/BACKUP); navigation should expose one.
- **Channels**: `/admin/channels` (catalog), `/team/profiles` (per-profile
  channel CRUD), `/profile-intelligence?tab=identities` (sending identities).
  Canonical per-profile surface: `/team/profiles`; catalog stays Admin.
- **Targets**: `/admin/targets`, `/team/profiles/[id]?tab=execution`, Setup
  Assistant. One plan per channel; expose the edit where the channel is managed.
- **Progress**: `/dashboard`, `/team/performance`, `/performance`,
  `/reports/*`, `/team/training`. Canonical: Today (personal), Team →
  Performance (team).
- **Inbox**: `/chats` is the only surface, but it was a top-level domain while
  the dashboard also shows inbox counts — one surface, one home (Today).
- **Naming**: Home/Today/Dashboard/Command Center collapse to **Today**;
  Jobs → **Projects**; Content → **Studio**; Reps/People → **People**;
  Operators/Seats/Assignments → **Assign operators**.

## 6. Redirect list

| Old URL | New canonical | Status |
|---|---|---|
| `/team/people` | `/team` | new shim (People tab in the Team workspace) |
| `/team/tasks` | `/tasks` | existing shim, kept |
| `/home` | `/dashboard` | existing shim, kept |
| `/profiles`, `/manage-profiles` | `/team/profiles` | existing shims, kept |
| `/profile-intelligence/[id]` | `/team/profiles/[id]` | existing shim, kept |
| `/reports/team` | `/team/performance` | existing shim, kept |
| `/admin/command-center`, `/admin/activity` | `/dashboard` (Today) | existing shims, kept |
| `/admin/command` | `/team` | existing shim, kept |
| `/relay` | `/chats` | existing shim, kept |
| `/content-v2/*`, `/studio/post-detail` | `/content` family | existing shims, kept |
| `/inbound`, `/accountability`, `/admin/accountability` | removed / chained | no replacement needed |

No other URL moved. `/today`, `/projects`, `/studio`, `/inbox`, `/work`,
`/insights` were considered as friendly aliases and deliberately **not** added
(speculative routes; the contract fixes the hrefs).

## 7. Integration notes for the orchestrator

1. **Team agent**: `/team` must render People / Profiles / Work tabs with inline
   add-person, add-profile, assign and progress, or the click reductions above
   do not materialise. `/team/people` now redirects to `/team`.
2. **Profiles agent**: keep `/team/profiles` as the single profile front door;
   `/profile-intelligence` stays a deep enrichment surface but should not be
   linked as a second creation path.
3. **Channels agent**: `/admin/channels` remains the catalog; per-profile
   channel CRUD stays in `/team/profiles`.
4. **Tasks agent**: `/tasks` must keep serving both rep and manager scopes; the
   shell marks it Today for reps and Team for managers.
5. **Owner agent**: follow-up UI should be reachable from Today → Inbox →
   Follow-ups; the nav does not add a separate follow-up entry.
6. **Other test files**: the suites that asserted the old domain ids/labels were
   updated with this change so the targeted nav regressions stay green:
   `tests/inbox-v4.test.ts`, `tests/operations-workspace.test.ts`,
   `tests/slice-c.test.ts`, `tests/team-operating-contracts.test.ts`,
   `tests/v3-content.test.ts`, `tests/v3/relay-v3-shell-nav.test.ts`,
   `tests/relay-v13-ux-navigation.test.ts`, `tests/admin-team-command.test.ts`.
   If another branch edits the same lines, resolve toward this contract.
7. `docs/v15/**` is owned by the Design agent in the contract; this audit was
   written there because Deliverable 1 requires it. Resolve the overlap at
   integration.
