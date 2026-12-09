# Relay V12.2 — held-out evaluation protocol

- **Date:** 2026-12-09
- **Baseline commit:** `668bb8f1` (branch `v122-eval`)
- **Status:** protocol + frozen fixtures only. **No live numbers are reported here** — the
  V12.2 generation logic is still changing, so any number captured now would be stale.

## Why

V12.1 shipped against a 28-case held-out set that is now part of the regression record.
V12.2 changes the generation path, so it needs a **new, unseen** held-out set frozen
**before** those changes land. The V12.1 set stays intact and keeps its meaning: it is the
regression gate that proves V12.2 did not undo V12.1's fixes.

## Rubric

Each case is scored two ways, as in V12.1:

1. **Deterministic checks** (code, no model):
   - `recipient_named` — the greeting names the intended recipient (skipped when the
     recipient name is `null`).
   - `sender_leaked` — the sender's own name never appears in the greeting.
   - `forbidden_hits` — none of the case's `must_not_contain` phrases appear.
   - `must_contain_missing` — every `must_contain` phrase is present.
   - `word_count` / `over_word_budget` — against `expect.max_words`.
   - `formulaic_opener` — a fixed list of generic openers (`I noticed…`, `Building AI…`,
     `came across your work…`, …).
2. **Blinded model judge** — an independent structured evaluation of the draft against the
   case's objective and approved evidence:
   `identity_correct`, `company_correct`, `relevant`, `grounded`, `strategic`, `natural`,
   `specific`, `commercially_useful` (1–5), plus `appropriate_abstention`,
   `permission_safe`, `formulaic` and free-text `issues`.

**Abstention taxonomy** (a withheld draft is not automatically a defect):
`pass` · `correct_abstention` (opt-out / closed / decline / no-action) ·
`unnecessary_blocker` · `quality_held` (text returned for editing) ·
`unresolved_evidence` (identity/claim/grounding) · `regenerate`.

The benchmark is a **measurement**, not a pass/fail gate — except identity leaks and
forbidden phrases, which fail the run loudly.

## Frozen sets

| Set | Fixture | Cases | Role |
|---|---|---|---|
| dev | `tests/fixtures/v12-live-communication-cases.json` | 51 | development / debugging |
| V12.1 held-out | `tests/fixtures/v12-live-heldout-cases.json` | 28 | **regression** — frozen at `668bb8f1`, disjoint from dev |
| V12.2 held-out | `tests/fixtures/v122-live-heldout-cases.json` | 42 | **new evaluation** — frozen at `668bb8f1`, disjoint from dev and V12.1 |

`RELAY_LIVE_BENCH_SET=all` concatenates all three (121 cases).

### V12.2 held-out coverage (42 cases)

Stages: connection 3 · dm 4 · reply 31 · followup 2 · upwork 2.

Required scenario families (all present, asserted deterministically):

| Family | Cases |
|---|---|
| initial LinkedIn message | `v122-firsttouch-climate-founder`, `v122-firsttouch-ai-researcher`, `v122-firsttouch-marketing-dm`, `v122-firsttouch-finance-controller`, `v122-firsttouch-technical-peer` |
| authenticity objection | `v122-authenticity-ai-tell`, `v122-authenticity-proof` |
| short factual answer | `v122-short-answer-deploy`, `v122-short-answer-region` |
| humor | `v122-humor-llm-army`, `v122-humor-incident` |
| technical peer | `v122-technical-peer-idempotency`, `v122-technical-peer-backpressure` |
| genuine buyer | `v122-buyer-budget`, `v122-buyer-timeline` |
| product discussion | `v122-product-discussion-roadmap`, `v122-product-discussion-api` |
| agency partnership | `v122-agency-partnership-whitelabel`, `v122-agency-partnership-subcontract` |
| referral | `v122-referral-peer-intro`, `v122-referral-not-a-fit` |
| decline | `v122-decline-not-interested`, `v122-decline-happy-inhouse` |
| deferral | `v122-deferral-quarter`, `v122-deferral-hiring-freeze` |
| closed conversation | `v122-closed-went-with-vendor`, `v122-closed-paused` |
| explicit opt-out | `v122-optout-remove-me`, `v122-optout-unsubscribe` |
| Upwork proposal | `v122-upwork-etl-proposal`, `v122-upwork-frontend-proposal` |
| unsupported claim | `v122-unsupported-claim-scale`, `v122-unsupported-claim-certification` |
| wrong-company reference | `v122-wrong-company-correction` |
| ambiguous identity | `v122-ambiguous-identity-null-name`, `v122-ambiguous-identity-shared-name` |
| media-supported context | `v122-media-transcript-onboarding`, `v122-media-call-recording-churn` |
| follow-up (extra) | `v122-followup-value`, `v122-followup-noaction` |
| recruiter / incumbent (extra) | `v122-recruiter-rates`, `v122-existing-provider` |

Prospect types: founder / co-founder, technical (staff/principal/platform/engineer,
CTO, engineering manager), financial (CFO), marketing, recruiter, operations.

The fixture shape is identical to V12.1 (`FixtureCase`), so the same harness, judge and
checks apply unchanged.

## Ablation design

`RELAY_LIVE_BENCH_ABLATE=<mode>` runs the same cases with one prompt component removed,
so the V12.2 changes can be attributed instead of merely observed.

| Mode | What is removed from the prompt |
|---|---|
| `none` | nothing — the full production prompt (default) |
| `evidence` | the `## RECIPIENT EVIDENCE` block (objective-scoped recipient facts) |
| `brief` | the `## Outreach Strategy` block (mode, goal, channel, tone, lead context, safe trigger, CTA) |
| `prompt` | stripped prompt: strategy, recipient evidence, matched proof, few-shot, conversation history, sender identity, play and role blocks |

Implementation:

- `ablatePrompt(prompt, mode)` — **pure string transform**, the reference definition of
  each ablation. Exported from the harness and asserted by
  `tests/v122-ablation.test.ts`.
- `ablateInput(input, mode)` — the **live** mechanism. `streamDraft` builds its user prompt
  internally from the `DraftInput` and exposes **no prompt-override seam**, so the harness
  reproduces each omission on the input (`canonicalIntelligence = null` for `evidence`,
  `strategy = null` for `brief`, plus proof/few-shot/history/plays for `prompt`). This is
  the minimal exported hook in the harness; no generation source is edited.

**Limitation.** Because the live path is input-level, `prompt` cannot strip the sender
identity block: `streamDraft` hard-blocks a draft when no sender profile is present and no
message job is set. The live `prompt` condition is therefore the full strip **minus** the
sender identity. `ablatePrompt`'s `prompt` transform is the reference for the complete
strip; the difference is deliberate and asserted in the tests. A future prompt-override
parameter on `streamDraft` would close the gap.

## How to run

Deterministic (no live calls, always runs in CI):

```bash
npx vitest run tests/v122-ablation.test.ts
npx vitest run tests/v12-live-communication-benchmark.test.ts
```

Live benchmark (spends real model calls; ~3 calls minimum, a full v12.2 run is 42+):

```bash
# V12.2 held-out, full prompt
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_SET=v122heldout \
  RELAY_LIVE_BENCH_OUT=docs/RELAY_V12.2_BENCHMARK.json \
  npx vitest run tests/v12-live-communication-benchmark.test.ts

# V12.1 regression (unchanged set)
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_SET=heldout \
  RELAY_LIVE_BENCH_OUT=docs/RELAY_V12.1_BENCHMARK_FINAL.json \
  npx vitest run tests/v12-live-communication-benchmark.test.ts

# Controlled ablation — same cases, one component removed
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_SET=v122heldout RELAY_LIVE_BENCH_ABLATE=evidence \
  RELAY_LIVE_BENCH_OUT=docs/RELAY_V12.2_ABLATE_evidence.json \
  npx vitest run tests/v12-live-communication-benchmark.test.ts
```

Useful knobs (unchanged from V12.1): `RELAY_LIVE_BENCH_LIMIT`, `RELAY_LIVE_BENCH_ONLY`,
`RELAY_LIVE_BENCH_JUDGE=0` (generation only), `RELAY_LIVE_BENCH_SAMPLES` /
`RELAY_LIVE_BENCH_SAMPLE_SUBSET` (variance), `RELAY_LIVE_BENCH_HUMAN_REVIEW=1`.

## Limitations

- **No live numbers in this document.** Generation logic is changing; the frozen fixtures
  and protocol are the deliverable.
- **Judge is the same provider family** as the writer (no independent model within budget),
  so judge deltas on 20–42 samples are noisy.
- **Ablation seam.** The live ablation is input-level, not a true prompt override; see the
  limitation under “Ablation design”.
- **Synthetic fixtures.** No production conversation data is used; cases are realistic but
  hand-built, and media/transcript cases are represented as authorized text, not ingested
  artifacts.

## V12.2 A/B results (brief vs no brief)

42 frozen v122 cases, real `streamDraft`, generation-only, then one fixed cross-judge
(`openai/gpt-4o-mini`) so the writer is the only variable. Arm A = pre-brief `ce485d31`;
arm B = canonical brief `5d2d3a3d`. Evidence: `docs/bench-v122/bench-v122-arm{A,B}.json`,
`docs/bench-v122/bench-v122-cross-judge.json`.

| Metric | A (no brief) | B (brief) |
|---|---|---|
| Specific | 4.52 | **4.67** |
| Commercially useful | 3.94 | **3.97** |
| Relevant | 4.70 | **4.76** |
| Grounded | 3.45 | 3.39 |
| Strategic | 4.55 | 4.55 |
| Natural | 4.15 | 4.12 |
| Gate PASS / REVIEW | 25 / 15 | **29 / 11** |
| Over word budget | 10 | 12 |
| p50 latency | 4.6 s | 5.3 s |
| Sender leaks / forbidden | 0 / 2 | 0 / 2 |

The brief lifts specificity (+0.15) and gate pass rate (+4) at a small latency cost. Grounding
(3.4) is the clear limiting factor and is model-independent (see `RELAY_V12.2_MODEL_BENCH.md`).
One fixture (`v122-recruiter-rates`) produces the same two forbidden-phrase hits in both arms —
it expects no rate-card/pricing mention when declining a recruiter; reported, not tuned.

**Judge caveat.** These absolute numbers use a gpt-4o-mini judge. The same drafts under the V12.1
same-family judge score ~1 point lower, so absolute values are judge-dependent; the A/B delta is
the reliable signal.

