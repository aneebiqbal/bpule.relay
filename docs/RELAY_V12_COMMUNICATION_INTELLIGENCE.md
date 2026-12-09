# Relay V12 — Communication Intelligence & Live-Model Certification

Baseline: PR #100 head `70032e78`. Production `/api/version` = `80e874a0` (V7.2, deploy idle).
This document covers the V12 communication-quality workstream. Production deploy remains owner-gated.

## 1. Method

- **Real generation path.** Every case runs `streamDraft()` — the same function the
  lead composer calls — including the two-attempt quality-gate loop, the deterministic
  fallback and the canonical identity/permission checks. No template substitution.
- **Live provider.** Routed by Runtime V3 (`opencode` → `groq` → `openai`). Observed
  provider: `opencode` / `glm-5.3-flash`, free tier, **$0.00 actual cost**.
- **Deterministic checks.** Recipient named, sender name absent from the greeting,
  forbidden phrases, word budget, formulaic openers.
- **Independent blinded judge.** A second model call scores identity, relevance,
  grounding, strategy, naturalness, specificity, commercial usefulness, abstention
  and permission. The judge never sees the gate reasons.
- **Fixture.** `tests/fixtures/v12-live-communication-cases.json` — 51 stratified
  synthetic scenarios (connection, first DM, short/complex reply, humor, objection,
  authenticity, technical, commercial, decline, deferral, product relevance, Upwork,
  ambiguous evidence, no-action) including the required cases A–L.
- **Harness.** `tests/v12-live-communication-benchmark.test.ts`; enable with
  `RELAY_LIVE_BENCH=1`. Nothing is written to the database.

## 2. Baseline (before)

51 cases, 44 judged.

| Metric | Value |
|---|---|
| Gate PASS / REGENERATE / REVIEW / blocked | 42 / 5 / 3 / 1 |
| Sender-name leaks | 0 |
| Forbidden phrases | 0 |
| Formulaic openers | 0 |
| Judge relevant / natural / strategic | 4.36 / 4.27 / 4.14 |
| Judge identity / company | 4.86 / 4.98 |
| Judge **specific / commercially useful** | **3.16 / 3.18** |
| Latency p50 / p95 / max | 5.51s / 10.29s / 16.37s |
| Cost | $0.00 |

### Defects the baseline exposed

1. **Empty drafts (P0).** `company` was classified `UNSAFE`, so a draft that did not
   name the company was withheld entirely after regeneration — 5 cases returned no text.
2. **Closed / referral mishandled.** "We decided to pause all external work" and
   "went in a different direction" were not refusals; a decline that offered a referral
   was treated as a rejection.
3. **False-positive generic flag.** "I work with event-sourced systems" matched the
   bare `i work with` generic pattern.
4. **Low-value praise and repeated names.** "your CRDT post was a solid read",
   "Hi Okba, fair question, Okba".

## 3. Fixes

- `company` removed from `UNSAFE_KINDS`; the requirement now applies to first-contact
  DMs only (Upwork clients are often anonymous). Exhausted regeneration returns the best
  text with a review state instead of nothing.
- Specificity check restricted to proactive outreach (DM/connection/Upwork); replies and
  closures earn a short human note.
- Intent coverage added for pause/hold/different-direction/no-follow-ups; a decline that
  offers a referral now reopens as `referral`.
- Prompt specificity strengthened (name the specific artifact; never praise adjectives;
  never "I work on similar problems"); the recipient's name is used once, in the greeting.
- Deterministic tells added: empty praise, repeated recipient name, vague shared-work claim.
- The composer now renders the structured `qualityState` (status/action/reasons), not just
  a flat "Why" string.
- The canonical `evaluateCommunication` gate now also runs on the Upwork proposal and
  client-reply paths, which previously bypassed it.

## 4. After

51 cases, 45 judged. (Run before the final budget-guard refinement; `commercial-1`
now passes that one check.)

| Metric | Before | After |
|---|---|---|
| Gate PASS / REGENERATE / REVIEW / blocked | 42 / 5 / 3 / 1 | 38 / 0 / 12 / 1 |
| Empty drafts (not a correct abstention) | 5 | 0 |
| Sender-name leaks | 0 | 0 |
| Forbidden phrases | 0 | 0 |
| Over word budget | 5 | 3 |
| Judge relevant | 4.36 | **4.38** |
| Judge grounded | 3.77 | **3.89** |
| Judge strategic | 4.14 | **4.29** |
| Judge natural | 4.27 | **4.58** |
| Judge **specific** | 3.16 | **3.42** |
| Judge **commercially useful** | 3.18 | **3.36** |
| Judge identity / company | 4.86 / 4.98 | **4.91 / 5.00** |
| Latency p50 / p95 / max | 5.51 / 10.29 / 16.37 s | 5.51 / 11.11 / 13.01 s |
| Cost | $0.00 | $0.00 |

**What changed.** No draft is ever returned empty because of a correctable quality
failure — the rep gets the best text with a review state. More drafts are held for
human review (12 vs 3) because the gate now catches empty praise, repeated names,
vague shared-work claims and unsupported budget assumptions. The remaining withheld
drafts are correct abstentions: explicit opt-out (hard block), closed threads, and a
surveillance opening.

**Before → after examples** (synthetic):

| Case | Before | After |
|---|---|---|
| A (AI objection) | "Hi Okba, fair question. The second half was, the opening was mine. Bad mix on my part." | "Hi Okba, fair question, and yes, that first message was a template. My fault. Your point on distrusting LLM hallucination…" |
| K (Upwork) | *empty draft* (company gate unsafe) | "Silent failures in Airflow usually mean missing task-level alerts plus untested models… I have rebuilt two dbt/Airflow pipelines like this…" (spec 4, com 5) |
| referral | *withheld as a decline* | "Hi Hugo, would be great, thank you. An intro to your brother works well…" (spec 4, com 4) |
| closed-2 | draft produced | withheld — correct abstention |
| dm-1 | *empty draft* | specific reply referencing the event-sourcing question (spec 4, com 5) |

**Latency vs target.** Prepared-context reply p50 5.5s (target <5s, narrowly missed),
p95 11.1s (target <15s, met). One generation call for a normal reply; the second
attempt only on a correctable failure. Cost $0 on the free tier.

## 5. Limitations / honest gaps

- No held-out split; the judge is the same provider family (no independent model).
- The judge occasionally returns booleans for 1–5 fields; the harness retries once and
  drops invalid judgements.
- Production conversation data was not accessible (no read-only production DB/SSH), so
  failure rates are measured on synthetic scenarios, not real client threads.
- No video/audio transcription integration; `application_documents` exists for Upwork
  attachments but no media analysis is wired.
- Upwork proposal/reply still use their own prompts (now gated), not the single
  `baseDraftSystem` authority.
