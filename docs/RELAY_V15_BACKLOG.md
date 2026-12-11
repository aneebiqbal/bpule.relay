# Relay V15 — backlog & acceptance map

Integration branch `feat/relay-v15`. Simplicity is the acceptance criterion.

## Workstreams

| # | Workstream | Agent | Branch | Status |
|---|---|---|---|---|
| 1 | IA audit + nav consolidation | 1 | `feat/v15-ia` | merged |
| 2 | Unified Team command center | 2 | `feat/v15-team` | merged |
| 3 | Simple profile management | 3 | `feat/v15-profiles` | merged |
| 4 | Channels & daily targets | 4 | `feat/v15-channels` | merged |
| 5 | Unified task assignment | 5 | `feat/v15-tasks` | merged |
| 6 | Rep daily workspace | 6 | `feat/v15-rep` | merged |
| 7 | Owner 30-second brief + follow-up | 7 | `feat/v15-owner` | merged |
| 8 | Design audit + browser acceptance | 8 | `feat/v15-design` | merged |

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

## Acceptance checklist (27-step journey)

Agent 8's `scripts/qa/v15-acceptance.mjs` covers all 27 steps with real Better
Auth sessions, isolated fixtures, desktop 1440 + mobile 375. Result before the
owner merge: 26/27 pass, 67 clicks, 121.7 s. Step 21 (owner follow-up) was
blocked on `feat/v15-owner`; it is merged now.

## Known limits / carry-over

- Dated pause/exception overrides are computed by `src/lib/targets/schedule.ts`
  but not yet persisted by the canonical work-setup writer (needs a schedule
  store). Targets themselves save correctly.
- `reps.active` is honoured by the Team roster and assignment pickers; the
  day-derivation loaders (`loadTeamDay`, coverage) do not yet exclude inactive
  reps.
- Two profile-create entry points exist (`api/team/profiles` for the compact
  Team form, `api/team/profile-onboarding` for the advanced path); both write
  the same canonical rows.
- Team → Work is a team-scoped task table; `/tasks` remains the personal/
  unified task surface. Both read `assigned_tasks`.
