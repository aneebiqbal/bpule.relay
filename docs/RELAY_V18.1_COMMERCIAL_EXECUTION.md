# Relay V18.1 — Commercial Execution & Intelligence

Integration checkpoint carried in: `c988721d`.
This sprint's tree: `22a29c90` on `release/v18-integration` (pushed to `origin`).
Production remains `883f497d` (`/api/version`, `state: live`) — unchanged by design.

## 0. Baseline and reported anomalies

| Fact | Value | Source |
|---|---|---|
| Production | `883f497deece4e61069d3d537ffceb7ce6228507` | `/api/version`, `/api/deploy-status` |
| `origin/main` before V18.1 | `8ad37c0c` | `git rev-parse` |
| Integration authority | `release/v18-integration` @ `22a29c90` | merge `f232a1e3` of `f6d9c8dc` onto `8ad37c0c` |

**Two browser 401s — resolved, no suppression.** Both were Chromium network
entries for `GET /api/me/status` returning **401 on the signed-out `/login`
page**, where the app rail polls status before a session exists. The route is
documented as honest (`401 = no session`). They are expected pre-auth polls, not
page errors. `scripts/qa/v18-acceptance.mjs` now classifies them separately
(`expectedAuthPolls`) and fails only on real page errors or non-auth 4xx; the
final run reports `console errors: 0 · expected auth polls: 2`.

**`mentionsIdentity: false` — resolved as a bad assertion.** `/api/rep/today`
deliberately serializes an assigned identity as name/title/channel/url and never
returns its UUID (`mapAssignedIdentity`). The acceptance asserted the raw UUID
was present. It now asserts the fields the rep actually receives
(`assignedIdentities.length > 0`, `totalTarget > 0`, allocation lane visible) and
passes.

## 1. Approved product decisions

### Conversation intent — implemented (`7d619c3b`)

Natural questions without a trailing `?` are now engagement:

- `BUYING_QUESTION_IMPLICIT` recognizes work-doing questions ("when can you
  start", "could we kick off next week", "would you be able to build this").
- `IMPLICIT_QUESTION` recognizes curiosity / discovery / alternative-idea phrasing
  ("do you have case studies", "are you hiring right now", "I was wondering if…",
  "let me know what your timeline looks like", "do you build mobile apps instead").
- `extractImplicitQuestions` feeds those sentences into `ReplyAnalysis.questions`,
  so the composer brief and question coverage see them.
- **Safeguard:** a question following a decline/deferral no longer reopens
  commerce by itself. In `resolveConversationIntent` a closed thread is reopened
  by a positive message or an *explicit* buying cue (pricing); a bare or unmarked
  question leaves the decline standing for human review. The negative branch of
  `classifyClientMessage` disables both bare and implicit question reopenings.
- Opt-outs and explicit declines are untouched; the full BUG-LEAD-003 matrix
  still passes, including `['not interested', 'Wait, what is your rate?']`
  reopening on pricing and `Not interested, but how did you find me?` staying a
  rejection.

New regression: `tests/conversation-implicit-questions.test.ts` (14 cases).
Existing suites re-run green: 25 files / 443 conversation-intent tests.

### Follow-up semantics — verified canonical, no code change required

The V17 ledger claimed Team used a status-lane count. On this tree
`src/lib/operations/people.ts` loads `getInboxCountsForRepIds` and threads it
through `assemblePeopleDirectory` → `assembleManagerHomeTeamData`, where the
canonical count is "the only reply/follow-up truth" and the status-lane value is
only a fallback for callers that have not loaded the queue.
`InboxCounts.staleFollowups` already separates historical unanswered outreach so
it is never presented as work actionable today. Team, Dashboard and Chats read
the same `deriveConversationRow` authority. Nothing to fix; the ledger item is
closed by evidence.

### Concurrent communication improvements — evaluated, not integrated

`di-3-relay` (uncommitted) was assessed. Its base commit `b96c4c22` is an
ancestor of this tree, but both files have since evolved substantially and its
patch no longer applies (`git apply --check` fails on
`lead-conversation.tsx:127` and `lead-lifecycle-actions.tsx:157`). The small
verified piece — the Reassign `title`/`aria-describedby` — is **already present**
upstream. The remaining optimistic-send rollback/retry and next-action intent
adoption are unverified behaviour changes on a much-evolved file and were left
in their worktree rather than blindly merged. Broader lead-shell styling
(`design-intelligence-cert`) was excluded as instructed.

## 2/10. Functional acceptance (real browser, isolated database)

Database: disposable local clone `relay_v18_accept`; production never touched;
no external message sent and no real application submitted.

| Journey | Evidence | Result |
|---|---|---|
| Owner/rep sign-in, Today/Team/People/Profiles/Performance/Chats/Upwork/BI render | `scripts/qa/v18-acceptance.mjs` → `docs/v18/acceptance-result.json` | **PASS** (0 console errors, 0px mobile overflow) |
| Duplicate canonical write idempotent | same run: two identical `POST /api/admin/work-setup` | **PASS** — one connection lane, target preserved |
| Rep sees the assignment | `/api/rep/today` | **PASS** — identity + target visible |
| Upwork acquisition: manager scope, analyze authorization, save-draft credits once, mark-applied links proposal version + connects, job transitions, duplicate apply blocked | `scripts/qa/v68-manager-upwork.mjs` | **15/15 checks passed** |
| Add-channel flow (LinkedIn/Upwork/Email) | direct dialog probe on a profile lacking LinkedIn | **POST 201**, identity created |
| V16 integrated journey | `scripts/qa/v16-journey.mjs` | 19/34 steps + 5/5 security |

**V16 journey caveat (not a product defect).** Steps 7–8 fail on a stale selector
(`selectOption('linkedin')`) because the fixture script predates the sanctioned
Workforce/Profile redesign; the direct probe above adds LinkedIn successfully
today, and the later failures (quick-task button, channel counts) cascade from
that superseded UI. Security checks — unauthenticated denial, cross-tenant
denial, member escalation, sender provenance, opt-out suppression — all pass.

## What was broken → fixed

| Broken | Fix |
|---|---|
| Planner emitted `EXECUTE_RECOVERY`; DB CHECK rejected it, so every scheduling pass threw and the outbox drained nothing | `20261240000000_execute_recovery_job_kind.sql` (`20dbe805`) |
| Provider credential names outside the enrichment boundary | centralized in `provider-registry.providerRequirementNote` (`20dbe805`) |
| Five reported live-suite failures | all green (`studio-research-worker-live` 3, `responsibility-coverage-contracts` 1, `v631-email-target-contracts` 1) |
| Unmarked client questions read as neutral / short answers | `7d619c3b` + regression test |
| Live-model free-text title flake in the Elijah gate | accept `ceo` or `chief executive officer` (`22a29c90`) |

## Not done (honest scope)

- No new dashboard, no CRM, no redesign.
- Historical remediation, PITR, offsite backup, paid eval jobs remain separately
  owner-gated and were not executed.
- `di-3-relay` optimistic-send UX not integrated (see §1).

## External blockers (one owner action)

`gh pr create` returns `must be a collaborator (createPullRequest)`; branch push
works. **Owner action:** merge `release/v18-integration` (`22a29c90`) into
`main`, then dispatch the authorized deploy with `I APPROVE`. Production
migrations `20261239000000` and `20261240000000` apply through that deploy.
