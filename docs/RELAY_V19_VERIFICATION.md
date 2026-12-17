# Relay V19 — Commercial Intelligence Verification

Scope of this session: verify the certified baseline, prove the mandated
workforce/commercial journeys on isolated fixtures, repair the gaps that could
be repaired safely, and certify. No new architecture, no production mutation.

## 0. Release prerequisite — verified

| Fact | Value | Source |
|---|---|---|
| Certified `origin/main` | `6c243ef433bd17b2ab46e8c01960bffc0fd577e1` | CI + `release-gate-certification.mjs` exit 0 |
| Production | `883f497d` (`state: live`) | `/api/version`, `/api/deploy-status` |
| V18.1 corrections | ancestors of `main` | `git merge-base --is-ancestor` |

**Deployment still pending (owner action).** `gh workflow run "Deploy Relay"`
returns `HTTP 403 Must have admin rights to Repository`. The exact action is:
dispatch `Deploy Relay` from `main` with
`release_sha = 6c243ef433bd17b2ab46e8c01960bffc0fd577e1` and
`confirm_production_release = I APPROVE`. No older SHA was deployed; production
stays on `883f497d`.

V19 implementation continued locally against the certified baseline; nothing is
deployed over an uncertified tree.

## 1. What was actually verified

The requested capabilities are largely implemented already. Rather than rebuild
them, this sprint re-verified them against real databases and browsers.

### Mandated Journey G — PASS (`scripts/qa/v19-journey-g.mjs`)
Fresh profile + Email identity per run; canonical `work-setup` assigns a
**30-email** requirement to A Member; the rep records **12** qualifying
activities through `POST /api/accountability/event`; then:

| Surface | Evidence |
|---|---|
| Work Setup (per lane) | target 30 · completed 12 · remaining **18** |
| Rep Today (`/api/rep/today`, per identity) | targetCount 30 · completed 12 · remaining **18** |
| Team People | member row shows `Email 12/30` |
| Employee 360 | recorded work visible |
| Performance (as the rep) | lane progress visible |

Row-level requirement reads 48 because onboarding also seeds the channel's other
preset lanes (follow-ups, prospect extractions); the assertion is deliberately
per email-preparation lane, which is the population the journey specifies.

### Previously run, re-confirmed this sprint
- `scripts/qa/v18-acceptance.mjs`: owner/rep sign-in, duplicate canonical write
  idempotent, all primary surfaces render, mobile overflow 0, **VERDICT PASS**.
- `scripts/qa/v68-manager-upwork.mjs`: manager scope, authorization 403 for a
  non-seat, draft credit-once, mark-applied links proposal version + Connects,
  duplicate apply blocked — **15/15**.
- Full live PostgreSQL suite: **36 files / 234 tests passed, 0 failed**, which
  includes `transfer-atomic-live` (Journey H atomicity/conflict policy),
  `seat-authority-live`, `release-rls`, `manager-target-rls-live`,
  `studio-rls-adversarial` (access revocation, tenant isolation),
  `training-correction-lifecycle` (Journey F), and the migration-version
  contracts.

### Capability map (existing, evidence-linked)
- Opportunity qualification with evidence separation and confidence:
  `src/lib/upwork-os/matching.ts` (`confidence`, `keywordOnly` guard),
  `src/lib/opportunities/*`.
- Profile matching/referral, Upwork learning with sample-size discipline:
  `src/lib/upwork-os/learning.ts` (`sampleAdequate`, `sampleLimited`,
  correlated-not-causal wording).
- Communication: conversation engine + intent safeguards, incremental memory
  with a verbatim window and turn-keyed analysis (`src/lib/conversation/memory.ts`).
- Relationship state, meetings/proposals/contracts: existing commercial
  lifecycle services and Sales workspace.
- Owner/rep priorities, BI revenue vs goal, Studio review lifecycle: existing
  workspaces (verified rendering).

## 2. Honest gaps — not claimed as passing

- **No production-authenticated verification.** Owner/representative production
  workflows and real commercial data consistency cannot be exercised without
  credentials; only unauthenticated routing and deploy logs were available.
- **Real-funnel audit (§1) is limited.** Authorized accessible data is fixture
  data; no production outcomes were read, so no conversion-rate claims are made.
- **Legacy V16 browser journey remains partially failing (19/34).** Root cause is
  stale selectors from the sanctioned Workforce/Profile redesign — e.g. its
  `hasChannel`/“Add channel” steps assume channels are absent although the
  current profile form creates them up front, and “Quick task” became the
  universal “Assign work/Assign task” drawer. Current flows were verified
  directly instead (add-channel probe `POST 201`, Journey G, V18 acceptance).
  Rewriting those selectors is separate follow-up work; assertions were not
  weakened.
- **`di-3-relay` optimistic-send WIP remains unmerged** (superseded upstream by
  committed `29517950`).

## 3. Certification of this V19 tree

Branch `release/v18-integration` carries the journey script; full gate results
are recorded in the commit/session log (typecheck, lint, unit, live PostgreSQL).
This branch was **not** pushed to `main` without fresh CI; `main` remains the
certified `6c243ef4` so the owner deploys exactly that SHA.
