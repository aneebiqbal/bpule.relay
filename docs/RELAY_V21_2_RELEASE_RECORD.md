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

## Bug found and fixed during acceptance

Sending a draft that had been **saved** first left the draft stuck in `READY`, so
it reappeared in the workspace's TO SEND queue. Root cause: `sendPreparedEmail`
wrote the *send* disposition `SENT_UNCHANGED` into the draft's
`edit_disposition` column, whose check constraint only allows
`UNCHANGED`/`LIGHT_EDIT`/`HEAVY_EDIT`/`REJECTED`. The update failed silently (the
builder returns `{data, error}` and the call site did not check it), yet the
send itself succeeded. `toDraftEditDisposition()` now maps the send-only state
onto `UNCHANGED` at the boundary. The old lead-page flow hid this because it
never saved before sending; the new composer's explicit Save step exposed it.

## Evidence

- `tsc --noEmit` clean; eslint 0 errors on changed files (one pre-existing
  `set-state-in-effect` warning remains in the same file).
- Full unit suite: **8323 passed / 0 failed** (89 skipped) on the integrated
  tree, plus the new disposition tests.
- Live PostgreSQL suite: **260 passed / 0 failed** (17 skipped).
- Contract coverage (release gate): **15 contracts, 0 failed, 0 skipped**.
- `next build` compiles.
- New tests: `tests/email-recipients.test.ts`, `tests/relay-edit-learning.test.ts`
  and seven new cases in `tests/email-prepare-send-api.integration.test.ts`
  (Cc/Bcc storage, forwarding, rejection, PATCH save, PATCH sent-draft refusal,
  draft SENT transition, disposition mapping).

## Browser acceptance

`scripts/qa/v212-email-composer-journey.mjs` drives the real UI against a
production build and the local database, using a `relay_noop` mailbox (no real
external message). It signs in as a real Better Auth user, creates its own lead,
verified contact, identity and mailbox through the canonical APIs, then:

- opens the Compose tab, selects the lead, sender identity and recipient;
- prepares with AI, edits subject/body, adds Cc and Bcc;
- saves the draft and verifies **zero** sends were created;
- confirms the send and verifies exactly one message with the recorded Cc/Bcc;
- verifies the draft is `SENT` and the record appears under WAITING.

Result: **PASS** (lead `bacf71c0-869a-4807-ad1f-6e0fa3f5daff`).

Public landing page smoke: `/` renders title, description and canonical URL,
`/sitemap.xml` returns 200 with canonical URLs, `/robots.txt` disallows
`/login`, `/signup`, `/auth/` and friends, and eight JSON-LD blocks are present.

## Not done — honest gaps

- Journeys A–D and F–H (profile update, navigation, Upwork, Direct Apply,
  competitor/admin) were not re-run in a browser this release; they are the
  existing certified V20.5/V21/V21.1 surfaces.
- The composer reuses the canonical mailbox send path; it does not add a new
  provider. Gmail Cc/Bcc headers are implemented; the noop provider ignores
  them (it is a test double).

## Owner action

Push `mission/v212-email-composer`, merge to `main`, require remote CI
(`lint-typecheck-build`, `test`, `release-gate`) on the exact final SHA, then
dispatch `Deploy Relay` with that SHA and `confirm_production_release = I APPROVE`.
