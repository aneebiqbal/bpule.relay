# Relay V16 — Bugs workstream evidence (Agent 5)

Branch: `feat/v16-bugs`. Baseline `ce17df79` (V15 production).
Verification script: `scripts/qa/v16-bug-verify.mjs`.
Raw results: `qa-artifacts/v16/results.json` / `results.md`. Screenshots: `qa-artifacts/v16/*.png`.

## Environment actually verified

The shared `main` checkout was being actively integrated while this workstream ran
(uncommitted edits, and `.env.local` was repointed at 17:42 to `relay_local_mac` with
`V3_CANONICAL=true`). To get a stable target, the app was built from this worktree and
served on `127.0.0.1:3201` against an isolated clone of the staging DB
(`relay_v16_bugs_qa`, cloned from `relay_v15_design`) with `V3_CANONICAL=true` — the
canonical decision path the integrated release uses. The BUG-65 fallback instance on
`127.0.0.1:3202` is the same build with `GROQ_API_KEY=invalid-key-for-qa-fallback`.
Fixtures: `scripts/qa/v15-fixtures.mjs` org A accounts
(`owner.stg@org-a.test`, `manager.stg@org-a.test`, `member.stg@org-a.test`, password
`staging-password-1`), plus the additive rows listed below.

Additive ENH-04 fixtures (org A, this workstream only):

- Upwork jobs `2a000000-4000-8000-0000-00000000000{1,2,4,5}`: fresh 5d open, historical
  60d open, archived, undated open (score 9 / verdict apply).
- Profile `3a000000-0000-0000-0000-000000000001` ("Old Established LinkedIn", created 90
  days ago) + active LinkedIn identity.

Both sessions are real authenticated Chromium: desktop 1440×900 and mobile 375×812.

## Verdicts

| Defect | Verdict | Headline observed behaviour |
|---|---|---|
| BUG-62 | **PASS** | Enter commits the paste; 4 further Enters while in flight = 1 `POST /api/upwork/extract`; changed paste = a new request; Ctrl/Cmd+Enter inserts a newline and never submits. |
| BUG-63 | **PASS** | A quoted repost (`Anna Smith reposted this` + agency text) is absent from `extracted.recentPosts`, `canonical.content.recentPosts`, `canonical.profile.recentPosts`, `evidenceLedger`, `personalizationAnchor`, `opportunity.signals`, `probableNeed`; the prospect's own post stays eligible. |
| BUG-64 | **PASS** | First analysis `reused:false`; identical re-analysis `reused:true` + `reusedAt` (UI shows "Previously analyzed"); changed tail runs the full pipeline; sender switch reuses the extraction and recomputes `selectedProfileId`; invalid-key instance still returns a result through the deterministic fallback. |
| BUG-65 | **PASS** | Forced 500 on `/api/leads/:id/draft`: exactly one visible error, one request (no retry loop after 3.5s), previous draft restored verbatim, manual Retry makes exactly one more request and returns a fresh draft. |
| ENH-04 | **PASS** | Fresh 5d open → Apply; 60d → Skip ("beyond the 30-day actionable window"); archived → Skip; undated open → Apply; a 2w original post stays eligible; a 90-day-old profile identity still analyses. |

### BUG-62
- Desktop: `qa-artifacts/v16/bug-62-desktop-upwork-keyboard.png`
- Mobile: `qa-artifacts/v16/bug-62-mobile-upwork-keyboard.png`
- The extract response was held with a Playwright route so the in-flight window was
  real; the four extra Enters were all blocked by the synchronous `extractInFlightRef`.
- The 5-second identical-Enter dedupe is a code-level guard in
  `src/app/(app)/upwork/new/page.tsx`; with a live provider the extraction outruns the
  5s window, so it is not separately browser-forced here. The browser proves the
  in-flight duplicate guard, which is the reported defect.

### BUG-63
- Desktop: `qa-artifacts/v16/bug-63-desktop-prospect-authorship.png`
- Mobile: `qa-artifacts/v16/bug-63-mobile-prospect-authorship.png`
- The V15 browser evidence for this defect was vacuous: the repost was pasted as plain
  (unquoted) lines, which the deterministic extractor never parsed, so
  `recentPosts = []` whether or not the fix worked. This run uses a quoted repost that
  the extractor does parse, and asserts absence from the V3 commercial profile and
  evidence ledger as well.
- Reproduced and fixed two real gaps (see Fixes): the V2 deterministic path lost the
  repost marker context, and the V3 segmenter flushed a repost marker away from its
  post, orphaning the post as the prospect's own.

### BUG-64
- Reused: `qa-artifacts/v16/bug-64-desktop-prospect-reused.png`
- Sender switch: `qa-artifacts/v16/bug-64-desktop-prospect-sender-switch.png`
- Provider-failure fallback: `qa-artifacts/v16/bug-64-desktop-provider-failure-fallback.png`
- The fallback instance log shows `extract_pass_a=…(fallback)` after
  `Groq 401: Invalid API Key`; the browser still receives a scored result.

### BUG-65
- Desktop failure/retry: `qa-artifacts/v16/bug-65-desktop-failure.png`, `bug-65-desktop-retry.png`
- Mobile failure/retry: `qa-artifacts/v16/bug-65-mobile-failure.png`, `bug-65-mobile-retry.png`
- The controlled failure is a Playwright route that fulfils the draft endpoint once
  with `500 {"error":"Controlled provider failure (QA BUG-65)"}`, then passes the real
  endpoint through for the Retry. The baseline draft is a real generated draft from a
  lead created through the authenticated analyzer → `/api/prospect/save` flow.

### ENH-04
- Job decisions: `enh-04-desktop-job-fresh-5d-open.png`, `-historical-60d.png`,
  `-archived.png`, `-undated-open.png`
- Established identity: `enh-04-desktop-analyzer-established-identity.png`
- EXPIRED/CLOSED are not persistable `upwork_jobs` statuses (the DB check constraint
  only allows SAVED/DRAFT_READY/APPLIED/CLIENT_REPLIED/INTERVIEW/WON/LOST/ARCHIVED), so
  those two branches are covered by `tests/v15-enh04-freshness.test.ts` /
  `tests/v15-bug63-authorship.test.ts`; the browser covers the age window, archived
  status and undated honesty.

## Fixes made in this workstream

1. **BUG-62 — Ctrl/Cmd+Enter newline.** Chromium does not insert a newline for
   Ctrl/Cmd+Enter in a textarea, so the hint "Ctrl / Cmd + Enter for a new line" was
   false. `src/lib/upwork/keyboard.ts` gains `insertPasteNewline`; the page handler
   inserts the newline explicitly and suppresses the submit. Shift+Enter stays native.
2. **BUG-63 — authorship block context.** `src/lib/prospect/authorship.ts` gains
   `postBlockAt` / `isPostBlockStart`; `src/lib/intelligence-v2/extraction-pipeline.ts`
   classifies the whole activity block (not just the quoted line) and applies the
   authorship filter in the deterministic path too (it previously only ran in
   `stabilizePassA`, which the deterministic fallback bypasses).
   `src/lib/intelligence-v3/source-segmenter.ts` no longer flushes a repost/share
   marker away from the post that follows it, so the block is classified as a repost
   and dropped. `src/lib/prospect/paste-normalize.ts` is unchanged (PRO-001 keeps the
   "View … profile" chrome stripped; the "X reposted this" line carries authorship).
3. **BUG-65 — one presenter + draft preservation.** The global fetch interceptor in
   `src/components/ui/toast.tsx` toasted every non-OK API mutation, so a failed draft
   produced a toast *and* the composer's failure panel. The interceptor now honours an
   `x-relay-silent: 1` request header, and the lead workspace sets it on the draft,
   contact, reply, context and accept mutations it already renders inline.
   `src/components/lead-workspace-simple.tsx` also snapshots the editable buffer and
   restores it when a generation fails, so a failed retry never destroys the rep's
   draft (the buffer snapshot is a plain closure value, not a ref written during
   render, to satisfy `react-hooks/refs`).
4. **ENH-04 — `src/lib/relay/revenue-strategy.ts`** (copied from the main checkout;
   see below): undated scraped evidence can support a message but no longer triggers
   outreach on its own (`hasVerifiedRecentTrigger`), and undated signal/problem text is
   no longer marked `safeToMention`.

### Files copied from the main checkout (orchestrator correction)

The orchestrator reported uncommitted V16 bug-fix edits in the shared `main` checkout
and asked for them to be preserved on this branch. They are applied here verbatim:

`src/app/api/upwork/jobs/[id]/{apply,generate,reply}/route.ts`,
`src/components/upwork-communication.tsx`, `src/components/upwork-job-actions.tsx`,
`src/lib/ai/cache.ts`, `src/lib/ai/runtime/index.ts`,
`src/lib/relay/revenue-strategy.ts`, `src/lib/upwork-v2.ts`,
`src/components/lead-workspace-simple.tsx`.

These carry the BUG-64 `cacheSalt` work, the BUG-65 Upwork proposal preservation, and
the ENH-04 undated-evidence gate. The main checkout's `src/lib/relay/routing-context.ts`
edit was a botched no-op (an unbalanced paren that broke the build); the committed
`ce17df79` expression is already correct, so this branch keeps it unchanged.
**Integration note:** several copied files are outside the WS5 ownership matrix; they
were copied only because the orchestrator directed it. The untracked
`scripts/qa/v15-staging-probe.mjs` and `src/app/api/version.sha/` were left alone.

## Gates

- `pnpm exec tsc --noEmit` — clean.
- `pnpm exec eslint <changed files>` — 0 errors (warnings only, pre-existing).
- Targeted vitest: `tests/v15-bug62-upwork-keyboard.test.ts`,
  `tests/v15-bug63-authorship.test.ts`, `tests/v15-bug64-analysis-cache.test.ts`,
  `tests/v15-bug65-error-dedupe.test.ts`, `tests/v15-enh04-freshness.test.ts`,
  `tests/evidence-representation.test.ts`, `tests/prospect-qa-module-01.test.ts`,
  `tests/prospect-lead-flow-contracts.test.ts`, plus the ai-runtime / upwork /
  revenue-strategy / draft-state suites — all pass.
- `pnpm build` — green **with a local-only `turbopack.root: "/"` override** (reverted
  before commit). The worktree's `node_modules` is a symlink outside the project root,
  which Turbopack refuses ("Symlink [project]/node_modules is invalid"); `--webpack`
  fails on `node:crypto`. In the integrated checkout with a real `node_modules` the
  stock `pnpm build` is unaffected.
- Browser: `QA_FALLBACK_BASE=http://127.0.0.1:3202 node scripts/qa/v16-bug-verify.mjs`
  → **48 passed, 0 failed** (`qa-artifacts/v16/results.md`).

## Pre-existing failures (not caused by these changes)

- `tests/upwork-extraction-backfill.test.ts` (2 tests) fails identically on `ce17df79`;
  it asserts deterministic-fallback fields the fallback does not emit (`résumé`, `5+`).
- `tests/upwork-extraction-backfill.test.ts` and the Upwork communication surfaces are
  outside WS5 ownership.

## Blockers / risks

- The shared staging DB and `.env.local` were mutated by other agents during this run
  (org A was reset, `.env.local` repointed). The isolated clone removes that race for
  this evidence, but the orchestrator should re-point `.env.local` and re-seed before
  any repeat browser run.
- The analyzer reuse caches are in-process (5-minute TTL); a multi-instance deployment
  needs shared cache state (same recorded limitation as BUG-39).
- BUG-65's provider failure is forced at the app's draft endpoint (the boundary the
  composer consumes), not inside the model runtime; the runtime's own
  `produceWithRetry` + deterministic fallback is covered by BUG-64's invalid-key
  instance and the existing suites.
