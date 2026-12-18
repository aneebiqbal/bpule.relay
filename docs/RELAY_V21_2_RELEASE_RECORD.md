# RELAY V21.2 — Email composer consolidation and release

**Branch:** `mission/v212-email-composer`
**Based on:** `main` @ `8fe86d0f` (V21.1 certified release)
**Production before this release:** `883f497deece4e61069d3d537ffceb7ce6228507`

## Consolidated state (verified, not assumed)

Every approved implementation branch from the V20/V21 programmes is already an
ancestor of `main`: V20.5 profile intelligence, V21 acquisition workflows,
V21.1 workspace execution, V14.1/V14.2 composer/email-boundary work, V15/V16/V17
team and accountability work, growth/SEO (`2dae174a`, `8c300d7f`) and the design
intelligence 3.1.0 integration. Nothing legitimate was found stranded in those
branches.

Outstanding and deliberately **not** merged (accounted for, not integrated):

- `design/landing-chaos-to-clarity` — a clean two-commit public landing redesign
  (3,772 insertions). It is preserved in its own worktree/branch. It was not
  merged into this release because it has not been browser-certified and the
  release's priority is the missing Email composer; merging an unverified
  visual redesign would put the certified release at risk.
- `integration/studio-v3-recovery` — two commits recovering standalone Studio V3
  utilities (lexical helpers, feed parser). Content-studio only, not part of the
  V21 commercial execution surface.
- `fix/enrichment-retry-stale-failure`, `release-rc` — stale branches hundreds of
  commits behind `main`; their subject matter is already delivered by later
  certified work.
- Five `main` stashes (V6 WIP, writer WIP, daily actions) — unfinished writer
  work, preserved untouched.

A concurrent untracked migration
(`supabase/migrations/20261264000000_v21_aneeb_upwork_persona_v2.sql`) exists in
the primary working tree. It belongs to another active session and was left
exactly as found; it is not part of this release.

## New functionality — first-class Email composer

`/revenue/email` gained a **Compose** tab. Representatives no longer need a
generic lead page to do email work.

- **From** — the rep's assigned professional identities, defaulting to the lead's
  own identity, with the identity's title and positioning shown.
- **To** — the lead's email contact points with verification state; inferred
  patterns are labelled and never presented as sendable.
- **Cc / Bcc** — real fields, not decoration: normalized, validated, stored on
  the draft and the sent message, and forwarded to the provider. Invalid
  addresses are rejected at the boundary (HTTP 400).
- **Subject / Body** — editable, with AI draft preparation.
- **Company context** — the lead's company and signal evidence.
- **Saved drafts** — a PATCH route saves edits without creating a send; a sent
  draft refuses further edits.
- **Sent records / Replies / Follow-ups** — the existing separated funnel; a
  prepared draft is never counted as a send.
- **Manual prepare-and-confirm without OAuth** — prepare works without a
  mailbox; sending requires the identity's connected mailbox and an explicit
  two-step confirmation. Nothing sends automatically.

The workspace lead list now covers every lead assigned to the rep's email
identities, not only those that already have a draft or message.

## Migration

`supabase/migrations/20261265000000_email_cc_bcc.sql` — additive, idempotent
`cc` / `bcc` text arrays on `prepared_email_drafts` and `email_messages`.
Prefix coordinated with the concurrent session (`20261264000000`) and the growth
session (`20261260000000`, `20261262000000`); no collision. Applied to
`relay_local_mac` and `relay_staging_local`.

## Evidence

- `tsc --noEmit` clean; eslint 0 errors on changed files (one pre-existing
  `set-state-in-effect` warning remains in the same file).
- Full unit suite: **8310 passed / 0 failed** (89 skipped) — up from 8301.
- Live PostgreSQL suite: **260 passed / 0 failed** (17 skipped).
- Contract coverage (release gate): **15 contracts, 0 failed, 0 skipped**.
- `next build` compiles.
- New tests: `tests/email-recipients.test.ts` (pure recipient normalization) and
  five new cases in `tests/email-prepare-send-api.integration.test.ts`
  (Cc/Bcc storage, forwarding, rejection, PATCH save, PATCH sent-draft refusal).

## Not done — honest gaps

- **No real browser acceptance.** The authenticated Better Auth fixture could
  not be established in this environment, so journeys A–I are unproven in a
  browser. The existing gated email acceptance spec
  (`e2e/email-outreach-v1.spec.ts`) was not run.
- The composer reuses the canonical mailbox send path; it does not add a new
  provider. Gmail Cc/Bcc headers are implemented; the noop provider ignores
  them (it is a test double).
- Direct Apply, Upwork, profile-update and landing-page verification in this
  document is a review of existing certified work, not new browser evidence.

## Owner action

Push `mission/v212-email-composer`, merge to `main`, require remote CI
(`lint-typecheck-build`, `test`, `release-gate`) on the exact final SHA, then
dispatch `Deploy Relay` with that SHA and `confirm_production_release = I APPROVE`.
