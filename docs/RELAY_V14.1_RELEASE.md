# Relay V14.1 — release notes

Release candidate: `feat/relay-v14.1` (`6a039e4b`). Baseline production
`9953d71cc8b9e55b8a87d1716a7b562771f016f9`. No new version number: this is a
commercial-effectiveness and correctness release.

## Why

V14 contained the sender-name defect (0 leaks in 51 post-deploy sends) but the
funnel still showed `509 connections → 164 accepted → 40 inbound → 19 replied →
1 positive commercial reply → 0 meetings/proposals/wins`. A read-only production
audit found the missed commercial signals and the machinery that dropped them.

## What shipped

**Opportunity recovery** (`src/lib/opportunities/recovery.ts`, read-only route,
`scripts/qa/v141-recovery-dryrun.mjs`)
- 12 signal classes over real inbound: meeting request, buying interest, stated
  problem, proposal/budget, technical requirement, referral, partnership,
  channel preference, unanswered question, promised action, overdue commitment.
- Each opportunity carries evidence, original event time, relevance, action,
  BD, permission, urgency and expiry. Declined/closed/opted-out leads emit no
  action. Real queue: 6 actions, 4 reviews (`docs/v141/RECOVERY_QUEUE.md`).

**Conversation-to-meeting intelligence** (`src/lib/relay/meeting-coordination.ts`)
- Direct meeting request → urgent `MEETING_COORDINATION` (priority 100).
- Relative/absolute dates, 12/24h, `noon`, named zones (`swedish` →
  `Europe/Stockholm`), `GMT/UTC±n`; an instant only when date **and** time are
  stated. A past proposed time becomes a review with no fabricated time.
- Disclosed business problem → `OPPORTUNITY_ASSESSMENT` / `ASSESS_OPPORTUNITY`.
- Requested channel is honoured; declines/deferrals/opt-outs stay silent.

**Identity integrity** (`src/lib/identity/audit.ts`, `correction.ts`)
- Stored-name classifier: person / company / email / handle / headline /
  sender-name / ambiguous; non-Latin scripts are ambiguous, never transliterated.
- Correction proposals for client denials, applied by a human; applying one
  invalidates research, score, memory and cached draft.
- `draftIdentity` warning in the Conversation UI with send blocked.
- **Closed the F2 bypass**: the Overview "Log Sent" route now runs the same
  recipient-identity gate as the Conversation send path.

**Upwork extraction (P0)** (`src/lib/upwork-v2.ts`)
- Real failure mix: 13 aborts (8s timeout), 9 rate limits, 1 `json_validate_failed`.
- Deterministic fallback (`buildDeterministicJob`) on any provider failure;
  `degraded: true`, `stage: 'deterministic-fallback'`, facts never invented.
- Bounded retry, 4096-token / 15s budget, provider-valid schema.
- Application qualification evidence persisted (`fit_score`, `fit_reason`,
  `risks`, `profile_match`); retrospective backfill labels historical rows.

**Outcome integrity** (`src/lib/sales/outcome-events.ts`, `funnel.ts`)
- `outcomes.event_key` + partial unique index: a double submit of one reply on
  one day is a no-op; a later day is a new event. Historical rows preserved.
- Meeting ≠ win: `meeting_booked` leaves lead status alone and emits
  `MEETING_BOOKED`; only the outcome route emits `CLIENT_WON`.
- Canonical funnel with distinct counts, one cohort, and `missingTracking`
  separating "not tracked" from a real zero.

**Communication effectiveness** (`src/lib/ai/draft-stream.ts`, `conversation-engine.ts`)
- `streamDraft` now gates on the canonical `ContactDecision`: `SKIP`,
  `NO_ACTION`, `CLOSE` and `NO_CREDIBLE_REASON` spend 0 ms / 0 tokens.
- Reply priority: a direct question outranks an objection keyword; a stated
  problem earns evidence-backed value; a `cost` mention is no longer misread as
  a rate request.

**BD experience** (`src/lib/daily-actions/*`)
- Explicit commercial rank: coverage blocker → live reply → overdue commitment →
  meeting coordination → commitments → qualified opportunities → follow-ups →
  Upwork → coaching. Every action shows why it matters.
- Lead Conversation header states the sending identity.

**Operations** (`scripts/release/v141-pitr-rehearse.sh`, `docs/RELAY_V141_PITR_RUNBOOK.md`)
- Real PostgreSQL 16.16 PITR rehearsal: base backup → targeted replay →
  recovery to the target time (`A1 A2 A3`, `pg_is_in_recovery=f`).
- Eval cron disabled by default (opt-in with a real org), durable budget
  threaded through eval/scheduler paths.

## Tests
87 V14.1 tests across 9 files; typecheck clean; ESLint 0 errors on changed files.

## Deployed

Production `ab4bda1a1a7710a44f77e58f7181cdff4b4ca877` (`/api/deploy-status=live`).
Deploy run `48641035021`: `v13-preflight: OK`, `applied=2 skipped=257 failed=0`,
`missingMigrations: []`, `identityOrPermissionFalsePositives: 0`.

Live smoke: login 200; `/dashboard`, `/api/admin/health`, `/api/knowledge`,
`/api/me/status`, `/api/eval/communication`, `/api/opportunities/recovery` 200.
The recovery route returns the real 10-entry queue (6 actions, 4 reviews).
A live `/api/upwork/extract` call returned a full structured job with
`degraded: false` (the schema fix works in production).

Full suite: **7592 passed, 0 failed** (560 files). Lint: 0 errors.

## Owner actions
1. Apply migrations before the new apply/outcome routes (`applied` by the deploy).
2. Run `scripts/upwork-backfill-application-fit.ts --apply` for historical fit.
3. Apply the 5 contaminated style cards (`v134-identity-remediation.mjs --apply`).
4. Approve the one PostgreSQL restart for `archive_mode=on` + offsite target.
5. Set `RELAY_EVAL_ORGANIZATION_ID` only if the eval cron should run.
6. Confirm the production service role is `relay_service`.
