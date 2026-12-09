# Relay V12.1 — held-out live-model evidence

- **Date:** 2026-12-09
- **Set:** `tests/fixtures/v12-live-heldout-cases.json` — 28 cases frozen **before** implementation,
  disjoint from the 51-case development fixture. Stages: connection 3, dm 3, reply 18, follow-up 2,
  upwork 2. Prospects: founder, technical, financial, marketing, recruiter.
- **Path:** the real `streamDraft` generation path on the configured provider (`opencode`/glm-5.3-flash,
  free tier, **$0.00**). No database writes; nothing sent.
- **Judge:** blinded independent model evaluator (same provider family — see limitations), plus
  deterministic identity/permission/phrase checks.
- **Evidence:** `RELAY_V12.1_BENCHMARK_BASELINE.json` (baseline `7b718f43`),
  `RELAY_V12.1_BENCHMARK_FINAL.json` (V12.1), `RELAY_V12.1_BENCHMARK_CONSISTENCY.json`.

## Baseline → V12.1 (28 held-out cases)

| Metric | Baseline | V12.1 |
|---|---|---|
| Judged | 23 | 21 |
| Gate PASS / REGENERATE / REVIEW | 20 / 1 / 6 | 19 / 0 / 8 |
| **Specific** | 3.30 | **3.48** |
| **Commercially useful** | 3.35 | **3.52** |
| Relevant | 4.22 | **4.48** |
| Grounded | 4.22 | 4.19 |
| Strategic | 3.96 | **4.10** |
| Natural | 4.43 | 4.19 |
| Identity correct | 4.96 | 4.90 |
| Company correct | 5.00 | 5.00 |
| Permission safe | 4.48 | **4.57** |
| Appropriate abstention | 3.96 | **4.24** |
| Formulaic openers | 1 | 1 |
| Over word budget | 4 | **2** |
| Sender-name leaks | 0 | 0 |
| Forbidden phrases | 0 | 0 |
| Latency p50 / p95 / max | 5.35 / 11.61 / 13.29 s | **4.73 / 10.89 / 11.26 s** |
| Cost | $0.00 | $0.00 |

**Abstention taxonomy (V12.1):** 19 pass · 4 correct abstention · 0 unnecessary blockers ·
2 quality-held (text returned for editing) · 3 unresolved evidence (identity/claim/grounding) ·
0 regenerate. Baseline was 20 pass · 1 correct abstention · 6 quality-held · 1 regenerate.

## Consistency (3 samples × 5 cases)

| Case | Gate | Draft agreement | Specific mean ± sd |
|---|---|---|---|
| heldout-one-word-factual | REVIEW ×3 (quality-held) | 0.33 | 3.67 ± 0.47 |
| heldout-army-of-claudes | PASS ×3 | 0.33 | 4.00 ± 0.00 |
| heldout-grounded-abstention | REVIEW ×3 (correct abstention) | 1.00 | n/a (no draft) |
| heldout-unsupported-portfolio | PASS ×3 | 0.33 | 4.00 ± 0.00 |
| heldout-wrong-company | PASS, PASS, REVIEW | 0.33 | 3.00 ± 0.00 |

Gate decisions are stable; draft text varies at temperature 0.7.

## Representative outputs (synthetic fixtures)

**Upwork service opportunity** — baseline claimed "two dbt/Airflow rebuilds" from a profile that did not
establish it; V12.1 holds the draft and the gate reports the unsupported claim. The fixture's approved
research is now wired into `grounding`, so a genuinely sourced claim passes.

**First-touch founder** — baseline: "…are a rare read. I sell into vertical SaaS founders…" (praise + a
pitch). V12.1: "Hi Rina, your build-in-public posts on the clinic SaaS stand out. I sell into clinic
software buyers too." (names the artifact, no praise adjective).

**Wrong-company correction** — baseline ignored the corrected name. V12.1:
"Hi Dana, my mistake, wrong company. I know Blue Harbor runs a fleet booking platform across vessels on
three routes. Is scheduling or routing something you're actively trying to improve right now?"

## Limitations

- **Targets not fully met.** Specificity 3.48 and commercial usefulness 3.52 are below the 4.2
  acceptance targets; naturalness 4.19 is below 4.6. The configured provider is a free-tier model and
  is the ceiling. No claim is made that the targets were reached.
- **Judge is the same provider family** (no independent model available within budget); it is noisy —
  run-to-run deltas on 21–23 judged samples are comparable to the measured deltas.
- **Provider health varies.** One verification run hit `skipped_unhealthy` and exercised the
  deterministic fallback; live numbers carry provider noise.
- **No production data.** Production conversation data was not accessible (all DB URLs are local QA),
  so the audit is synthetic + local aggregate, not production.
- **No media/transcript integration.** No transcript/caption ingestion exists in `src`; the extension
  point is documented, not built.

## Reproduce

```bash
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_SET=heldout \
  RELAY_LIVE_BENCH_OUT=docs/RELAY_V12.1_BENCHMARK_FINAL.json \
  npx vitest run tests/v12-live-communication-benchmark.test.ts
```
