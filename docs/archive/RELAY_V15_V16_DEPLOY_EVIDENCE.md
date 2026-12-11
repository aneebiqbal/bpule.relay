# Relay V15/V16 — historical deploy evidence (archived)

Archived 2026-12-12. These are the deploy-status statements removed from the
active release docs because they contradicted the live `/api/version.sha` tip.
They are preserved here, verbatim, as historical evidence. They are **not**
current production state.

Live tip at archive time: `/api/version.sha` =
`f8360b105ac8806b0bdc1e7117d9ef372c01517e` (`/api/deploy-status` `state: live`,
verified 2026-12-12).

## From `docs/RELAY_V15_RELEASE.md` (removed)

> Baseline production `b44a932c`, `main` `426522cb`. Integration branch
> `feat/relay-v15`. No new version number. **Simplicity is the acceptance
> criterion.**
>
> Release candidate: `deeb2a2a7ab655ba956db46c57a3aa0d18069d7e` (`feat/relay-v15`).
> Integrated + verified release: `2d34ecda9edc1e2364600b92f9dd6d06ae8a9fd8` (V15
> fixes; `main` carries the release evidence on top).

## Deployed

Production `deeb2a2a7ab655ba956db46c57a3aa0d18069d7e` (`/api/deploy-status=live`).
Deploy run `48763863663`: `v13-preflight: OK`, `applied=3 skipped=261 failed=0`,
`missingMigrations: []`.

Live smoke: login 200; `/dashboard`, `/team`, `/api/admin/health`, `/api/knowledge`,
`/api/me/status`, `/api/eval/communication`, `/api/opportunities/recovery`,
`/api/tasks` 200; `identityOrPermissionFalsePositives: 0`. Production nav is
Today / Team / Sales / Projects / Studio, and `/team` renders the Team workspace
(People / Profiles / Work).

### Integrated release (2026-12-11)

V15 was integrated and verified at code release
`2d34ecda9edc1e2364600b92f9dd6d06ae8a9fd8`, then deployed. `main` is the
canonical release authority; the live tip is reported by `/api/version.sha` and
`/api/deploy-status` (`state: live`). Deploy run `48785284361` (`I APPROVE`):
`v13-preflight: OK`, `applied=0 skipped=264 failed=0`, `relay` pm2 online,
scheduler timers listed.

Authenticated production smoke (`scripts/qa/v15-production-smoke.mjs`,
read-only): **22/22 checks** desktop 1440 + mobile 375 — login, `/dashboard`,
`/team`, `/api/admin/health`, `/api/tasks`, `/api/knowledge`,
`/api/eval/communication`, `/api/opportunities/recovery`, Team tabs, V15 nav, no
horizontal overflow. The only console error is the documented, intermittent
relative-time hydration warning (React #418), not a functional break.

## From `docs/RELAY_V16_RELEASE.md` (removed)

> Baseline: production and `main` = `ce17df794d1d8d64bc4cac0557eb646a42015749` (V15, live).
> Integration branch `feat/relay-v16`. **No new major version, no speculative
> features.** Simplicity is the release criterion.
>
> Production SHA: `f72b8ced95e6886059d419705204d6d70158f532` (`/api/deploy-status=live`)
> Release candidate SHA: `f72b8ced95e6886059d419705204d6d70158f532` (`main`)

Deploy run `48817109946`: `v13-preflight: OK`, `applied=1 skipped=264 failed=0`,
`missingMigrations: []`. Live smoke: login 200; `/dashboard`, `/team`,
`/api/admin/health`, `/api/knowledge`, `/api/me/status`,
`/api/eval/communication`, `/api/opportunities/recovery`, `/api/tasks` 200;
`identityOrPermissionFalsePositives: 0`; production nav is
Today / Team / Sales / Projects / Studio and `/team` renders People / Profiles /
Work with zero horizontal overflow.

## From `docs/RELAY_V16_RELEASE.md` — stale blocker (removed)

> - The V16 journey is written and syntax-checked but has not been run against
>   the integrated build (no V16 code was committed in any worktree when this
>   was written). Steps 28–31 target the agreed contract surfaces.

Superseded: the integrated journey ran **34/34 steps, 5/5 security checks**
(`qa-artifacts/v16/journey-2026-12-11T20-11-33-620Z/`).
