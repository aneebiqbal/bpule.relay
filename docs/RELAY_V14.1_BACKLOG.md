# Relay V14.1 backlog — revenue conversion, opportunity recovery, production excellence

Baseline: production `9953d71cc8b9e55b8a87d1716a7b562771f016f9`; `main` `a6d01dbe`.
Integration branch `feat/relay-v14.1`. Eight isolated worktrees under `/tmp/v141/`.

## Workstreams
1. `feat/v141-recovery` — canonical opportunity-recovery projection over real inbound.
2. `feat/v141-meeting` — conversation-to-meeting next-action intelligence.
3. `feat/v141-identity` — recipient identity audit, correction proposals, `draftIdentity` in UI.
4. `feat/v141-upwork` — deterministic extraction fallback (P0), fit evidence, retrospective labels.
5. `feat/v141-outcomes` — idempotent outcome events, canonical funnel/cohorts.
6. `feat/v141-comms` — first-contact gate, reply priority, live-model benchmark.
7. `feat/v141-bd` — Today priority, lead-workspace verification, browser acceptance.
8. `feat/v141-ops` — PG16 PITR rehearsal, eval cron attribution, durable budget enforcement.

## Acceptance (must verify with authorized fixtures)
1. Direct meeting request → urgent Today action.
2. Expired meeting request → review, no fabricated scheduling.
3. Client-stated problem → evidence-backed opportunity assessment.
4. Requested channel recognized.
5. Incorrect company association corrected via authorized review.
6. Non-Latin/ambiguous names safe.
7. Upwork extraction succeeds via deterministic fallback when AI fails.
8. Applications preserve fit/qualification evidence.
9. Duplicate outcome submission idempotent.
10. Meeting/proposal/won distinct.
11. Relevant prospect gets an appropriate live-model draft.
12. Opt-out/closure protected.
13. Desktop + mobile workflows pass.
14. Scheduled jobs use durable budget enforcement.
15. PostgreSQL recovery rehearsed on PG16.

## Status
| # | Workstream | State | Evidence |
|---|---|---|---|
| 1 | recovery | in progress | `tests/v141-opportunity-recovery.test.ts` |
| 2 | meeting | in progress | `tests/v141-meeting-coordination.test.ts` |
| 3 | identity | in progress | `tests/v141-identity-audit.test.ts` |
| 4 | upwork | in progress | `tests/v141-upwork-extraction-fallback.test.ts` |
| 5 | outcomes | in progress | `tests/v141-outcome-idempotency.test.ts` |
| 6 | comms | in progress | `tests/v141-communication-targeting.test.ts` |
| 7 | bd | in progress | `tests/v141-today-priority.test.ts` |
| 8 | ops | in progress | `tests/v141-ops-budget-durable.test.ts` |
