# Relay V16 — Final Simplicity Closure (shared contract, read this first)

Baseline: production and `main` = `ce17df794d1d8d64bc4cac0557eb646a42015749`
(V15, live). Integration branch `feat/relay-v16`. **No new major version, no
speculative features.** Simplicity is the release criterion.

## Worktrees / branches

| WS | Agent | Worktree | Branch |
|---|---|---|---|
| 1 | team | `/tmp/v16/team` | `feat/v16-team` |
| 2 | schedule | `/tmp/v16/schedule` | `feat/v16-schedule` |
| 3 | active | `/tmp/v16/active` | `feat/v16-active` |
| 4 | ceo | `/tmp/v16/ceo` | `feat/v16-ceo` |
| 5 | bugs | `/tmp/v16/bugs` | `feat/v16-bugs` |
| 6 | release | `/tmp/v16/release` | `feat/v16-release` |

Commit often. Push your branch to `origin` when you finish. **Do not merge into
`feat/relay-v16` yourself** — the orchestrator integrates.

## Hard rules

- Next.js **16.3.4**. Read `node_modules/next/dist/docs/` before writing app
  code. Heed deprecation notices.
- **Do not edit files owned by another agent** (matrix below). If you need a
  change in someone else's file, put it in your report as an integration note
  with the exact file and change.
- Reuse canonical services. No parallel management system, no second task
  store, no second profile store, no second target authority.
- New tables only when existing storage genuinely cannot represent the
  requirement; migration prefix must be a **unique** `YYYYMMDDHHMMSS_` (the
  applier exits 1 on collision). Use `20261225000000_v16_*` or later.
- Preserve tenant isolation, role authorities, sender provenance,
  communication permission/suppression gates, historical attribution, and
  completed-work history.
- No external sends, no real Upwork applications, no production writes.
- Targeted regressions only. `pnpm exec tsc --noEmit` and `pnpm build` must
  pass. `pnpm lint` 0 errors on changed files.
- Do not delete working functionality or historical records.
- `/tmp` may be wiped between sessions; push your branch.

## File ownership matrix

| WS | Owns (only these) |
|---|---|
| 1 team | `src/components/team/**` except `team-follow-up.tsx`; `src/app/(app)/team/**`; `src/app/api/team/**` except `assignments/**`; `src/lib/team/**` except `load-manager-home.ts`, `manager-overview.ts` |
| 2 schedule | `src/lib/targets/**`; `src/lib/operations/work-setup-write.ts`; `src/app/api/admin/work-setup/**`; `src/lib/execution/accountability.ts`; `supabase/migrations/20261225000000_v16_*`; `src/lib/tasks/template-copy.ts` (new); `src/app/api/tasks/templates/**` |
| 3 active | `src/lib/rep-day/**`; `src/lib/coverage/**`; `src/lib/tasks/assigned-tasks.ts`; `src/lib/tasks/assignment.ts`; `src/lib/tasks/transfer.ts` (new); `src/app/api/team/assignments/**`; `src/components/rep/**`; `src/app/(app)/rep/**` |
| 4 ceo | `src/components/v4/v4-manager-home.tsx`; `src/lib/team/load-manager-home.ts`; `src/lib/team/manager-overview.ts`; `src/components/team/team-follow-up.tsx`; `src/lib/operations/followups.ts`; `src/app/(app)/dashboard/page.tsx`; `scripts/qa/v16-usability.mjs` (new) |
| 5 bugs | `src/lib/prospect/**`; `src/lib/intelligence-v2/**`; `src/lib/intelligence-v3/**`; `src/lib/research/**`; `src/lib/upwork/**`; `src/app/api/prospect/**`; `src/app/(app)/upwork/**`; `src/components/lead-workspace-simple.tsx`; `src/components/conversation/**`; `src/lib/ui/notify.ts`; `src/lib/sse/client.ts`; `scripts/qa/v16-bug-verify.mjs` (new) |
| 6 release | `scripts/qa/**` except `v16-usability.mjs`/`v16-bug-verify.mjs`; `docs/RELAY_V16_RELEASE.md`; `docs/v16/acceptance-map.md`; `src/lib/supabase/service-allowlist.ts`; `scripts/release/**` |

Shared read-only: `src/lib/auth/**`, `src/lib/operations/page-context.ts`,
`src/lib/operations/scope.ts`, `src/lib/org-clock/**`, `src/lib/db/**`,
`src/lib/tasks/types.ts`, `src/lib/tasks/load-unified-tasks.ts`.

Each agent writes its own evidence to `docs/v16/<agent>.md` (except release,
which owns `docs/v16/acceptance-map.md`).

## Cross-agent interfaces (agreed before coding)

- **Schedule → Team/Rep**: `POST /api/admin/work-setup` gains an optional
  `overrides: TargetOverride[]` field. `TargetOverride` is already defined in
  `src/lib/targets/schedule.ts` and is the contract. Persist it; return the
  stored overrides from the GET payload. `resolveLaneSchedule` already
  implements precedence.
- **Active → Team**: `src/lib/coverage/access.ts` exports
  `listActiveAssignableReps(client, orgId)` and `isActiveRep(row)`. Team's
  pickers and roster call it. Inactive reps never appear as assignable.
- **Active → Team**: `POST /api/team/assignments/transfer` body
  `{ fromRepId, toRepId, businessDate?, preview?: boolean, taskIds?: string[] }`
  returns `{ preview: { tasks: …, count }, transferred: … }`. Team renders the
  preview then confirms.
- **Schedule → Team**: `POST /api/tasks/templates/[id]/copy` body
  `{ targetProfileId }` copies a channel task template to another profile.
- **CEO → Team**: CEO measures `/team`; it does not change Team files except
  through an integration note.

## Definition of done (per agent)

1. Code + targeted vitest tests; `pnpm exec tsc --noEmit` clean; `pnpm lint`
   0 errors on changed files; `pnpm build` green.
2. `docs/v16/<agent>.md` with measured results and integration notes.
3. Report: files changed, tests, evidence, blockers, owner actions.

## Final report (orchestrator)

Max 300 words: production SHA; fragmentation eliminated; persisted scheduling;
inactive/backup behavior; per-workflow before/after clicks and times; five bug
results; all 27 acceptance requirements; desktop/mobile screenshots; blockers.
