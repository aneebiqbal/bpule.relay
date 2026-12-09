# Relay V12.2 — execution backlog

Baseline: PR #101 head `668bb8f1` (V12.1). V12.2 adds the communication-brief, product
intelligence, marketing mode, objective/mode selector, Upwork scope alignment, a frozen v122
held-out set and a controlled model comparison.
Production `/api/version` = `80e874a0` (V7.2, deploy idle). Remote `main` = `754785b6`.
Production data access: **BLOCKED** (all DB URLs local QA; no VPS SSH / DDL DSN).

## Done (V12.2)
- [x] Migration verdicts: `0044` SKIP (writes `auth.users`, FK now points at `neon_auth."user"`),
      `0079` SKIP (safe/conditional), `0080` DO NOT APPLY blindly (`portfolio_projects.profile_id`
      NOT NULL depends on `0044`). Runner applies each file in its own transaction and continues;
      `activate.sh` aborts on exit 1. `RELAY_SKIP_MIGRATIONS=0044,0079,0080` still required.
- [x] Canonical communication brief (`src/lib/ai/brief.ts`, 400-token ceiling) injected into
      `buildUserPrompt`; scattered lead/profile/history lines removed.
- [x] Product intelligence on the existing versioned knowledge base (`company_knowledge_entries`
      + revisions, additive JSONB `product`). Admin CRUD/approve/archive/version + rep read
      (`GET /api/products`). Migration `20261214000000_v122_company_products.sql`.
- [x] Marketing mode: objective + mode selector in the composer, product picker in Marketing mode,
      approved claims + prohibited claims wired into the brief. A product never overrides a
      decline/opt-out/suppression/closure, and is silent unless mode=commercial + a commercial
      objective + a warranted message.
- [x] Upwork `followup` / `message` acting-as aligned with `reply` (manager in scope, rep self,
      cross-org 404 before scope).
- [x] Frozen v122 held-out set: 42 cases, disjoint from dev (51) and V12.1 held-out (28); all 18
      required families. `RELAY_LIVE_BENCH_SET=v122heldout`, `RELAY_LIVE_BENCH_ABLATE=brief|evidence|prompt|none`.
- [x] Controlled model comparison (4 arms, fixed cross-judge): see `docs/RELAY_V12.2_MODEL_BENCH.md`.

## Key finding (model comparison)
The free-tier model is **not** the ceiling, but the gap is modest: gpt-4.1 > opencode/glm on
specific (4.68 vs 4.52), commercial usefulness (4.27 vs 4.13), gate pass rate (21/28 vs 18/28)
and latency (p50 2.7 s vs 5.9 s). The larger effect was the **judge**: V12.1's same-family judge
depressed the same drafts by ~1 point. Grounding (3.6–3.7) is model-independent and is the real
weakness. Groq's JSON mode fails and silently falls back — not a viable arm.

## Blocked / not done
- [ ] Production conversation-data audit (no read-only prod DB/SSH).
- [ ] Media/transcript integration (no ingestion exists in `src`).
- [ ] Product marketing UI acceptance (browser) — backend wired, no E2E yet.
- [ ] Independent judge model (judge is gpt-4o-mini; opencode fallback).
- [ ] Deploy (owner-gated: Vercel app, Aiven DDL DSN, VPS SSH, snapshot).
- [ ] `v122-recruiter-rates` fixture expects no rate-card/pricing mention when declining to a
      recruiter; both arms mention it. Reported, not tuned.

## Verification
- tsc clean · eslint 0 errors · build green.
- Full suite: see release-candidate run.

---

# V12.3 — evidence intelligence, cost-aware brain & release

Baseline `f230772a`; V12.3 head `e1986160`. Production `/api/version` = `80e874a0` (V7.2, idle).

## Done
- [x] **Cost metering** — real per-model pricing indexed from the provider registries;
      `costPerToken=0` removed; usage + estimated cost captured; atomic budget
      reserve/settle/release across retries and regeneration; unknown pricing fails closed
      (`RELAY_AI_ALLOW_UNKNOWN_PRICING`); six classified provider failures; actual model
      recorded separately from the selected model.
- [x] **Cost-aware routing** — `RELAY_AI_ROUTING=free-first|balanced|quality-first|explicit`;
      paid providers require `RELAY_AI_PAID_APPROVED=1`; default free-first.
- [x] **Claim-level grounding** — deterministic claim extraction + verification with exact
      excerpts; critical claims (identity/money/achievements) hard-fail, vague sender/
      capability claims get one regeneration.
- [x] **Evidence intelligence** — stable refs, source authority, freshness, verification,
      exact excerpts, contradictions, facts-vs-hypotheses in the brief; approved knowledge
      added to claimable text/numbers.
- [x] **Brief fix** — objective now honors the strategy plan (was defaulting every case to a
      service pitch, contradicting the strategy); explicit "no approved overlap" instruction.
- [x] **Transcript/document context** — bounded (4000 chars), attributed, cached, labelled
      "USER-PROVIDED CONTEXT — NOT VERIFIED EVIDENCE"; `/api/leads/[id]/context` GET/POST.
- [x] **Preparation Details** — collapsed disclosure for evidence attribution, routing, cost.
- [x] **Evaluation reliability** — v123 frozen set (39), `RELAY_LIVE_BENCH_JUDGE_MODEL`,
      `RELAY_LIVE_BENCH_JUDGE_FILE`, `RELAY_LIVE_BENCH_AB` paired mode; judge-bias measured;
      recruiter fixture retargeted; judge given the sender's approved profile.
- [x] **Production evidence** — per-migration read-only SQL checklists; V12.2 migration is
      safe to apply, 0044/0080 must hand-run, 0079 safe to skip.

## Results (v123 frozen, fixed judge)
Specific **4.79** · Grounded **4.63** · Relevant **4.88** · Strategic **4.79** · Commercial
**4.29** · Identity/permission **5.00** · 0 leaks / 0 forbidden / 0 unnecessary blockers.
Latency p50 8.8 s / p95 18.1 s on this run (target missed; judge ran inline).

## Blocked / not done
- [ ] Production data audit + deploy (no prod DB/SSH credentials).
- [ ] Streaming token usage (estimated and labelled).
- [ ] Redis/DB-backed budget persistence (in-memory seam).
- [ ] Product marketing browser E2E (backend wired; controls verified).
- [ ] Independent judge model beyond gpt-4o-mini.
