# Relay V12.2 — controlled model comparison

- **Date:** 2026-12-09
- **Question:** is the free-tier provider the ceiling for communication quality?
- **Method:** the same 28 frozen held-out cases (`tests/fixtures/v12-live-heldout-cases.json`) through
  the real `streamDraft` path, one provider per arm, identical prompt/evidence/gates. Generation-only
  runs, then **one fixed cross-judge** (`openai/gpt-4o-mini`) scored every arm's drafts so the generation
  provider is the only variable. Evidence: `docs/bench-v122/*.json`.

## Arms

| Arm | Provider / model | Gate PASS / REVIEW | Judged | Specific | Commercially useful | Relevant | Grounded | Strategic | Natural | p50 | p95 | Tokens |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A | opencode / glm-5.3-flash (current default) | 18 / 9 | 23 | 4.52 | 4.13 | 4.65 | 3.61 | 4.43 | 4.13 | 5.88 s | 10.09 s | 87,331 |
| B | openai / gpt-4o-mini | 14 / 13 | 17 | 4.53 | 4.18 | 4.59 | 3.65 | 4.35 | 4.18 | 3.18 s | 5.49 s | 73,025 |
| C | openai / gpt-4.1 | 21 / 6 | 22 | **4.68** | **4.27** | **4.73** | **3.73** | **4.64** | 4.18 | **2.72 s** | **4.24 s** | **69,269** |
| D | groq / gpt-oss-120b | — | — | — | — | — | — | — | — | — | — | — |

**Arm D is invalid:** Groq's JSON mode returns `json_validate_failed` on the draft schema, so the runtime
silently fell back to OpenCode (`provider=opencode` in the output). Do not treat D as a Groq result.

Identity: 0 sender leaks and 0 forbidden phrases in every arm. `permission_safe` was 5.0 (all compliant).

## Findings

1. **The free model is not the ceiling, but the gap is modest.** gpt-4.1 beats the current default by
   +0.16 specific and +0.14 commercial usefulness, and is **faster** (p50 2.72 s vs 5.88 s) and cheaper in
   tokens (69k vs 87k). gpt-4o-mini is statistically level with the free model on quality.
2. **The judge was the biggest lever.** The V12.1 harness judge (opencode/glm, same family) scored the
   *same* OpenCode drafts at specific 3.48; the fixed gpt-4o-mini judge scores them at **4.52**. V12.1's
   reported quality gap was substantially a **judge artifact**, not only a model limit. All V12.1
   deltas should be re-read with this in mind.
3. **Grounding is the real weakness** (3.61–3.73 across all arms) — a context/evidence problem, not a
   model-choice problem. This is the highest-value target for Workstream 2/3.
4. **Cost is not metered.** `src/lib/ai/runtime/index.ts` hardcodes `costPerInputToken/OutputToken = 0`,
   so `costUsd` is always 0. At list prices the gpt-4.1 arm is ≈ $0.26 for 28 cases (~$0.009/draft);
   gpt-4o-mini ≈ $0.02; OpenCode $0. These are estimates, not measured charges.

## Recommendation

Do **not** silently switch providers. The evidence supports gpt-4.1 for quality-critical drafts, but it
is paid and the runtime does not meter spend. Keep the current default and expose an explicit, env-gated
draft-model override (`SCOUT_AI_LUNA_MODEL` already does this for the OpenAI arm) so the owner can opt in
with cost visibility. Prefer fixing grounding (Workstream 2/3) before paying for a model.

## Reproduce

```bash
T=$(mktemp -d)
for spec in "opencode|SCOUT_AI_PREFERRED_PROVIDER=opencode" \
            "gpt41|SCOUT_AI_PREFERRED_PROVIDER=openai SCOUT_AI_LUNA_MODEL=gpt-4.1"; do
  name=${spec%%|*}; env ${spec#*|} RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_SET=heldout \
    RELAY_LIVE_BENCH_JUDGE=0 RELAY_LIVE_BENCH_OUT=$T/$name.json \
    npx vitest run tests/v12-live-communication-benchmark.test.ts
done
```
