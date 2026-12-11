# Relay V15 — backlog & acceptance map

Integration branch `feat/relay-v15`. Simplicity is the acceptance criterion.
Status: **integrated, verified, merged to `main`, deployed and verified in
production** (`/api/version.sha` = the `main` tip; see
`docs/RELAY_V15_RELEASE.md`).

## Workstreams

| # | Workstream | Agent | Branch | Status |
|---|---|---|---|---|
| 1 | IA audit + nav consolidation | 1 | `feat/v15-ia` | merged + deployed |
| 2 | Unified Team command center | 2 | `feat/v15-team` | merged + deployed |
| 3 | Simple profile management | 3 | `feat/v15-profiles` | merged + deployed |
| 4 | Channels & daily targets | 4 | `feat/v15-channels` | merged + deployed |
| 5 | Unified task assignment | 5 | `feat/v15-tasks` | merged + deployed |
| 6 | Rep daily workspace | 6 | `feat/v15-rep` | merged + deployed |
| 7 | Owner 30-second brief + follow-up | 7 | `feat/v15-owner` | merged + deployed |
| 8 | Design audit + browser acceptance | 8 | `feat/v15-design` | merged + deployed |

## Mission requirement → where it lands

| Requirement | Landing surface |
|---|---|
| Add rep / invite / role / activate | `/team` People tab → `api/team/people` |
| Create profile (one compact form) | `/team` Profiles tab → `api/team/profiles` |
| Assign profile / backup | `/team` Profiles inline selects |
| Add LinkedIn / Upwork / Email / WhatsApp / Other | `/team` Profiles → Add channel |
| Daily targets, custom activity types | `/admin/channels/[identityId]` + `channel-target-editor.tsx` |
| Assign / edit / reassign / bulk tasks | `/team` Work tab + `/tasks` |
| Recurrence, templates, duplicate | `api/tasks/*` (idempotent `<template>:<date>:<rep>`) |
| Rep sees work, one next action, log completion | `/dashboard` → `rep-today-surface.tsx` |
| Owner 30-second brief + follow-up | `/dashboard` → `v4-manager-home.tsx` |
| Primary/backup coverage, gaps | `/team` overview strip + `manager-overview.ts` |
| Recovered opportunities as assignable work | `/team` overview; dossiers preserved, honestly labelled |

## Acceptance

- 27-step Team management journey (`scripts/qa/v15-acceptance.mjs`): **27/27
  steps, 4/4 security checks**, desktop + mobile, no overflow.
- 22-step journey (`scripts/qa/v15-journey.mjs`): **22/22 steps**, desktop +
  mobile.
- Production smoke (`scripts/qa/v15-production-smoke.mjs`): **22/22 checks**,
  desktop 1440 + mobile 375.
- Defect fixes and their regressions: `docs/v15/bugfix-addendum.md`.

## Next priorities (simplicity & friction)

1. One task surface: `/team` Work and `/tasks` are two full editors over the
   same `assigned_tasks`. Make `/tasks` the single writer and `/team` a deep
   link (`?tab=work`).
2. One profile-create UI: the compact Team form, `AddProfileWizard` and
   `RevenueIdentityManager` all write profiles. Keep one.
3. One invite path: `api/team/people` (invite) vs `api/admin/invitations`.
4. One target editor: `/admin/targets`, `/team` Profiles lanes and the profile
   execution tab share `ChannelTargetEditor`; collapse the entry points.
5. `/profile-intelligence` is an unlisted parallel identity manager — fold it
   into Team or remove it.
6. Fix the intermittent relative-time hydration warning (React #418) on the rep
   dashboard.

## Known limits / carry-over

- Analysis reuse caches are in-process (5-minute TTL); a multi-instance
  deployment needs shared cache state (same limitation as BUG-39).
- Dated pause/exception overrides are computed by `src/lib/targets/schedule.ts`
  but not yet persisted by the canonical work-setup writer.
- `reps.active` is honoured by the Team roster and assignment pickers; the
  day-derivation loaders do not yet exclude inactive reps.
- Two profile-create entry points remain (compact Team form + advanced path);
  both write the same canonical rows.
- Team → Work is team-scoped; `/tasks` is the personal/unified surface. Both
  read `assigned_tasks`.

## Consolidation status (2026-12-12)

Production `main` = `/api/version.sha` = `f8360b10`. Integrated acceptance:
V16 journey **34/34 steps, 5/5 security**; production smoke **22/22**, zero page
errors (the relative-time hydration warning is fixed).

Duplicate surfaces removed:
- **One invite writer** — `src/lib/auth/invite-person.ts`; Team → People and
  Admin → People authorize locally then call it.
- **One channel-target editor** — the profile detail uses the canonical
  `ChannelTargetEditor` (work-setup writer) instead of the legacy
  `ChannelTargetsEditor` + `/api/admin/targets` path; a fresh channel now seeds
  default lanes from its presets.
- **One task editor** — Team → Work uses the canonical `AssignTaskDialog`
  instead of its stripped `TaskComposer` clone.
- **One profile-create writer** — the compact Team form and the advanced wizard
  both write through `/api/team/profile-onboarding`; the parallel
  `/api/team/profiles` writer is deleted.

Still open (next cycle):
- `/api/admin/targets`, `/targets/[id]` and `/targets/[id]/allocations` remain
  as a lower-level writer used by setup-assistant, rep-operating-plan and
  manage-people-dialog; migrate them to `saveWorkSetup` and delete.
- `/profile-intelligence` still carries a People tab that overlaps
  `/team/profiles`; make it the enrichment home only (CV batch, merge, enrich)
  without deleting the advanced functionality.
- Holidays have no writer (read-only on `organizations.holidays`).
- `ensureRepDays` still creates rows for inactive reps (harmless; `loadTeamDay`
  filters them).
