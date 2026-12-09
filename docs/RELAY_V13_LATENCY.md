# Relay V13 — Communication Latency & Streaming Usage

Agent 3 (Communication Latency & AI Efficiency), branch `v13-a3`, baseline
`27d5ab3a`. Scope: `src/lib/ai/runtime/**`, `src/lib/ai/cost.ts`,
`src/lib/ai/budget.ts`, `src/lib/ai/streaming-usage.ts`, the two test files and
this doc. No safety check was removed; no dependency added.

## 1. What the V12.3 latency number actually measured

The V12.3 held-out report (`docs/RELAY_V12.3_EVAL.md`) says p50 8.83 s / p95
18.15 s and calls it an upper bound because "the judge ran inline on a paid
model". **That is not what the harness does.** In
`tests/v12-live-communication-benchmark.test.ts`, `runCase` records:

```ts
const start = Date.now()
result = await streamDraft(...)
const latencyMs = Date.now() - start   // line 815
...
if (JUDGE && draft.trim()) {
  const judged = await judgeDraft(c, draft)  // line 848, after the timer
}
```

`latencyMs` is generation-only; the judge is a separate call after the timer and
is never inside it. The 8.83 s run was slow because its **writer** was
`openai` (paid), not because of the judge: `docs/bench-v123/bench-v123-full.json`
reports `provider: "openai"` and 36/39 runs served by `openai`, with
`judgeProvider: "openai"`. The generation-only V12.2 number (~4.6 s p50) and
this run are therefore not contradictory.

The harness needed no fix for judge inclusion. It was extended to report the
runtime phase breakdown (below).

## 2. Real generation-only sample (V13, compact)

Run: 8 cases of the frozen `v123heldout` set, writer `opencode/glm-5.3-flash`
(the free-first default), **judge off**, `RELAY_AI_PHASE_TIMING=1`.

```bash
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_SET=v123heldout RELAY_LIVE_BENCH_LIMIT=8 \
  RELAY_LIVE_BENCH_JUDGE=0 RELAY_AI_PHASE_TIMING=1 \
  RELAY_LIVE_BENCH_OUT=docs/bench-v123/v13-generation-only-8.json \
  npx vitest run tests/v12-live-communication-benchmark.test.ts
```

Raw output: `docs/bench-v123/v13-generation-only-8.json`.

| Metric | Measured | Target |
|---|---|---|
| Runtime generation p50 / p95 | **3.50 s / 6.36 s** | <5 s / <15 s ✓ |
| `streamDraft` end-to-end p50 / p95 | **6.24 s / 14.20 s** | <5 s / <15 s ✗ p50 |
| Provider phase p50 | 3.50 s | — |
| Context / routing / cache / validate / settle / persist | ≤0.4 ms total | — |

Per case (generation is the last attempt only):

| case | end-to-end | generation | attempts | gate |
|---|---|---|---|---|
| v123-firsttouch-fintech-foundry | 8864 ms | 3669 ms | 2 | REVIEW |
| v123-firsttouch-devtools-cto | 14201 ms | 6356 ms | 2 | REVIEW |
| v123-authenticity-voice | 3965 ms | 3348 ms | 1 | PASS |
| v123-authenticity-reference | 4845 ms | 4842 ms | 1 | REVIEW |
| v123-short-answer-cadence | 6872 ms | 3057 ms | 2 | PASS |
| v123-short-answer-quarter | 6241 ms | 2673 ms | 2 | PASS |
| v123-humor-incident-names | 3947 ms | 3498 ms | 1 | PASS |
| v123-humor-studio-bots | 3622 ms | 3100 ms | 1 | PASS |

Gate: 5 PASS · 3 REVIEW · 0 blocked. Cost: $0.00357 total ($0.00045/case), all
provider-reported tokens.

### What the phases show

- **Provider inference is the latency.** p50 3.50 s, p95 6.36 s; everything
  else in the runtime is sub-millisecond. There is no hidden framework tax.
- **Regeneration doubles it.** 4/8 cases ran a second attempt because the
  deterministic gate failed the first draft. Those cases consume two full
  generations; `generationMs` above is only the last one, so the benchmark's
  `overheadP50` (3.57 s) includes the discarded first attempt.
- **The draft path is buffered, not streamed.** `streamDraft` calls the runtime
  with a JSON schema and no `onChunk`, so the provider call is non-streaming
  (`useJson` is true). The runtime's `ttfbMs` is therefore the full response
  time, and the first chunk reaches the client only after generation **and** the
  gate. The 8 ms × 4-char chunk-emission loop then adds ~0.5 s after a PASS.
  This is why end-to-end p50 is 6.24 s even though generation p50 is 3.50 s.
- **First-token target is not met by the current draft path.** A true first
  token would require streaming text into the client while still producing
  gate-checkable JSON. That is a product/path change in `draft-stream.ts`
  (not this agent's file) and is the main remaining seam.

## 3. Changes

### Phase timing (opt-in)

- `src/lib/ai/runtime/phase-timing.ts` (new): `startPhases` / `markPhase` /
  `finishPhases`, plus a last-timing slot for serial benchmarks.
- `src/lib/ai/runtime/index.ts`: marks `context`, `routing`, `cache`,
  `provider`, `validate`, `settle`, `persist`; attaches `phases` and
  `phaseTotalMs` to the returned trace. Disabled unless
  `RELAY_AI_PHASE_TIMING=1`; when disabled `startPhases()` is one env read and
  every mark is a null check. The persisted trace schema is unchanged.
- `tests/v12-live-communication-benchmark.test.ts`: records `phases` /
  `generationMs` per case and reports `phaseTiming` (generation p50/p95,
  overhead p50, per-phase p50/avg).

### Streaming usage and budget settlement

- `src/lib/ai/streaming-usage.ts` (new): `consumeUsageFrame` reads usage from
  OpenAI chat, Anthropic messages and OpenAI responses frames;
  `finalizeStreamUsage` returns provider usage when present and a **labelled**
  character estimate when not; `StreamInterruptedError` carries the partial
  text/usage when a stream dies after emitting content.
- All four providers' `callText`: request `stream_options.include_usage` on the
  OpenAI-compatible chat endpoint (not on Anthropic/responses endpoints), merge
  usage frames, and return `usageReported` true only for real provider counts.
  On interruption after partial output they throw `StreamInterruptedError`.
- `src/lib/ai/runtime/index.ts`: on a partial stream interruption the hold is
  settled against the partial estimate (`recordCost`) instead of being released
  for free. Unknown pricing still fails closed before the call.

Production behaviour is unchanged for the JSON draft path (it never used
`callText`). The streaming path now reports real tokens where the provider
sends them and keeps the estimate labelled where it does not.

## 4. Tests

```bash
npx vitest run tests/ai-cost-metering.test.ts tests/v13-latency.test.ts
# 28 passed
```

- `tests/v13-latency.test.ts` (new): timer is free when disabled; phase order
  and total when enabled; trace carries phases only when enabled.
- `tests/ai-cost-metering.test.ts` (extended): provider-reported usage from a
  streamed final frame settles the reservation to the real cost; a stream that
  dies mid-way records a labelled partial estimate and releases the hold.

## 5. Remaining seams

- **Buffered draft path.** No true first token; see §2. Fixing it means
  changing `streamDraft`/`draft-stream.ts`, which this agent does not own.
- **Evidence/prompt build is upstream of the runtime.** `buildUserPrompt` and
  the gate run before/after the runtime call and are only visible as
  `end-to-end − generation`. The benchmark now reports that delta; it does not
  split prompt assembly from the gate.
- **Only the last attempt's phases are kept.** `generationMs` is the winning
  attempt; earlier regeneration attempts appear in the overhead delta.
- **Budget is still in-memory.** Reserve/settle is correct per process; the
  Redis/DB seam is unchanged.
- **`stream_options.include_usage` is requested on chat-completions streams.**
  If a gateway rejects that field the stream fails; production streaming is
  currently unused, and the field is omitted on Anthropic/responses endpoints.
- **Model was not tuned to the fixture.** This is a measurement of the default
  free-first routing on 8 cases, not an optimisation pass.
