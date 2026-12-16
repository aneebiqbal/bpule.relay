# Upwork Revenue OS — mission report

Branch: `mission/upwork-revenue-os` (isolated worktree `/private/tmp/upwork-revenue-os`).
Base: `main` at `2d331f7e`. The core OS was merged to `main` in `2880fb9b`; this
branch carries the completion pass on top.

## What shipped

**Engines (`src/lib/upwork-os/`)** — pure, deterministic, no model call:
`freshness`, `identity`, `matching` (two-stage org-wide, three independent
concepts, keyword-only detection), `quality`, `market`, `connects`,
`action-queue`, `dossier`, `playbook`.

**Surfaces** — Today action queue, Opportunities, Applications, Conversations,
Profiles + dossier/optimization/versions, Insights, Library, Admin, capture
(`/upwork/new`), three-pane Proposal Studio, interview & closing workspace.

**Additive migrations** — `20261226000000_upwork_revenue_os.sql` (10
`upwork_os_*` tables, organization RLS, no existing table altered) and
`20261227000000_upwork_revenue_os_completion.sql` (internal Connects budgets +
`upwork_os_submission_profiles`, tying a confirmed submission to the exact
profile variant used).

## Verification (this branch)

- `pnpm exec tsc --noEmit` — clean.
- Upwork unit/contract suite — 326 tests pass, including the named defects:
  a DevOps profile is not presented as a fractional CTO (`keywordOnly`, not
  `apply`), job attractiveness stays separate from profile suitability, and
  Connects are counted only from confirmed submissions.
- Browser acceptance against the isolated database (`relay_upwork_os`) and a
  production build on port 3210: **42/42 checks pass**. No real Upwork
  application or client message was sent.
- Evidence and screenshots: `artifacts/upwork-revenue-os/` (gitignored), run
  with `node artifacts/upwork-revenue-os/acceptance.mjs`.

## Honest deferrals

- Project Catalog content preparation and agency-proposal mode.
- File-upload capture (URL, pasted description/page and client context only).
- Automated multi-variant generation (an approach selector, alternative
  approach and version history exist).
- Referral accept/decline is a service capability without a dedicated UI;
  referrals are created and queued today.
- Outcome recording is separate from the canonical job lifecycle state.

## Isolation

Dedicated worktree and branch; disposable database `relay_upwork_os`; mission
port 3210; fixtures under `artifacts/upwork-revenue-os/fixtures/`. The shared
development databases were never reset.
