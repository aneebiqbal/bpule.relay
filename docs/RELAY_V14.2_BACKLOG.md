# Relay V14.2 backlog — commercial execution, revenue tracking, production closure

Baseline: production `ab4bda1a1a7710a44f77e58f7181cdff4b4ca877`; `main` `37540a87`.
Integration branch `feat/relay-v14.2`. Eight isolated worktrees under `/tmp/v142/`.

## Ownership map (avoid editing another workstream's files)
| # | Workstream | Branch | Primary files |
|---|---|---|---|
| 1 | Opportunity execution lifecycle | `feat/v142-exec` | `src/lib/opportunities/execution.ts` (new), `src/app/api/opportunities/recovery/route.ts`, task dedupe |
| 2 | Opportunity dossiers | `feat/v142-dossiers` | `docs/v142/DOSSIERS.md`, `scripts/qa/v142-dossier-dryrun.mjs` |
| 3 | Commercial progression / revenue | `feat/v142-revenue` | `src/lib/sales/*`, `src/app/api/leads/[id]/*`, migrations |
| 4 | Upwork acquisition | `feat/v142-upwork` | `src/lib/upwork/*`, `src/app/api/upwork/*`, `scripts/upwork-*` |
| 5 | Communication / identity closure | `feat/v142-identity` | `src/lib/identity/*`, `src/lib/conversation/*`, `src/components/conversation/*` |
| 6 | BD daily execution | `feat/v142-bd` | `src/lib/daily-actions/*`, `src/lib/tasks/*`, `src/lib/rep-home/*`, `src/app/api/rep/today` |
| 7 | Management effectiveness | `feat/v142-intel` | `src/lib/executive/*`, `src/lib/admin/*`, `src/app/api/admin/*` |
| 8 | Production reliability | `feat/v142-ops` | `scripts/release/*`, `src/app/api/eval/*`, `docs` |

## Shared contracts
- New migrations MUST use a unique numeric prefix. V14.1 used
  `20261220000000` and `20261220010000`; start at `20261221000000` and
  increment. Duplicate prefixes make `scripts/apply-migrations.mjs` exit 1.
- Do not rebuild existing modules; extend them.
- No external messages, no real Upwork applications, no production restarts.
- Sanitize committed fixtures (initials + lead UUIDs only).

## Acceptance (isolated records)
1. Recovered opportunity appears in Today.
2. BD opens evidence-backed preparation.
3. Relevant draft generated.
4. Human reviews and records completion.
5. Outcome changes the next action.
6. Meeting proposed and scheduled.
7. Meeting completion recorded separately.
8. Proposal preparation and submission distinct.
9. Won contract records agreed value.
10. Collected revenue recorded separately.
11. Executive reporting reflects actual events.
12. Duplicate event submission idempotent.
13. Closed/declined protected.
14. Upwork extraction survives provider failure.
15. New application preserves fit evidence.
16. Composer identity gate blocks a wrong recipient greeting.
17. Manager and rep scopes isolated.
18. Desktop/mobile acceptance passes on the release candidate.

## Status
| # | Workstream | State |
|---|---|---|
| 1 | exec | in progress |
| 2 | dossiers | in progress |
| 3 | revenue | in progress |
| 4 | upwork | in progress |
| 5 | identity | in progress |
| 6 | bd | in progress |
| 7 | intel | in progress |
| 8 | ops | in progress |
