# Upwork Revenue OS — mission report

Branch: `mission/upwork-revenue-os` (isolated worktree `/private/tmp/upwork-revenue-os`).
The core OS was merged to `main` in `2880fb9b`; this branch carries the completion
pass on top and is merged with current `main` (`4af44e11`) so the pull request
contains only the completion work. The pushed branch tip is the final SHA
(`git rev-parse origin/mission/upwork-revenue-os`).

## What shipped

**Engines (`src/lib/upwork-os/`)** — pure, deterministic, no model call:
`freshness`, `identity`, `matching` (two-stage org-wide, three independent
concepts, keyword-only detection), `quality`, `market`, `connects`,
`action-queue`, `dossier`, `playbook`.

**Surfaces** — Today action queue, Opportunities, Applications, Conversations,
Profiles + dossier/optimization/versions, Insights, Library, Admin, capture
(`/upwork/new`), three-pane Proposal Studio, interview & closing workspace.

**Additive migrations** — `20261226000000_upwork_revenue_os.sql` (10
`upwork_os_*` tables, organization RLS, no existing table altered),
`20261227000000_upwork_revenue_os_completion.sql` (internal Connects budgets +
`upwork_os_submission_profiles`, tying a confirmed submission to the exact
profile variant used), and
`20261228000000_upwork_applications_update_policy.sql` (the missing
`upwork_applications` UPDATE policy — without it the canonical PATCH route's
client-reply/interview/won/lost timestamps were silently dropped by RLS).

## Verification (this branch)

- `pnpm exec tsc --noEmit` — clean.
- Upwork unit/contract suite — 326 tests pass, including the named defects:
  a DevOps profile is not presented as a fractional CTO (`keywordOnly`, not
  `apply`), job attractiveness stays separate from profile suitability, and
  Connects are counted only from confirmed submissions.
- Browser acceptance against the isolated database (`relay_upwork_os`) and a
  production build on port 3210: **43/43 checks pass**. No real Upwork
  application or client message was sent.
- Evidence and screenshots: `artifacts/upwork-revenue-os/` (gitignored), run
  with `node artifacts/upwork-revenue-os/acceptance.mjs`.

Platform behaviour is grounded in `docs/upwork-platform-sources.md`, which
separates documented Upwork Help behaviour from Relay commercial hypotheses.

## Honest deferrals

- Project Catalog content preparation and agency-proposal mode.
- File-upload capture (URL, pasted description/page and client context only).
- Referral accept/decline is a service capability without a dedicated UI;
  referrals are created and queued today.
- Connects budgets are recorded and warned on, never enforced by spending.
- Outcome recording is separate from the canonical job lifecycle state.

## Isolation

Dedicated worktree and branch; disposable database `relay_upwork_os`; mission
port 3210; fixtures under `artifacts/upwork-revenue-os/fixtures/`. The shared
development databases were never reset.
