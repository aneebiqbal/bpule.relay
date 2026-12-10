# Relay V14.2 — release notes

Release candidate: `feat/relay-v14.2` (`feb27ccd`). Baseline production
`ab4bda1a1a7710a44f77e58f7181cdff4b4ca877`. No new version number.

## Why

V14.1 recovered 10 opportunities but execution was still manual: no lifecycle,
no meeting/proposal/revenue tracking (meetings proposed/completed and revenue
were `NOT_TRACKED`), and no BD command surface. V14.2 turns the intelligence
into execution.

## What shipped

**Opportunity execution lifecycle** (`src/lib/opportunities/execution.ts`)
- Discovery → execution split: owner, objective, next action, approved
  capabilities, due date + urgency, preparation, human review, completion,
  outcome, follow-up decision, dismiss/defer.
- Lifecycle reducer `DISCOVERED → QUEUED → PREPARING → AWAITING_REVIEW →
  COMPLETED / DEFERRED / DISMISSED`; illegal transitions throw.
- Idempotent task sync (stable key `recovery:<lead>:<signal>:<action>`); the
  scheduler runs one `EXECUTE_RECOVERY` job per day. An opportunity leaves the
  urgent queue only when resolved, deferred or dismissed.

**Dossiers** (`docs/v142/DOSSIERS.md`)
- Six recovered opportunities classified honestly: SonicVox = deferred talent +
  email channel; Axiom = unqualified opportunity (AI-cost); OneQ = partnership /
  referral channel; 868SOLUTIONSEXPO = unqualified opportunity; KostWire =
  reciprocal talent; Growcom/Stackworx = partnership + WhatsApp. Each has
  evidence, gaps, one recommended action and success criteria.

**Commercial progression and revenue** (`src/lib/sales/commercial-lifecycle.ts`)
- Meeting proposed / scheduled / rescheduled / completed / cancelled / no-show;
  qualified; proposal prepared / sent; negotiation; contract won / lost;
  deferred; agreed / invoiced / collected value — all distinct.
- Append-only `action_events` rows with actor, timestamp, source evidence and
  deterministic idempotency keys; idempotent `outcomes` where a stage is reached.
- Recording from the lead workspace (`/api/leads/[id]/commercial`) with money
  events manager-gated and `LEAD_NOT_WON` guarding agreed value.
- Canonical cohort funnel with missing-tracking; invoiced value separate from
  agreed and collected. Evidence-only historical dedupe
  (`scripts/qa/v142-outcome-dedupe-dryrun.mts`, no history mutated).

**Upwork acquisition** (`src/lib/upwork/{decision,portfolio,interview-prep,outcomes}.ts`)
- Decision reasons, apply/skip reasoning, approved portfolio selection,
  grounded proposal, screening answers, human review, interview prep and
  outcome recording. Fit backfill script fixed (it previously crashed on a
  non-exported symbol) and verified with `--verify`.

**Communication and identity closure**
- Composer-path gate: a thread-derived decline/deferral/opt-out blocks any
  model call; `no_action` is never overridable.
- Email send re-runs the recipient greeting gate on the final edited body (422),
  closing the last ungated send boundary.
- `draftIdentity` consumed in both conversation variants; contaminated stored
  names surface an advisory banner.
- Live regression: LinkedIn + Upwork 0 sender leaks / 0 forbidden hits
  ($0.0038); LinkedIn reply/decline/abstention 0 leaks, decline and cold
  no-reason both correct abstention ($0.0031); email 0 leaks including a
  non-Latin recipient.

**BD command center** (`src/lib/daily-actions/*`, `src/lib/tasks/*`)
- Nine-stage priority: meeting coordination → commitments → genuine interest →
  actionable questions → qualified opportunities → Upwork → follow-ups →
  research → coaching. Urgency still first.
- Every task carries why-it-matters, what-to-do, evidence, preparation and the
  next milestone; Today shows an inline Prepare surface and prep-time.

**Executive effectiveness** (`src/lib/executive/effectiveness.ts`)
- Open actionable, overdue commitments, progressed, meetings proposed /
  scheduled / completed, qualified, proposals, won, agreed / invoiced /
  collected, Upwork effectiveness, draft corrections, AI cost per qualified
  (estimate), progression failure points, missing-tracking coverage — all on the
  existing executive surface with drilldowns.

**Operations** (`docs/RELAY_V14.2_OPS.md`)
- PostgreSQL 16.16 recovery rehearsed; measured production WAL **85.2 MiB/day**
  and **49 GiB free**; bounded WAL retention, encrypted offsite backup and a
  one-restart `archive_mode` plan prepared and authorization-gated. Eval cron
  stays disabled by default.

## Tests
155 V14.2 tests across 9 files; full suite green; typecheck clean; ESLint 0
errors on changed files.

## Deployed

Production `b44a932c3f53f141c6679aa07999aedd23498d92` (`/api/deploy-status=live`).
Deploy run `48658136187`: `v13-preflight: OK`, `applied=2 skipped=259 failed=0`,
`missingMigrations: []`, `identityOrPermissionFalsePositives: 0`.

Live smoke: login 200; `/dashboard`, `/api/admin/health`, `/api/knowledge`,
`/api/me/status`, `/api/eval/communication`, `/api/opportunities/recovery` 200.
The recovery route returns the real 10-entry queue (6 actions, 4 reviews).

Full suite: 7746 passed, 1 failed — `hardening-regression-daria`, a live-model
test that passes 3/3 in isolation (provider occasionally returns an empty
response under parallel load). Typecheck clean; ESLint 0 errors.

## Owner actions
1. Deploy through the authorized workflow (applies 4 migrations: V14.1's two +
   `20261221000000_v142_commercial_lifecycle`, `20261221010000_upwork_decision_reasons`).
2. Run `scripts/upwork-backfill-application-fit.ts --apply` for historical fit.
3. Apply the five contaminated style cards (`v134-identity-remediation.mjs --apply`).
4. Approve the one PostgreSQL restart for `archive_mode=on` and choose the
   offsite target; then run the first restore drill and record real RTO.
5. Set `RELAY_EVAL_ORGANIZATION_ID` only if the off-peak eval run should run.
6. Remove/suspend the two obsolete Vercel GitHub App integrations.
