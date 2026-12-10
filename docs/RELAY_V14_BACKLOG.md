# Relay V14 — Real-world sales intelligence & commercial effectiveness

Branch: `feat/relay-v14` (from `origin/main` `f8aadb8f`).
Production baseline: `7c471eb64721cf8b68e6a42233361409481d418c` (`/api/deploy-status=live`).

This is a working backlog, not a feature version. The objective is measurable
improvement in how Relay helps Breakthrough Pulse build relationships and win
customers. Every workstream must end in either a shipped fix, a measured result,
or an explicit owner action — not a report.

## Shared contract (all agents)

- Read-only on production data unless a workstream explicitly says otherwise.
  Production DB is reachable only through the authorized `Relay DB Diagnostic`
  workflow; never exfiltrate raw PII into the repo or into an unauthorized model.
- Reuse existing architecture: canonical composer, communication brief, identity
  guard (`src/lib/identity/greeting.ts`), grounding, durable budgets
  (`src/lib/ai/budget.ts`), `messages`/`conversation_states`/`leads` tables.
- No new dependency for a few lines. No new dashboard, no new design system.
- Every non-trivial new branch/loop gets one targeted test. No artificial
  test-count goals, no full-suite runs.
- Deploy only through the authorized `Deploy Relay` workflow, and only with an
  explicit owner `I APPROVE` for the exact SHA.
- Private production records stay redacted in anything committed.

## Workstreams

1. **Production communication audit** — 661 outbound messages + authorized
   conversation context; historical vs current; sent vs generated vs edited;
   Okba/Vlad/Ahmed/Boyko/Erika in depth; recurring defects; missed opportunities.
2. **Identity integrity & historical remediation** — 7 other-name greetings;
   stored recipient identities vs profile evidence; sender-name-as-recipient;
   current style cards; draft handling; evidence-only repair with rollback;
   investigate the 3/5 identity ratings; verify all writers use the guard.
3. **Senior sales strategy & opportunity intelligence** — classify real
   prospects (buyer / service customer / peer / partner / product / referral /
   competitor / poor fit / closed); evidence-based relationship engine; one best
   next action or none; never manufacture opportunities or circumvent refusals.
4. **Communication effectiveness** — real generation within approved budgets;
   natural first messages, useful observations, short replies, authenticity
   objections, credible value, meeting requests, declines; diversity checks;
   measure editing effort; honest about AI use.
5. **Commercial funnel & BD productivity** — canonical activity/outcome records;
   real denominators; missing event vs zero; segment by profile/source/objective/
   stage/product/date; attribute wins only with evidence; bottleneck findings.
6. **Upwork & product marketing** — qualification, profile selection, portfolio
   evidence, proposals, screening, replies, interview prep, outcomes; product
   selection, personal vs commercial mode, grounded claims, revision/archive.
7. **Production usability & continuous learning** — authenticated browser
   sessions; Today queue, prep, identity visibility, evidence, next actions,
   editing, feedback flagging, manager review, coaching, product selection,
   outcome recording; correction improves future drafts semantically and stays
   scoped; desktop + mobile; measure clicks/prep time.
8. **Operational reliability & recovery** — PITR on PostgreSQL 16, offsite
   encrypted destination, disk/WAL measurement, retention + alerts, isolated
   production-compatible restore rehearsal, realistic RPO/RTO, authorized
   restart procedure, eval-cron org attribution, budget enforcement audit,
   expired holds/retry/partial usage/reconciliation, Vercel detach when authorized.

## Acceptance (mandatory demonstrations)

Fresh generation on representative identity conditions; contaminated preference
handling; ambiguous recipient; research-backed first message; AI-authenticity
answer; short answers + humor; technical peer vs buyer; declines/closure;
relevant product recommendation; grounded Upwork proposal; human correction →
manager approval → improved future draft; outcome → management reporting;
scheduled AI workflow → durable budget; backup → verified restore; authenticated
desktop + mobile workflows. No external sends, no real job applications.

## Integration log

- **V14.1 Today priority + lead-workspace identity** — `src/lib/daily-actions/{types,project,v9-queue}.ts`,
  `src/lib/tasks/task-priority-policy.ts`, `src/components/lead-workspace-async.tsx`,
  `src/components/conversation/lead-conversation.tsx`; test `tests/v141-today-priority.test.ts`
  (6 passed) plus the existing daily-action/unified-task/v102 suites (66 passed); `tsc --noEmit` clean.
  Today now ranks meeting coordination → client questions/interest → outstanding commitments →
  qualified opportunities → relevant follow-ups → Upwork applications → coaching → other work
  (urgency still outranks it, so a live reply is never buried), and every row keeps its concrete
  reason. An assigned Call maps to MEETING so meeting coordination is reachable. The lead
  Conversation tab now states the sending identity (or "No sending profile"), matching the Inbox.
  Browser: Playwright + Chromium available; authenticated desktop→mobile smoke against
  `https://relay.bpulse.dev` as `madiha@scout.dev` (read-only, no sends) passed — Do this next
  rendered with reasons, lead Conversation opened, 390px viewport had no horizontal overflow, zero
  page errors. Prep-time tooling: none; the lead workspace reports `generationMs`. Manual method:
  DOM click capture + wall clock on Today→lead→conversation — 1 click, lead open 40ms. Run the
  same pass on staging/local before release; production still runs the pre-change build.

