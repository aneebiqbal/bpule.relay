# Relay V15 — Production Bug Fix Addendum

Source: Relay Bug Report, December 10, 2026.
Branch: `feat/relay-v15` (integration). No new version number.

This addendum continues the existing eight-agent V15 execution. It does not
restart any agent and does not create V15.1. Each defect was assigned through
the orchestrator to the agent that owns the affected surface in
`docs/RELAY_V15_CONTRACT.md`, and the shared-library fixes land once at the
canonical boundary so every downstream surface inherits them.

| Defect | Assigned to | Primary surface |
|---|---|---|
| BUG-62 | IA (app pages) + Design (keyboard/a11y) | `src/app/(app)/upwork/new/page.tsx` |
| BUG-63 | Profiles (profile intelligence) + Rep (research) | `src/lib/prospect/authorship.ts`, intelligence pipeline |
| BUG-64 | Rep (analyzer) + Profiles (sender selection) | `src/app/api/prospect/analyze/route.ts`, `analysis-fingerprint.ts` |
| BUG-65 | Rep (message generation) + Design (error states) | `lib/ui/notify.ts`, `lib/sse/client.ts`, composer |
| ENH-04 | Profiles + Rep + Channels (jobs) | `src/lib/research/freshness.ts` |

No new settings pages, no new dashboards, no new tables, no external sends, no
real applications.

---

## BUG-62 — Upwork keyboard interaction

**Root cause.** The paste step showed a "Cmd / Ctrl + Enter to extract" hint but
had no keydown handler at all. Enter did nothing; the only submission path was
the button click, and there was no canonical form handler or duplicate-submit
guard.

**Fix.**
- `src/app/(app)/upwork/new/page.tsx`: the paste step is now a real `<form>`
  with one canonical `onSubmit` handler; the Extract button is `type="submit"`.
- `src/lib/upwork/keyboard.ts` (new): `shouldSubmitOnPasteEnter` — bare Enter
  commits; Ctrl/Cmd+Enter and Shift+Enter keep the newline so a multi-line job
  description stays editable.
- A synchronous `extractInFlightRef` guard plus a 5-second identical-Enter
  dedupe prevent duplicate submissions while processing.
- The hint now reads "Enter to extract · Ctrl / Cmd + Enter for a new line".
- Accessibility: the form has an `aria-label`, the textarea exposes
  `aria-busy`, and the error remains a `role="alert"` inline banner.

**Verification.**
- Unit: `tests/v15-bug62-upwork-keyboard.test.ts` (Enter submits; Ctrl/Cmd and
  Shift do not; other keys ignored).
- Browser (authenticated, demo seed): Enter produced exactly one
  `POST /api/upwork/extract`; four further Enters while the first was in flight
  kept the count at one; Ctrl+Enter inserted a newline (`value.includes('\n')`).
  Evidence: `qa-artifacts/v15/bug-62-upwork-keyboard.png` (the extracted fields
  are populated from the Enter-triggered run, with the new hint visible).

---

## BUG-63 — Original content only

**Root cause.** The research-to-message pipeline treated every block in a
pasted activity feed as the prospect's own words. Reposts, shared articles and
quoted third-party content became personalization anchors and commercial-intent
signals, so another person's opinion, employer, achievement or hiring need was
attributed to the prospect. Historical BUG-55 is the same class: no in-repo
trace of BUG-55 exists (checked `docs/`, `git log --all`), so it was treated as
the repost/attribution incident this boundary already guards.

**Fix.**
- `src/lib/prospect/authorship.ts` (new): canonical block classification —
  `ORIGINAL`, `REPOST`, `SHARED_ARTICLE`, `QUOTED_THIRD_PARTY`,
  `PROSPECT_COMMENT`, `UNKNOWN`. `isProspectAuthored` keeps only the prospect's
  own posts and their own comments; `isThirdPartyContent` excludes reposts,
  shared articles and quoted third-party content from intent evidence.
- Applied at every canonical boundary:
  - `src/lib/intelligence-v3/source-segmenter.ts` — post segments are
    authorship-scoped when a prospect name is known.
  - `src/lib/intelligence-v3/source-facts-model.ts` and `event-extractor.ts` —
    pass the prospect name so the commercial profile and the event extractor
    never see third-party blocks.
  - `src/lib/intelligence-v3/orchestrator.ts` — the V3 evidence graph skips
    third-party posts when attributing opportunity signals to the person.
  - `src/lib/intelligence-v2/extraction-pipeline.ts` — model-extracted posts are
    filtered before they can become personalization anchors.
- Unknown authorship is omitted from personalized messaging (not guessed).

**Verification.**
- Unit: `tests/v15-bug63-authorship.test.ts` (original, repost, company share,
  quoted passage, shared article, prospect comment, unknown; activity-region
  filtering keeps identity/About/Experience).
- Browser (authenticated): a paste containing "View Anna Smith's profile … We
  are looking for a React agency…" produced `canonical.content.recentPosts = []`
  and the repost text was absent from `extracted.recentPosts`,
  `canonical.content.recentPosts`, `personalizationAnchor`,
  `opportunity.signals` and `probableNeed`.

---

## BUG-64 — Repeated analysis failure

**Root cause.** `analysisFingerprint` keyed the reuse cache on
`rawText.slice(0, 200)` plus total length. Two different inputs with the same
200-character prefix and the same length produced the same key, so editing the
tail and analyzing again returned the stale result. There was also no
content-keyed extraction reuse across sender changes and no in-flight dedupe on
the canonical V3 path.

**Fix.**
- `src/lib/prospect/analysis-fingerprint.ts`: the full normalized text is
  hashed (FNV-1a) for both the result key and the new content key. The result
  key remains version + organization + content hash + profile + identity +
  mode; `analysisContentFingerprint` drops the profile so a sender change can
  reuse the extraction.
- `src/app/api/prospect/analyze/route.ts`:
  - New `extractionCache` keyed by organization + content hash + analysis
    version. A cache hit clones the intelligence (no cross-request mutation)
    and recomputes sender-specific qualification and routing.
  - Production is wrapped in `deduplicated(contentKey, …)`, so concurrent
    identical requests share one extraction instead of each spending a model
    call. Transient failures still retry once.
  - Only successful extractions are cached; errors are never stored as success.
  - The explicit "Re-analyze" action (`forceReanalyze`) bypasses both caches.
  - Durable AI budgets are untouched: the reuse paths only avoid duplicate work.

**Verification.**
- Unit: `tests/v15-bug64-analysis-cache.test.ts` (same prefix + same length but
  different tail now yields different keys; content key is profile-independent;
  concurrent identical `deduplicated` calls share one execution).
- Browser (authenticated, fresh server process): first analysis `reused: false`;
  second identical analysis `reused: true` with a `reusedAt` timestamp; a
  modified tail ran the full pipeline (`Scanning the paste → Extracting
  prospect intelligence → … → Analysis complete`) and returned `reused: false`.
  Evidence: `qa-artifacts/v15/bug-64-prospect-analyzer.png`.

---

## BUG-65 — Repeated error notifications

**Root cause.** Three duplicate/looping presenters:
1. `readSse` defaulted to non-silent and showed a toast, while callers also
   rendered an inline banner — one failure, two visible errors.
2. The lead workspace cleared the draft buffer at the start of a generation, so
   a failed attempt left `draftText` empty and the failure banner (rendered only
   when a draft existed) never appeared — the error was invisible, and a retry
   could be fired again and again.
3. Error toasts deduped identical messages for only 2.5s, so a retry,
   reconnect or duplicate handler produced a stack of toasts.

**Fix.**
- `src/lib/ui/notify.ts`: stable dedupe keyed by variant + title + description
  with a 30-second window; empty messages never toast.
- `src/lib/sse/client.ts`: unchanged API, but `src/app/(app)/upwork/new/page.tsx`
  now passes `silent: true` so the inline banner is the single presenter (the
  other analyzers already did this).
- `src/components/lead-workspace-simple.tsx`: a synchronous
  `generateInFlightRef` guard, and a dedicated `role="alert"` failure panel that
  renders whenever `draftFailed` is set — even with an empty draft — with an
  explicit Retry action. The user's draft and inputs are preserved.
- `src/components/conversation/lead-conversation.tsx`: a synchronous
  `composingRef` guard prevents a double-click from opening two compose calls.

**Verification.**
- Unit: `tests/v15-bug65-error-dedupe.test.ts` (identical repeated errors
  collapse to one toast; a different error still surfaces; empty messages are
  ignored).
- Browser: not exercised end-to-end (no safe way to force a provider failure in
  the demo session); the single-presenter and visible-failure behaviour is
  covered by the code path and unit contract above.

---

## ENH-04 — Freshness and current relevance

**Root cause.** Each surface invented its own freshness rule or had none:
messaging evidence dropped items only after 180 days, Upwork apply advice never
considered job age or status, and research had no shared window. A two-month-old
post or a closed job could be presented as current activity, and undated content
was silently treated as recent.

**Fix.**
- `src/lib/research/freshness.ts` (new): the canonical 30-day actionable window.
  - `freshnessStatus(ageDays)` → `current` (≤30d) / `historical` (>30d) /
    `unknown` (undated).
  - `isVerifiedRecent` is true only for a real date inside the window; undated
    content is never classified as verified recent.
  - `isActionableEvidence` keeps current and honestly-labelled unknown items,
    drops historical ones from current outreach evidence.
  - `isActionableJob` additionally excludes expired/closed/archived jobs.
- `src/lib/relay/routing-context.ts`: `selectEvidenceForObjective` now drops
  evidence older than the canonical window before scoring and selection, so the
  writer never receives it as current prospect activity.
- `src/lib/upwork/decision.ts`: apply advice skips expired/closed/archived jobs
  and jobs older than the window; `src/app/(app)/upwork/[id]/page.tsx` and the
  match route pass `jobAgeDays` (from the posted fact or `postedAt`) and
  `jobStatus`.
- Profile identity is exempt: a legitimate profile is not discarded because the
  profile row is older than 30 days; only activity/evidence is windowed.
- No date is ever fabricated; unknown dates stay unknown.

**Verification.**
- Unit: `tests/v15-enh04-freshness.test.ts` (window boundaries, unknown dates,
  job status, decision integration) and the updated
  `tests/evidence-representation.test.ts` (60-day evidence is now historical and
  excluded from current outreach evidence).

---

## Acceptance checklist

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Enter triggers Upwork analysis | ✅ | Browser: 1 `POST /api/upwork/extract` on Enter |
| 2 | Repeated Enter does not duplicate requests | ✅ | Browser: count stayed 1 while in flight |
| 3 | Repeated analysis returns a valid cached result | ✅ | Browser: `reused: true` + `reusedAt` |
| 4 | Changing job content invalidates stale results | ✅ | Unit (full-hash key) + browser (modified tail fresh) |
| 5 | Changing profile recomputes relevant qualification | ⚠️ mechanism | Content key excludes profile, so the extraction is reused and sender routing/qualification re-runs. Unit-verified; the live switch was not exercisable (one eligible LinkedIn profile in the demo seed) |
| 6 | Provider failure invokes the existing safe fallback | ⚠️ preserved | `produceWithRetry` + the deterministic fallback are unchanged and the fallback suites pass; the failure path was not forced live |
| 7 | Failed generation produces one visible error | ⚠️ code/unit | Single presenter + a failure panel that renders even with an empty draft; unit dedupe. Not forced live |
| 8 | Manual retry works | ⚠️ code | Explicit Retry action wired to `generateDraft`; not forced live |
| 9 | Reposted content never enters personalized evidence | ✅ | Browser: repost absent from recentPosts/anchor/signals |
| 10 | Original recent content remains eligible | ✅ | `isProspectAuthored` keeps ORIGINAL/PROSPECT_COMMENT |
| 11 | Content older than 30 days excluded from current outreach evidence | ✅ | Unit: 60-day item dropped |
| 12 | Expired jobs excluded | ✅ | Unit: `isActionableJob` + decision |
| 13 | Unknown dates handled honestly | ✅ | Unit: `isVerifiedRecent(null), freshnessLabel(null)` |
| 14 | Current profile identity remains usable | ✅ | Profile identity exempt from the window; analyzer profile selection unchanged |
| 15 | V15 team-management acceptance remains green | ✅ (scoped) | `team`/`design` branches untouched by this addendum; no shared team files modified |

## Gates

- `npx tsc --noEmit` — clean.
- `npx eslint <changed files>` — 0 errors.
- Targeted vitest regressions: 1,000+ tests across the analyzer, Upwork,
  intelligence, evidence, research and conversation surfaces pass; the only
  changed expectation is the ENH-04 freshness boundary in
  `tests/evidence-representation.test.ts`.
- Browser: authenticated desktop session against the local dev server (demo
  seed). Mobile viewport was not separately captured; the layout change is
  keyboard-only and the page already collapses below 768px.

## Browser evidence

Reproduce with:

```
npm run dev                    # local dev server
node scripts/qa/v15-browser-verify.mjs
```

The script signs in with the demo seed (`hassan@scout.dev`), exercises the
Upwork paste keyboard flow, then calls the authenticated analyzer API for the
cache and authorship checks. Screenshots land in `qa-artifacts/v15/`.

## Remaining risks

- The analyzer reuse caches are in-process (5-minute TTL). A multi-instance
  deployment needs shared cache state to reuse across nodes; this is the same
  recorded limitation as BUG-39, not a regression.
- BUG-65's provider-failure path was not forced live; the single-presenter and
  visible-failure contracts are unit-covered.
- The V15 agent branches (`feat/v15-ia`, `-profiles`, `-channels`, `-tasks`,
  `-rep`, `-owner`) were not merged by this addendum; the orchestrator should
  integrate them with these fixes.

---

# V15 completion addendum (2026-12-11)

The eight `feat/v15-*` branches were integrated into `feat/relay-v15`, verified
as one application, simplified, merged to `main` and deployed. This section
records the additional defects found during integrated verification and their
fixes. It supersedes the "not merged / not forced live" caveats above.

## Additional fixes

### BUG-64 — Upwork analyzer cache collision
The shared AI runtime cache keys on the prompt. The Upwork extraction prompt is
clipped to 10,000 chars, so two job posts sharing a 10k prefix collided and an
edit past the clip returned the stale extraction for 15 minutes. Fixed by
adding a `cacheSalt` to `generate()` and salting the Upwork extract, proposal
and reply calls with a hash of the full content
(`src/lib/ai/cache.ts`, `src/lib/ai/runtime/index.ts`, `src/lib/upwork-v2.ts`,
`src/app/api/upwork/jobs/[id]/generate/route.ts`, `…/reply/route.ts`).
Regression: `tests/v15-bug64-upwork-cache.test.ts` asserts the analyzer salts
with the full text (tail edit changes the key; identical content reuses).

### BUG-65 — one presenter per failure
A third presenter was found: the global fetch wrapper in
`src/components/ui/toast.tsx` toasted every failed API mutation in addition to
the caller's inline error. It now honours an explicit `X-Relay-Handle-Error`
header sent by callers that render their own error (lead draft/contact/reply,
Upwork extract/generate/reply, prospect analyze, conversation compose). Also:
a failed lead generation now restores the rep's unsaved draft
(`draftBufferRef`), failed Upwork regeneration keeps the previous proposal,
reply errors are `role="alert"`, and lead action failures surface in the visible
alert. Forced-failure probe: `scripts/qa/v15-bug65-probe.mjs` (one visible
error + Retry; Retry issues a fresh request).

### ENH-04 — freshness in the generation path
- Fixed an operator-precedence bug in `selectEvidenceForObjective` that turned
  a supplied `ageDays` into `null` when `publishedAt` was absent.
- Undated evidence can no longer independently trigger outreach: a pitch needs a
  dated in-window signal, a direct verbatim quote, a first-party turn, or the
  canonical external-need flag. Undated derived signals (paraphrases, inferred
  problems, hiring signals) are not `safeToMention`.
- Upwork apply now refuses jobs older than the 30-day window
  (`src/app/api/upwork/jobs/[id]/apply/route.ts`).
- The conversation composer labels signal evidence as background, never a
  verified current fact.
Regression: `tests/v15-enh04-freshness.test.ts`.

### Release gate
- Added `/api/version.sha` (bare commit string), the documented release-gate
  endpoint that previously 404'd.

### Simplification
- Deleted the dead admin command stack (`admin/team-command-center.tsx`,
  `rep-command-drawer.tsx`, `lib/admin/{load-team-command,team-command}.ts`,
  `api/admin/team-command/[repId]`), the unused `team-today.tsx` and the now
  unused `people-workspace.tsx`.
- Admin Control Center keeps only Issues & Data; routine people/profile/channel/
  target/task management is in the unified Team workspace.
- Fixed a mobile overflow on `/dashboard` (the shared `PageHeader` action row
  could not shrink).

## Integrated verification

- `npx tsc --noEmit` clean; `eslint` on changed files 0 errors; `next build`
  green.
- 27-step Team management browser acceptance
  (`scripts/qa/v15-acceptance.mjs`, real Better Auth sessions, isolated staging
  DB): **27/27 steps, 4/4 security checks**, desktop + mobile, no horizontal
  overflow.
- 22-step journey (`scripts/qa/v15-journey.mjs`): **22/22 steps**, desktop +
  mobile.
- 273 security / permission / tenant-isolation tests pass.
- BUG-65 forced-failure probe: one visible error, Retry works.
- BUG-64 Upwork cache key: tail edit invalidates; identical content reuses.

## Policy

`AGENTS.md` now carries the permanent execution policy: implement → integrate →
resolve → verify → merge to `main` → deploy through the authorized workflow →
verify production → update the backlog → continue. No completed work is left in
feature branches; `main` is the canonical release authority.

