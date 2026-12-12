# Relay V17 — Production Experience & Operational Closure (shared contract)

Baseline: production `f72b8ced95e6886059d419705204d6d70158f532`, `main`
`04f246aa`. Integration branch `feat/relay-v17`. **No new major version, no new
dashboard, no new management architecture.** Prove usefulness through real daily
operations.

## Worktrees / branches

| WS | Agent | Worktree | Branch |
|---|---|---|---|
| 1 | prod | `/tmp/v17/prod` | `feat/v17-prod` |
| 2 | friction | `/tmp/v17/friction` | `feat/v17-friction` |
| 3 | accountability | `/tmp/v17/accountability` | `feat/v17-accountability` |
| 4 | backlog | `/tmp/v17/backlog` | `feat/v17-backlog` |

Commit often. Push when finished. **Do not merge into main** — the orchestrator
integrates and deploys.

## Hard rules

- Next.js **16.3.4**. Read `node_modules/next/dist/docs/` before app code.
- **Do not edit files owned by another agent.** Need a change there? Write it as
  an integration note with the exact file and edit.
- Reuse canonical services. No second store, no second authority.
- Preserve tenant isolation, role authorities, sender provenance,
  communication permission/suppression gates, historical attribution and
  completed-work history.
- **No production writes, no external sends, no real applications, no real
  employees.** Production checks are READ-ONLY. Write-path verification happens
  on the isolated staging clone.
- Production mutations (style-card remediation, Upwork backfill, PostgreSQL
  restart, PITR, Vercel) require explicit owner authorization — prepare, do not
  execute.
- Targeted tests + `pnpm exec tsc --noEmit` + `pnpm lint` + `pnpm build`.

## File ownership matrix

| WS | Owns |
|---|---|
| 1 prod | `scripts/qa/v17*`, `docs/v17/prod.md` |
| 2 friction | `src/components/team/**`, `src/app/(app)/team/**`, `src/app/api/team/**`, `src/lib/team/**`, `src/components/coverage/manage-people-dialog.tsx` |
| 3 accountability | `src/lib/rep-day/**`, `src/lib/tasks/**`, `src/lib/coverage/**`, `src/components/rep/**`, `src/components/v4/**`, `src/app/(app)/dashboard/page.tsx`, `src/app/api/tasks/**` |
| 4 backlog | `scripts/release/**`, `scripts/upwork-backfill-application-fit.ts`, `docs/RELAY_V17_BACKLOG.md`, `src/lib/ai/**`, `src/lib/ui/**`, `src/lib/supabase/**`, `next.config.ts` |

Shared read-only: `src/lib/auth/**`, `src/lib/org-clock/**`, `src/lib/db/**`,
`src/lib/targets/**`, `src/lib/prospect/**`.

## Cross-agent interfaces

- **friction → accountability**: the task composer and inline editors keep the
  canonical save endpoints. If friction changes a payload shape, state it.
- **accountability → friction**: any new Team/Today control accountability needs
  is an integration note, not a direct edit.
- **prod** consumes everything; it does not change app code.
- **backlog** reports code fixes needed in other owners' files as notes.

## Definition of done

1. Code + targeted tests; typecheck, lint, build green.
2. `docs/v17/<agent>.md` evidence.
3. Report: files changed, tests, browser evidence, blockers, owner actions.
