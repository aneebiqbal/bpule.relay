# Relay V15 — shared contract (read this first)

Baseline: production `b44a932c`, `main` `426522cb`. Integration branch
`feat/relay-v15`. No new version number. Simplicity is the acceptance criterion.

## Worktrees / branches

| Agent | Worktree | Branch |
|---|---|---|
| 1 IA | `/tmp/v15/ia` | `feat/v15-ia` |
| 2 Team | `/tmp/v15/team` | `feat/v15-team` |
| 3 Profiles | `/tmp/v15/profiles` | `feat/v15-profiles` |
| 4 Channels | `/tmp/v15/channels` | `feat/v15-channels` |
| 5 Tasks | `/tmp/v15/tasks` | `feat/v15-tasks` |
| 6 Rep | `/tmp/v15/rep` | `feat/v15-rep` |
| 7 Owner | `/tmp/v15/owner` | `feat/v15-owner` |
| 8 Design | `/tmp/v15/design` | `feat/v15-design` |

Commit often. Push your branch to `origin` when you finish. Do **not** merge
into `feat/relay-v15` yourself — the orchestrator integrates.

## Hard rules

- Next.js **16.3.4**. Read `node_modules/next/dist/docs/` before writing app
  code; APIs differ from older Next.js. Heed deprecation notices.
- **Do not edit files owned by another agent** (matrix below). If you need a
  change in someone else's file, put it in your report as an integration note.
- Reuse canonical services. Do not create a parallel management system, a
  second task store, or a second profile store.
- No new tables unless strictly necessary; if needed, add a migration under
  `supabase/migrations/` with a **unique** `YYYYMMDDHHMMSS_description` prefix
  (the applier exits 1 on collision).
- Preserve tenant isolation, role authorities, sender provenance, communication
  permission/suppression gates, and historical attribution.
- No external sends, no real Upwork applications, no production writes.
- Targeted regressions only. No thousands of tests. Typecheck + build must pass.
- Do not delete working functionality or historical records.

## File ownership matrix

| Agent | Owns (only these) |
|---|---|
| ia | `src/lib/navigation/**`, `src/components/v4/v4-app-shell.tsx`, `src/components/shell/**`, `src/app/(app)/**/page.tsx` redirect shims, `src/app/(public)/docs/**` |
| team | `src/app/(app)/team/page.tsx`, `src/components/team/team-command-center.tsx`, `src/components/team/team-workload-table.tsx`, `src/components/team/assignment-drawer.tsx`, `src/lib/team/command-center.ts`, `src/lib/team/load-command-center.ts`, `src/lib/team/who-works-what.ts` |
| profiles | `src/components/team/add-profile-wizard.tsx`, `src/components/team/team-profiles-table.tsx`, `src/components/team/team-profile-detail.tsx`, `src/lib/team/profiles.ts`, `src/lib/profiles/**`, `src/app/(app)/team/profiles/**` |
| channels | `src/app/(app)/admin/channels/**`, `src/lib/targets/**`, `src/lib/coverage/**`, `src/components/team/channel-target-editor.tsx` (new) |
| tasks | `src/app/(app)/tasks/**`, `src/app/api/tasks/**`, `src/lib/tasks/**`, `src/lib/daily-actions/**`, `src/components/tasks/**` |
| rep | `src/app/(app)/rep/**`, `src/app/(app)/performance/**`, `src/lib/rep-day/**`, `src/lib/rep-home/**`, `src/components/v4/v4-rep-home.tsx` |
| owner | `src/app/(app)/dashboard/page.tsx`, `src/components/v4/v4-manager-home.tsx`, `src/lib/team/load-manager-home.ts`, `src/components/team/team-follow-up.tsx` (new), `src/lib/operations/followups.ts` (new) |
| design | `docs/v15/**`, `qa-artifacts/v15/**`, `scripts/qa/v15*`, `src/components/ui/**`, `src/components/v4/primitives.tsx` |

Shared read-only references: `src/lib/auth/**`, `src/lib/operations/page-context.ts`,
`src/lib/operations/scope.ts`, `src/lib/org-clock/**`, `src/lib/db/**`.

## Information architecture (Agent 1 owns, everyone consumes)

Primary sidebar domains, in order, labels fixed:

1. **Today** → `/dashboard`
2. **Team** → `/team`
3. **Sales** → `/leads`
4. **Projects** → `/jobs`
5. **Studio** → `/content`

Everything else is secondary inside those domains or in the utility area
(Settings, Admin). Keep old URLs working via redirects. Mobile bottom bar:
Today, Team, Sales, More.

## Team workspace contract (Agent 2 owns the container)

`/team` renders one workspace with three tabs and an overview strip:

- **People** — compact member rows. Inline: add person (name/email/role/active),
  invite, activate/deactivate, assign profile, assign backup, add task
  (assignee preselected), add follow-up, expand for progress.
- **Profiles** — compact profile rows. Inline: add profile (one compact form),
  assign/reassign primary, assign backup, add channel, edit daily target.
- **Work** — task table. Quick create, bulk select, inline edit
  assignee/target/due/priority/status, duplicate, template, recurrence.

One primary action per context. Inline editing over navigation. Side sheets only
for extra detail. Progress visible without leaving `/team`.

## Data model (canonical, reuse)

- People/roles: `reps`, `organization_memberships` (or existing membership table),
  `rep_roles` — discover the real names.
- Profiles: `profiles`, `profile_coverage` (PRIMARY/BACKUP), `profile_assignments`,
  `identity_assignments`, `revenue_identities`.
- Channels/targets: `revenue_identities.channel`, plan lanes + `daily_accountability`
  (see `src/lib/targets/plan-model.ts`). A plan belongs to a channel identity.
- Tasks: `assigned_tasks`, `task_events`, unified view in `src/lib/tasks/`.
- Activity/progress: `action_events`, `daily_accountability`.
- Recovered opportunities: `src/lib/opportunities/**` (V14.2). Do not misclassify
  partnerships/talent/channel preferences as confirmed sales deals.

## Definition of done (per agent)

1. Code + targeted tests (vitest) + `pnpm exec tsc --noEmit` clean.
2. `pnpm lint` 0 errors on changed files.
3. A short evidence file under `docs/v15/<agent>.md` with screenshots or
   measured results, and any integration notes for the orchestrator.
4. Report: files changed, tests added/passing, browser evidence, blockers,
   owner actions.
