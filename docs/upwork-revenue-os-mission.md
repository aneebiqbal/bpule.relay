# Upwork Revenue OS — mission report

Branch: `mission/upwork-revenue-os` (isolated worktree `/private/tmp/upwork-revenue-os`).
The core OS was merged to `main` in `2880fb9b`; this branch carries the completion
pass on top and is merged with current `main` (`153a4416`) so the pull request
contains only the completion work. The pushed branch tip is the final SHA
(`git rev-parse origin/mission/upwork-revenue-os`).

## What shipped

**Engines (`src/lib/upwork-os/`)** — pure, deterministic, no model call:
`freshness`, `identity`, `matching` (two-stage org-wide, three independent
concepts, keyword-only detection), `quality`, `market`, `connects`,
`action-queue`, `dossier`, `playbook`, `learning` (observed weaknesses from
confirmed submissions only), `catalog` (evidence-gated Project Catalog drafts).

**Surfaces** — Today action queue, Opportunities, Applications, Conversations,
Profiles + dossier/optimization/versions + performance by variant, Insights +
acquisition learning, Library, Admin + Connects controls, capture
(`/upwork/new`) with authorized document upload, three-pane Proposal Studio
with attribution, interview & closing workspace, Project Catalog workspace.

**Acquisition learning** — confirmed applications are analysed for recurring
weaknesses (generic openings, unsupported leadership claims, role gaps, length,
screening gaps). A missing reply is recorded as an observation, never a defect.
Findings become PROPOSED recommendations; a manager approves or dismisses them.
Approval of a writing finding records an advisory preference through the
canonical `communication_preferences` authority. No profile fact, title or
preference is ever rewritten silently.

**Additive migrations** — `20261226000000_upwork_revenue_os.sql` (10
`upwork_os_*` tables, organization RLS, no existing table altered),
`20261227000000_upwork_revenue_os_completion.sql` (internal Connects budgets +
`upwork_os_submission_profiles`),
`20261228000000_upwork_applications_update_policy.sql` (the missing
`upwork_applications` UPDATE policy — without it the canonical PATCH route's
client-reply/interview/won/lost timestamps were silently dropped by RLS),
`20261229000000_upwork_os_lifecycle_recovery.sql` (recovery audit),
`20261230000000_upwork_os_learning.sql`,
`20261231000000_upwork_os_submission_profile_approach.sql`,
`20261231120000_upwork_os_connects_budgets.sql`,
`20261232000000_upwork_os_catalog.sql`, and
`20261233000000_upwork_os_agency_attribution.sql`.

**Historical recovery** — `scripts/upwork-recover-lifecycle.mjs` is dry-run by
default. It recovers only timestamps with actual evidence (inbound client
messages, canonical action events, confirmed outcomes), records before-images in
`upwork_os_lifecycle_recovery`, and supports an exact `--rollback`. It never
invents a timestamp and never infers a contract from an interview. Production
`--apply` requires separate owner approval.

## Verification (this branch)

- `pnpm exec tsc --noEmit` — clean.
- Upwork unit/contract suite — 332 tests pass, including the named defects:
  a DevOps profile is not presented as a fractional CTO (`keywordOnly`, not
  `apply`), job attractiveness stays separate from profile suitability,
  Connects are counted only from confirmed submissions, recurring vs isolated
  learning findings, profile-version sample adequacy, and evidence-gated
  catalog recommendations.
- Browser acceptance against the isolated database (`relay_upwork_os`) and a
  production build on port 3210: **57/57 checks pass**. No real
  Upwork application or client message was sent.
- RLS certification: `scripts/upwork-certify-lifecycle-rls.mjs` proves the
  `upwork_applications` UPDATE policy allows a same-org rep, persists the value,
  and blocks a cross-tenant rep and an unknown auth user.
- Historical recovery dry-run: `artifacts/upwork-revenue-os/historical-recovery.json`.
- Evidence and screenshots: `artifacts/upwork-revenue-os/` (gitignored), run
  with `node artifacts/upwork-revenue-os/acceptance.mjs`.

Platform behaviour is grounded in `docs/upwork-platform-sources.md`, which
separates documented Upwork Help behaviour from Relay commercial hypotheses.

## Honest deferrals

- Screenshots have no OCR: they are accepted as evidence and flagged for human
  transcription. PDF/DOCX/text extraction is deterministic.
- Project Catalog drafts are internal; Relay never publishes to Upwork and the
  external apply date is recorded only by a human.
- Agency attribution records a legitimate authorized workflow; the submission
  stays human-operated and Relay never impersonates a freelancer or shares an
  account.
- Connects budgets and exceptions are internal accounting; Relay never buys
  Connects, boosts proposals or blocks external Upwork spend.
- Referral accept/decline is a service capability without a dedicated UI;
  referrals are created and queued today.
- Outcome recording is separate from the canonical job lifecycle state.

## Release status

- Final code commit: `468dde29` (branch `mission/upwork-revenue-os`).
- The branch is merged with current `main` and pushed. The checkout token is not
  a GitHub collaborator, so the owner must open the PR from the comparison URL:
  `https://github.com/aneebiqbal/bpule.relay/compare/main...mission/upwork-revenue-os`.
- No deployment was attempted: the branch is not merged, and an unmerged mission
  branch must not be deployed.
- Production currently serves `cd8703fa`. `main` shows `lint-typecheck-build`
  and `deploy` green, while `test` and `release-gate` are red from the
  concurrent core-frontend mission (not from this branch).
- Production verification (migrations, SHA and authenticated Upwork workflows
  at relay.bpulse.dev) is required after the owner merges and CI is green.

## Isolation

Dedicated worktree and branch; disposable database `relay_upwork_os`; mission
port 3210; fixtures under `artifacts/upwork-revenue-os/fixtures/`. The shared
development databases were never reset.
