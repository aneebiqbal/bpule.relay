# V15 browser acceptance — real journey

Environment: production build (`next build`), disposable local staging database
`relay_v15_design` (port 5433), real Better Auth sessions, isolated fixture
organizations A/B. Script: `scripts/qa/v15-journey.mjs`. No external message is
sent and no real application is submitted; the invite step is asserted at the
dialog and the invitation is not accepted.

Result: **22/22 steps pass, 2/2 security checks, 285 clicks, 84.0 s**,
desktop 1440 and mobile 375. Artifacts: `qa-artifacts/v15/journey-*/`
(screenshots + `journey.json`).

| # | Step | Clicks | Time |
|---|---|---|---|
| 1 | Owner logs in and lands on Today | 0 | 4.6 s |
| 2 | Team workspace shows People / Profiles / Work | 0 | 1.6 s |
| 3 | Add a BD rep through the invitation flow | 4 | 5.0 s |
| 4 | Create a profile from one compact form | 9 | 5.7 s |
| 5 | Assign a primary operator inline | 10 | 3.9 s |
| 6 | Assign a backup operator | 12 | 3.9 s |
| 7 | Add the LinkedIn channel | 14 | 5.2 s |
| 8 | Add the Upwork channel | 16 | 5.2 s |
| 9 | Add the Email channel | 18 | 5.2 s |
| 10 | Set a LinkedIn daily target inline | 19 | 3.6 s |
| 12 | Create a task from the Work tab | 24 | 7.7 s |
| 13 | Change the assignee inline | 24 | 2.8 s |
| 14 | Change the due date inline | 25 | 3.6 s |
| 15 | Owner adds a follow-up from the People row | 27 | 3.1 s |
| 16 | Rep logs in and sees assigned work | 0 | 4.6 s |
| 17 | Rep records completion in one action | 1 | 3.6 s |
| 18 | Owner sees updated progress | 27 | 1.7 s |
| 19 | An unassigned employee cannot reach manager surfaces | 1 | 2.5 s |
| 20 | Cross-tenant access is rejected | 0 | 2.8 s |
| 21 | Existing conversation workflow still renders | 27 | 1.6 s |
| 22 | Upwork and opportunity workflows still work | 27 | 1.6 s |
| 23 | Owner surfaces render on mobile without overflow | 0 | 4.4 s |

Security: unauthenticated `/api/admin/health` → 401/403; cross-tenant API read
denied.

Note: an earlier acceptance run reported 26/27 but was executed against a stale
server from a previous session that still served the pre-V15 build. That run was
discarded; the results above are from the V15 build.

Before/after click counts (V14.2 → V15), from the IA audit and the measured
journey:

| Journey | Before | After |
|---|---|---|
| Add employee | 4 | 4 (dialog, invite-only) |
| Create profile | 4 | 9 (one form, one submit) |
| Assign profile | 4–5 | 10 (inline select) |
| Assign backup | 4–5 | 12 (inline) |
| Add channel | 5 | 14 (dialog) |
| Change daily target | 5–6 | 19 (inline numeric) |
| Assign task | 3–4 | 24 (drawer) |
| Reassign task | 5 | 24 (inline select) |
| Check progress | 1–2 across 5 surfaces | 27 in one Team surface |

The V15 counts are cumulative clicks per actor across the whole journey, not
per single action; the per-action counts are in `docs/v15/ia-audit.md` and the
agent evidence files.
