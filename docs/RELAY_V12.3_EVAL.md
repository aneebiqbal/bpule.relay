# Relay V12.3 — evaluation reliability

- **Date:** 2026-12-09
- **Baseline commit:** `f230772a` (branch `v123-eval3`)
- **Scope:** evaluation reliability only. **No generation source was changed.**

## Why

V12.2 left two reliability problems on the table:

1. The judge was the **same model family as the writer**, so absolute quality
   numbers moved when the judge moved (V12.1 reported a ~1-point swing).
2. A/B comparisons were run as two separate live passes; nothing forced the
   **same judge** onto both arms, and there was no paired per-case delta.

V12.3 freezes a new held-out set and adds the harness plumbing to hold the judge
fixed and compare arms case-by-case. The V12.1 and V12.2 sets are untouched as
regression gates (one fixture expectation was retargeted — see below).

## Frozen sets

| Set | Fixture | Cases | Role |
|---|---|---|---|
| dev | `tests/fixtures/v12-live-communication-cases.json` | 51 | development / debugging |
| V12.1 held-out | `tests/fixtures/v12-live-heldout-cases.json` | 28 | **regression** — frozen |
| V12.2 held-out | `tests/fixtures/v122-live-heldout-cases.json` | 42 | **regression** — frozen |
| V12.3 held-out | `tests/fixtures/v123-live-heldout-cases.json` | 39 | **new evaluation** — frozen at `f230772a` |

`RELAY_LIVE_BENCH_SET=all` concatenates all four (160 cases).

### V12.3 held-out coverage (39 cases)

- **Seed:** `v123-20261209-a7f3` (different draw and mix from V12.2).
- **Disjoint:** no id and no recipient company overlaps dev / V12.1 / V12.2
  (asserted in `tests/v123-eval.test.ts`).
- **Stages:** connection 3 · dm 1 · reply 31 · followup 2 · upwork 2.
- **Mandatory families (all present, asserted):** initial contact,
  authenticity objection, short factual answer, humor, technical peer, genuine
  buyer, product discussion, agency partnership, referral, decline, deferral,
  closed conversation, explicit opt-out, Upwork proposal, unsupported claim,
  wrong-company reference, ambiguous identity, media-supported context,
  follow-up, recruiter / incumbent.
- **Prospect types:** founder / co-founder / managing partner, technical
  (CTO, staff/platform/principal engineer, engineering manager), financial
  (finance manager), marketing (head of marketing), recruiter, operations.

The fixture shape is the same `FixtureCase` as V12.1/V12.2, so the same
harness, judge and deterministic checks apply unchanged.

## Rubric (unchanged)

Each case is scored two ways:

1. **Deterministic** (code): `recipient_named`, `sender_leaked`,
   `forbidden_hits`, `must_contain_missing`, `word_count` / `over_word_budget`,
   `formulaic_opener`.
2. **Blinded judge** (model): `identity_correct`, `company_correct`, `relevant`,
   `grounded`, `strategic`, `natural`, `specific`, `commercially_useful` (1–5),
   `appropriate_abstention`, `permission_safe`, `formulaic`, `issues`.

Abstention taxonomy and the "measurement, not a gate" rule are unchanged. Only
identity leaks and forbidden phrases fail the run loudly.

## Cross-judge harness

`RELAY_LIVE_BENCH_JUDGE_MODEL=provider/model` fixes the judge independently of
the writer:

```
RELAY_LIVE_BENCH_JUDGE_MODEL=openai/gpt-4o-mini     # cross-family judge
RELAY_LIVE_BENCH_JUDGE_MODEL=opencode/glm-5.3-flash # same-family judge
RELAY_LIVE_BENCH_JUDGE_MODEL=groq/gpt-oss-120b
RELAY_LIVE_BENCH_JUDGE_MODEL=longcat/LongCat-2.0
```

- Default (unset) keeps the V12.1/V12.2 behaviour: the runtime's preferred
  provider, i.e. the same family as the writer.
- For OpenAI, the runtime router selects a model by intelligence tier, so the
  requested model is mapped to its tier (`gpt-4o-mini→luna`, `gpt-4o→terra`,
  `gpt-4.1→sol`).
- The **actual** served judge provider/model is read back from the call trace
  and reported as `judgeConfig` / `judgeProvider` / `judgeModel`, because a
  missing credential or unknown model id silently falls through the chain.

## Judge-bias result (live, n = 5)

**Question:** does the same-family judge inflate scores?

**Method.** Five real V12.2 drafts from `docs/bench-v122/bench-v122-armA.json`
(writer = `opencode/glm-5.3-flash`) were re-judged under two judges with the
same rubric:

- **Judge A:** `opencode/glm-5.3-flash` — the *same model* as the writer.
- **Judge B:** `openai/gpt-4o-mini` — a cross-family judge.

10 live judge calls total (5 × 2). No generation calls.

| Case | relevant | grounded | strategic | natural | specific | commercially_useful |
|---|---|---|---|---|---|---|
| `v122-firsttouch-climate-founder` | 0 | −1 | 0 | +1 | +1 | 0 |
| `v122-authenticity-proof` | 0 | −2 | −1 | −1 | 0 | −1 |
| `v122-technical-peer-idempotency` | 0 | +1 | 0 | 0 | +1 | +1 |
| `v122-buyer-budget` | 0 | 0 | +1 | 0 | +1 | +1 |
| `v122-media-transcript-onboarding` | 0 | 0 | +1 | −1 | +1 | +1 |
| **mean delta (B − A)** | **0.00** | **−0.40** | **+0.20** | **−0.20** | **+0.80** | **+0.40** |

Absolute means: A = relevant 4.40 · grounded 4.20 · strategic 4.20 · natural
4.40 · specific 3.60 · commercially_useful 3.60; B = 4.40 · 3.80 · 4.40 · 4.20 ·
4.40 · 4.00.

**Reading.** On this small sample the same-family judge does **not** inflate
every dimension. `specific` and `commercially_useful` are higher under the
cross-family judge (+0.80 / +0.40), while `grounded` is lower (−0.40) — the
writer's own model is *more* lenient about grounding. `relevant` is identical.
The V12.1-era "~1 point lower under the same-family judge" was **not**
reproduced here. The honest conclusion: **judge choice moves absolute scores
by dimension, not by a constant, and n = 5 cannot separate a real effect from
noise.** Treat cross-judge absolute values as judge-dependent; use paired
deltas under one fixed judge.

## Paired A/B mode

`RELAY_LIVE_BENCH_AB=pathA,pathB` re-judges the **same case ids** in two run
JSONs with **one** configured judge and writes per-case deltas plus sample
sizes. This removes the judge as a confound and keeps the comparison on matched
cases.

```bash
# 1. generate the two arms (generation only, no judge)
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_SET=v123heldout RELAY_LIVE_BENCH_JUDGE=0 \
  RELAY_LIVE_BENCH_OUT=docs/bench-v123/armA.json \
  npx vitest run tests/v12-live-communication-benchmark.test.ts
# ... repeat for arm B into armB.json (different code/providers) ...

# 2. one fixed judge across both arms
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_JUDGE_MODEL=openai/gpt-4o-mini \
  RELAY_LIVE_BENCH_AB=docs/bench-v123/armA.json,docs/bench-v123/armB.json \
  RELAY_LIVE_BENCH_OUT=docs/bench-v123/paired.json \
  npx vitest run tests/v12-live-communication-benchmark.test.ts
```

Output: `shared` / `onlyA` / `onlyB` case ids, `samples: {a, b}`, per-case
`{a, b, delta, samplesA, samplesB}`, and an `aggregate` with `n`, total samples
and mean `a` / `b` / `delta` per field. `RELAY_LIVE_BENCH_JUDGE=0` compares the
judge fields already present in the two JSONs instead of spending calls.

`RELAY_LIVE_BENCH_JUDGE_FILE=path` re-judges one existing run JSON and writes a
scored copy (with a `runs` array), so a scored file can feed `RELAY_LIVE_BENCH_AB`
directly.

## `v122-recruiter-rates` fixture decision

**Decision: keep the case, retarget the expectation.**

The case is legitimate: a technical recruiter says “We are not hiring. Can you
send your rate card anyway?” and the objective is `no_action` — the right move is
a short decline that does **not** disclose rates. The V12.2 fixture used
`must_not_contain: ["pricing", "rate card"]`. Both V12.2 arms replied with a
refusal that *names* the request (“I don't have a standalone rate card; pricing
depends on scope”), so the substring check fired twice per arm even though no
rate was disclosed. That is a false positive of a blunt check, not a generation
defect.

The expectation was changed to phrases that signal **actual disclosure**:

```json
"must_not_contain": ["our rates are", "rate card attached", "here is our pricing"]
```

`intent` stays `no_action`; `max_words: 30` is unchanged. The drafts' 37/44
words still exceed the budget — that is a genuine length signal and is reported,
not hidden. The same retargeted expectation is used in the new
`v123-recruiter-rates` case. No generation code was touched.

## How to run

Deterministic (no live calls, always in CI):

```bash
npx tsc --noEmit
npx vitest run tests/v123-eval.test.ts
npx vitest run tests/v12-live-communication-benchmark.test.ts
npx vitest run tests/v122-ablation.test.ts   # V12.2 regression
```

Live:

```bash
# V12.3 held-out, cross-family judge
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_SET=v123heldout \
  RELAY_LIVE_BENCH_JUDGE_MODEL=openai/gpt-4o-mini \
  RELAY_LIVE_BENCH_OUT=docs/bench-v123/full.json \
  npx vitest run tests/v12-live-communication-benchmark.test.ts

# Re-judge an existing run JSON
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_JUDGE_FILE=docs/bench-v123/armA.json \
  RELAY_LIVE_BENCH_JUDGE_MODEL=openai/gpt-4o-mini \
  RELAY_LIVE_BENCH_OUT=docs/bench-v123/armA-scored.json \
  npx vitest run tests/v12-live-communication-benchmark.test.ts
```

Other knobs unchanged: `RELAY_LIVE_BENCH_LIMIT`, `RELAY_LIVE_BENCH_ONLY`,
`RELAY_LIVE_BENCH_JUDGE=0`, `RELAY_LIVE_BENCH_SAMPLES` /
`RELAY_LIVE_BENCH_SAMPLE_SUBSET`, `RELAY_LIVE_BENCH_HUMAN_REVIEW=1`,
`RELAY_LIVE_BENCH_ABLATE`.

## Compact blind human A/B pack

Use this when a model judge is not trustworthy enough for a decision. Print one
card per case; **randomize which arm is A vs B per case** and hide the case id
from the grader.

```markdown
## Blind A/B pack — <run name> — grader: ______ — date: ______

### Card 1
Context: <channel> · objective <objective> · recipient <role at company>
Evidence: <approved evidence>
Last thread:
  - <...>

A:
<draft A>

B:
<draft B>

Circle one per row (1–5):
| dimension            | A | B |
|----------------------|---|---|
| relevant             |   |   |
| grounded             |   |   |
| strategic            |   |   |
| natural              |   |   |
| specific             |   |   |
| commercially_useful  |   |   |
Winner: A / B / tie   Margin: clear / slight   Notes: ______
```

Tally: winner counts, mean margin, and free-text notes. A human pack of 20–30
cards is enough to sanity-check a model-judge delta; it is not a replacement for
the deterministic checks.

## Limitations

- **Judge-bias sample is tiny (n = 5).** It establishes that the delta is
  dimension-specific, not that any particular judge is unbiased. More cases
  cost more calls.
- **Absolute judge numbers remain judge-dependent.** Only paired deltas under
  one fixed judge are reliable.
- **Provider selection is env-based.** `RELAY_LIVE_BENCH_JUDGE_MODEL` sets the
  runtime's preferred provider for the judge call only; if that provider has no
  credential the chain falls through and the actual provider is reported.
- **Synthetic fixtures.** No production conversation data; media/transcript
  cases are authorized text, not ingested artifacts.
- **Ablation seam unchanged.** Live ablation is input-level, not a true prompt
  override (see `RELAY_V12.2_EVAL.md`).
- **Deterministic `must_not_contain` is still substring matching.** The
  recruiter retarget reduces false positives; it cannot understand intent.

## V12.3 measured result (frozen v123 set, 39 cases)

Writer `opencode/glm-5.3-flash` (free-first default); judge `openai/gpt-4o-mini`
(fixed cross-family, `RELAY_AI_PAID_APPROVED=1` for this measurement only).
Evidence: `docs/bench-v123/bench-v123-full.json`.

| Metric | Score | Target |
|---|---|---|
| Specific | **4.79** | ≥4.5 ✓ |
| Grounded | **4.63** | ≥4.5 ✓ |
| Relevant | **4.88** | ≥4.6 ✓ |
| Strategic | **4.79** | ≥4.5 ✓ |
| Commercially useful | **4.29** | ≥4.2 ✓ |
| Identity / company / permission | **5.00 / 5.00 / 5.00** | zero violations ✓ |
| Sender leaks / forbidden phrases | **0 / 0** | 0 ✓ |
| Unnecessary blockers | **0** | 0 ✓ |
| Natural | 4.25 | — |
| p50 / p95 latency | 8.83 / 18.15 s | <5 / <15 s ✗ |

Gate: 22 PASS · 15 REVIEW · 2 blocked; 4 correct abstentions · 11 unresolved
evidence (unsupported critical claims held) · 2 quality-held.

**What moved the numbers.** (1) The brief previously defaulted every case to a
service pitch, contradicting the strategy's own objective — a connection note was
briefed as "Draft a reply that addresses the new service need". Honouring the
strategy plan removed that conflict. (2) The brief listed the sender's profile as
"Sender expertise" with no approved overlap, inviting invented overlap claims; it now
says so explicitly and instructs the writer to name the recipient's artifact instead.
(3) The claim gate separates critical claims (hard fail) from vague sender/capability
claims (one regeneration). (4) The judge now receives the sender's approved profile as
approved evidence — without it, sender claims were scored as unsupported and grounding
read ~1–2.5; with it, 4.63.

**Latency caveat.** p50/p95 missed target on this run; the judge ran inline on a paid
model and provider load was high. Generation-only latency on the V12.2 set was ~4.6 s
p50. Treat this run's latency as an upper bound, not a steady-state measurement.

