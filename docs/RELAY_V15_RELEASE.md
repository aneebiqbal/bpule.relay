# Relay V15 — radical simplicity & unified team command center

Baseline production `b44a932c`, `main` `426522cb`. Integration branch
`feat/relay-v15`. No new version number. **Simplicity is the acceptance
criterion.**

Release candidate (historical): `deeb2a2a7ab655ba956db46c57a3aa0d18069d7e`
(`feat/relay-v15`). Integrated + verified release (historical):
`2d34ecda9edc1e2364600b92f9dd6d06ae8a9fd8` (V15 fixes; `main` carries the release
evidence on top).

> **Live tip is authoritative.** `/api/version.sha` reports the deployed commit:
> `f8360b105ac8806b0bdc1e7117d9ef372c01517e` (`/api/deploy-status` `state: live`,
> verified 2026-12-12). The SHAs above are historical release evidence, preserved
> verbatim in `docs/archive/RELAY_V15_V16_DEPLOY_EVIDENCE.md`.

## Why

The CEO's feedback: Relay is ~100x more complicated than it needs to be. The
owner could not add reps, create profiles, add channels, assign operators,
create tasks, change assignments or follow up without walking through many
settings pages. V15 consolidates the product around five domains and one Team
workspace, without removing intelligence or weakening security.

## Information architecture

Primary sidebar is now exactly:

| Before | After |
|---|---|
| Home, Sales, Jobs, Inbox, Work, Team, Content, Insights, Settings, Admin | **Today** `/dashboard` |
| | **Team** `/team` |
| | **Sales** `/leads` |
| | **Projects** `/jobs` |
| | **Studio** `/content` |
| | Settings, Admin (utility) |

Inbox, task views, training and insights became secondary items inside those
domains. Every old URL still resolves (redirect shims). Mobile bottom bar:
Today / Team / Sales / More.

## One Team workspace (`/team`)

Three tabs + an overview strip, all inline:

- **People** — add rep, invite, role, activate/deactivate, assign profile,
  assign backup, add task (assignee preselected), add follow-up, expand for
  progress and overdue work.
- **Profiles** — one compact create form (name, role, company, URL, primary,
  backups), inline primary reassignment, backups drawer, add channel, inline
  daily-target edit.
- **Work** — quick create (multi-assignee, template, profile/channel, due,
  priority), inline edit (title/assignee/due/priority/status), complete,
  duplicate, remind, bulk select + bulk assign/edit.
- **Overview** — covered/missing profiles, operators, target today, unassigned
  profiles, overdue tasks, commitments due + blocked, open opportunities.

Measured clicks (headless Chromium, isolated disposable DB): add employee 2,
create profile 3, assign profile 4, assign backup 3, add channel 2, change
target 2, assign task 2, reassign 1, check progress 1.

## Profiles

The 734-line six-step wizard is now one compact form. A profile can exist
before an operator is assigned (`profiles.rep_id` nullable). Primary and
backup are inline selects. The concept model separates login user, employee,
sending identity, primary operator, backup operator and external channel
account. One canonical read authority (`src/lib/profiles/canonical.ts`); no
second profile store.

## Channels & daily targets

`channel-target-editor.tsx` provides LinkedIn / Upwork / Email / WhatsApp /
Other, account label + identifier, operator + backup, active/inactive,
recurring daily targets and one-time tasks. Activity templates for LinkedIn,
Upwork and Email plus arbitrary custom types. Hard ceilings and send-ceiling
warnings (`src/lib/targets/caps.ts`); effective dating, working days, pauses
and exceptions (`src/lib/targets/schedule.ts`). Targets are manual work goals,
never automated external activity.

## Tasks

Unified `assigned_tasks` with multi-assign, profile/channel association, due,
priority, recurrence, quantity target, completion quantity, reminder, status
and follow-up. Inline edit, bulk assign/edit, duplicate, reusable templates,
manager-only idempotent recurrence (`<template>:<date>:<rep>` + unique index).
Target edits emit `TASK_TARGET_CHANGED` and never rewrite completed work.

## Rep daily workspace

Login opens Today with eight things that matter: assigned profiles, assigned
channels, today's targets, completed activities, remaining work, client
replies, overdue tasks, commercial opportunities. One next action per task;
deep links to `/upwork/<job>`, `/chats?lead=<id>`, and the existing Prepare
surface. One completion control; progress derived from canonical events;
manual vs system labelled.

## Owner / manager

Owners now land on Today (the 30-second brief), not the admin console. Nine
tiles: people/working, target, commitments, overdue, blocked, opportunities,
coverage, unassigned, outcomes. Filters by employee/profile/channel/date/
status, and direct actions (assign, reassign, edit target, change due, add
task, add reminder, mark blocked, review). Follow-up is relationship-safe and
lands in the assignee's Today. No outreach-volume metric.

## Security

Tenant isolation, role authorities, sender provenance and communication
suppression gates preserved. New `/api/team/*` writes gate on
`canPerformTeamAction`; invitation provisioning is service-allowlisted with a
written justification. No external sends, no real applications, no production
writes during testing.

## Tests

Full suite green (7901 passed, 0 failed). 160 targeted V15 tests. Typecheck
clean. `next build` green.

Authenticated browser acceptance (`scripts/qa/v15-journey.mjs`, production
build, isolated staging DB, real Better Auth sessions): **22/22 steps, 2/2
security checks, 285 clicks, 84 s**, desktop 1440 + mobile 375. An earlier run
that reported 26/27 was discarded — it executed against a stale server still
serving the pre-V15 build.

## Deploy history (historical)

V15 deployed at `deeb2a2a7ab655ba956db46c57a3aa0d18069d7e` (deploy run
`48763863663`: `v13-preflight: OK`, `applied=3 skipped=261 failed=0`,
`missingMigrations: []`), and the integrated release deployed at
`2d34ecda9edc1e2364600b92f9dd6d06ae8a9fd8` (deploy run `48785284361` (`I APPROVE`):
`v13-preflight: OK`, `applied=0 skipped=264 failed=0`, `relay` pm2 online,
scheduler timers listed). The live smoke at the time was **22/22 checks**,
desktop 1440 + mobile 375 (`scripts/qa/v15-production-smoke.mjs`, read-only).

These SHAs are historical evidence only. **The current production tip is
authoritative and reported by `/api/version.sha`** (`f8360b10…`, verified
2026-12-12). Full historical deploy text:
`docs/archive/RELAY_V15_V16_DEPLOY_EVIDENCE.md`.

See `docs/v15/bugfix-addendum.md` for the completion addendum (Upwork cache salt,
one-error policy, freshness enforcement, simplification, 27/27 acceptance).

## Owner actions
1. V15's three migrations
   (`20261222000000_v15_unified_task_assignment`,
   `20261222010000_v15_team_rep_active`,
   `20261223000000_v15_profiles_optional_owner`) were applied in the V15 deploy
   (`applied=3 ... failed=0`); confirm `missingMigrations: []` on the next run.
2. The remaining owner-gated actions — five contaminated style cards, Upwork fit
   backfill, the one PostgreSQL restart for `archive_mode=on` + offsite target,
   the restore drill, eval-cron org, and the obsolete Vercel integrations — are
   the prioritized backlog in `docs/RELAY_V15_BACKLOG.md`.
