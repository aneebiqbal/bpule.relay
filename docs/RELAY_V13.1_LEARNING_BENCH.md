# V13.1 — Communication-Preference Learning Benchmark

Agent 5 deliverable for Relay V13.1. Implements the learning-effectiveness
benchmark described in `docs/RELAY_V13.1_CONTRACT.md` §1.

**Status: pending integration.** The deterministic harness and the held-out
fixture are committed and green on `v131-a5`. The LIVE paired run (real
generation + the real `src/lib/relay/learning.ts` + a disposable database) is
written but cannot execute until Agent 2 merges the service and migration. No
before/after numbers are reported here yet — they are filled in by the
integrator from the run report.

## What it measures

One manager-approved communication preference is recorded once, then the
benchmark asks four questions on **new, held-out** prospects:

1. **Relevant application** — does a different prospect in the same
   org / sending profile / channel / objective get the improvement?
2. **Unintended application** — does a prospect on a different sending profile
   (same org) or a different org stay unaffected?
3. **Reversibility** — after revoke, does the preference stop reaching the
   prompt and does behaviour revert?
4. **Cost of the win** — context token growth, generation latency, AI cost and
   human editing effort.

## Method

```
before generations (relevant, unrelated-profile, cross-org)
        │
        ▼
teaching generation ──► genuine weakness observed (generic: recipient artifact missing)
        │
        ▼
manager-approved alternative ──► recordCommunicationPreference (once)
        │
        ├─ service assertions: relevant scope returns it; unrelated profile and cross-org do not
        ▼
after generations (same three cases)
        │
        ├─ assert relevant marker applied + prompt token growth
        ├─ assert unrelated / cross-org prompts did NOT grow
        ▼
revoke ──► assert relevant scope no longer returns it + prompt shrinks
        │
        ▼
post-revoke generation (relevant case)
```

The teaching case is **not** the case used to assert application. Application is
asserted on a different relevant prospect, so the measurement is not
memorisation of the teaching draft.

### Two layers

- **Deterministic (always runs, no model calls, no DB).** Validates the fixture
  shape/provenance and the contract's scoping + bounding rules against an
  in-memory reference store (`LocalLearningStore`). This is what makes the
  branch compile and pass before Agent 2's module exists.
- **LIVE (`RELAY_V131_LEARNING_BENCH=1`).** Real `streamDraft` generations, real
  learning service, real disposable Postgres. Writes
  `docs/RELAY_V131_LEARNING_BENCH.json`.

The real service is loaded by absolute path
(`import(pathToFileURL(src/lib/relay/learning.ts))`) rather than a literal
`@/lib/relay/learning` specifier. A literal import would fail to resolve on this
branch and take the deterministic tests down with it; the computed specifier
keeps the same module target after the merge.

## Fixture provenance

`tests/fixtures/v131-learning-cases.json` — version `v131-learning-heldout-1`,
seed `v131-20261210-9c4e`.

- **7 synthetic cases**, frozen before any V13.1 learning change.
- **Disjoint** from `v12-live-communication-cases.json` (51 dev),
  `v12-live-heldout-cases.json` (28), `v122-live-heldout-cases.json` (42) and
  `v123-live-heldout-cases.json` (39). A deterministic test asserts no id
  collision.
- **Not used for tuning.** No V13.1 prompt, service or threshold was adjusted
  against these cases.
- **No private / unauthorized data.** All names, companies and signals are
  invented. No production record is read.
- Cases: one teaching case, three relevant prospects (same org / profile /
  channel / objective), one unrelated-profile prospect, one
  unrelated-objective prospect, one cross-org prospect.

The recorded preference (category `generic`):

> Open by naming the recipient's specific technical artifact or migration (for
> example their Airflow-to-Dagster move) in the first sentence. Do not open with
> a generic compliment, `I noticed`, or `I saw your profile`.

Scope: org `v131-org-a`, profile `v131-profile-aneeb`, channel `connection`,
objective `technical_exchange`.

## Metrics and how each is measured

| Metric | Instrument | Notes |
| --- | --- | --- |
| Relevant preference application | marker present in the after draft + prompt token growth | marker is the recipient's specific artifact |
| Unintended preference application | `retrieveCommunicationPreferences` for unrelated/cross-org scopes + prompt token growth | hard assertion: unrelated prompt growth < relevant prompt growth |
| Factual grounding | blinded judge `grounded` (1–5) | optional (`RELAY_V131_LEARNING_BENCH_JUDGE=0` skips) |
| Identity accuracy | blinded judge `identity_correct`; deterministic sender-leak check in the draft greeting | |
| Commercial appropriateness | blinded judge `commercially_useful` (1–5) | |
| Human editing effort | `computeEditDelta(draft, approvedAlternative).editDistance` (characters) | smaller after learning = less editing |
| Context token growth | runtime cost-ledger delta around each `streamDraft` | real recorded tokens |
| Generation latency | wall clock around each `streamDraft` | includes prompt build + gate; real recorded |
| AI cost | `DraftCallLog.estimatedCostUsd` | estimate from the runtime call log, labelled as such |

### Measured before/after

**Pending integration.** The integrator runs the LIVE command below and pastes
the `aggregate` block from `docs/RELAY_V131_LEARNING_BENCH.json` here. No
numbers are claimed until that run exists.

## Reproduce

Prerequisites: Agent 2's `src/lib/relay/learning.ts` and migration
`20261215010000_v131_communication_preferences.sql` applied to a **disposable**
database; an AI provider key in `.env.local`.

```bash
# deterministic harness only (no model calls, no DB)
npx vitest run tests/v131-learning-benchmark.test.ts

# LIVE paired run (real generation + real learning service)
RELAY_V131_LEARNING_BENCH=1 \
RELAY_TEST_DATABASE=1 \
npx vitest run tests/v131-learning-benchmark.test.ts
```

Optional env:

```bash
RELAY_V131_LEARNING_BENCH_ONLY=v131-teach-ingestion-migration,v131-relevant-warehouse-cost,v131-unrelated-profile,v131-cross-org
RELAY_V131_LEARNING_BENCH_JUDGE=0                    # skip the blinded judge
RELAY_V131_LEARNING_BENCH_OUT=docs/RELAY_V131_LEARNING_BENCH.json
```

`RELAY_TEST_DATABASE=1` plus a non-production `DATABASE_URL` /
`SERVICE_DATABASE_URL` is enforced by `assertLiveTestIsolation()`; a
production-like database name aborts the run.

### Budget

Default run (all 7 fixture cases, 4 used for generation):

- **8 draft generations**: 3 before + 1 teaching + 3 after + 1 post-revoke.
- **Up to 8 blinded judge calls** (one per recorded draft).
- **16 model calls total**, plus 1 `record` + 4 `retrieve` + 1 `revoke` DB
  round-trips. No org-wide or repeated sampling.

The run is bounded and does not loop over the fixture. `RELAY_V131_LEARNING_BENCH_ONLY`
reduces the generation set further.

## Limitations

- **Single sample per case.** One generation per phase; a marker miss can be
  model noise. The strict non-application signal is prompt token growth plus
  service retrieval, which do not depend on wording.
- **Draft-level marker is a proxy.** "Names the artifact" is inferred from the
  artifact keyword appearing in the draft. The token-growth assertion is the
  stronger application signal.
- **Live run depends on Agent 2's brief wiring.** The benchmark calls
  `streamDraft(input, …)` as the V12 benchmark does. If Agent 2 adds a client
  or preference seam to `streamDraft` / `buildCommunicationBrief`, the LIVE
  call site may need the same seam; the deterministic layer is unaffected.
- **`sourceFeedbackId` is null in the LIVE run.** The manager-approved
  alternative is fixture data and the preference is recorded directly. The
  feedback → preference idempotency path is exercised by the deterministic
  reference-store test, not end-to-end.
- **Cost/latency are single-process measurements** on the developer host; they
  are not a load test.
- **The held-out set is small (7).** It is a smoke benchmark for the learning
  loop, not a statistical evaluation of drafting quality.
