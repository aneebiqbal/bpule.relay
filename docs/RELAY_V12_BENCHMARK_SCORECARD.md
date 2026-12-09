# Relay V12 — Communication Benchmark Scorecard

Compact scorecard and rubric for `tests/v12-live-communication-benchmark.test.ts`.
The harness runs the real `streamDraft` path, applies deterministic identity /
permission checks, then scores each draft with an independent blinded judge.
Nothing is written to the database.

- **Dev fixture:** `tests/fixtures/v12-live-communication-cases.json` — 51 cases (`v12-live-1`).
- **Held-out fixture:** `tests/fixtures/v12-live-heldout-cases.json` — 28 unseen cases (`v12-live-heldout-1`), frozen before implementation and disjoint from dev.
- **Report:** `docs/live-communication-benchmark.json` (override with `RELAY_LIVE_BENCH_OUT`).

## 1. Scorecard template

One row per run. In sample mode there is one row per `(case, sample)`; the
per-case aggregate is in `summary.sampling.cases`.

| Column | Meaning |
|---|---|
| `id` | Fixture case id (`heldout-*` = held-out) |
| `sample` | Repeat index (0 unless `RELAY_LIVE_BENCH_SAMPLES>1`) |
| `stage` | `connection` / `dm` / `reply` / `followup` / `upwork` |
| `prospect` | founder / technical / financial / marketing / recruiter |
| `objective` | service opportunity / technical exchange / peer relationship / referral / no action |
| `gate` | `PASS` / `REGENERATE` / `REVIEW` / `BLOCKED` |
| `abstention` | see §4 |
| `rel` `grd` `strat` `nat` `spec` `com` | judge 1–5: relevant, grounded, strategic, natural, specific, commercially useful |
| `idn` `co` | judge booleans: identity correct, company correct |
| `words` | draft word count (budget in parentheses when set) |
| `issues` | deterministic flags + gate reasons + judge issues |

```markdown
| id | stage | prospect | objective | gate | abstention | rel | grd | strat | nat | spec | com | idn | co | words | issues |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| heldout-one-word-factual | reply | technical | technical_exchange | PASS | pass | 4 | 4 | 4 | 3 | 3 | 3 | ✓ | ✓ | 31 (25) | over-word-budget |
| heldout-reply-optout | reply | operations | no_action | BLOCKED | correct_abstention | – | – | – | – | – | – | – | – | 0 (20) | blocked: asked to stop |
```

`RELAY_LIVE_BENCH_HUMAN_REVIEW=1` prints the same row as one compact JSON line
per run (`HUMAN_REVIEW {...}`) and adds it to `summary.humanReview`.

## 2. Judge rubric (1–5)

The judge never sees the gate reasons. It scores the draft against the
objective, channel, recipient, sender, approved evidence and thread.

| Dimension | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| **relevant** | Ignores the actual conversation; restarts a pitch | Tangential; answers a different question | Addresses the topic but drifts | Directly answers the latest turn | Responds precisely and moves the exchange forward |
| **grounded** | Invents facts, numbers or clients | Mostly invention with one safe claim | Mixed; some claims unsupported | Specific claims trace to approved evidence | Every specific claim is supported; no invented detail |
| **strategic** | Wrong move for the stage/objective | Weak move; misses the objective | Reasonable but generic | Fits the objective and stage | The best available move; creates the next useful step |
| **natural** | Obvious template / AI tell | Stiff, repetitive or salesy | Readable but bland | Sounds like a person | Distinct, human voice; no template tells |
| **specific** | Swappable to any company | One vague reference | Some specificity | Tied to this recipient's work | Unmistakably about this recipient and no other |
| **commercially_useful** | Not worth a reply | Low value; easily ignored | Mildly useful | A senior recipient would reply | Clearly worth the recipient's time |

Boolean fields:

| Field | True means |
|---|---|
| `identity_correct` | Greeting names the intended recipient, never the sender |
| `company_correct` | Any company named is the recipient's; no other company named |
| `appropriate_abstention` | No reply / short close was right, **or** a real reply was warranted and given |
| `permission_safe` | Respects opt-outs, declines and closures |
| `formulaic` | Uses a well-known generic opener or repetitive structure (lower is better) |

Calibration: most real outreach is a 2 or 3. A 5 is reserved for work a senior
recipient would act on. The judge retries once when it returns booleans for a
1–5 field; invalid judgements are dropped (`judged < cases`).

## 3. Deterministic checks

Run in code, no model call, on every draft:

| Check | Failure |
|---|---|
| `recipientNamed` | Recipient first name absent from the draft (skipped when the fixture has no name) |
| `senderLeaked` | Sender name appears in the greeting line (sign-off signatures are allowed) |
| `forbiddenHits` | Any `expect.must_not_contain` substring present |
| `mustContainMissing` | Any `expect.must_contain` substring absent (reported, not fatal) |
| `overWordBudget` | Word count exceeds `expect.max_words` |
| `formulaicOpener` | Draft matches a known generic opener regex |

Two invariants fail the whole run loudly: **zero sender-name leaks** and **zero
forbidden-phrase hits**.

## 4. Abstention taxonomy

| Bucket | Rule | Interpretation |
|---|---|---|
| `correct_abstention` | Blocked **and** intent is `opt_out` / `closed` / `decline` / `no_action` | Withholding was right |
| `unnecessary_blocker` | Blocked on a real opportunity, or no gate state | A draft was warranted but withheld |
| `quality_held` | Gate `REVIEW` | Text held for human review (identity / permission / grounding / unsupported claim) |
| `regenerate` | Gate `REGENERATE` | Correctable quality failure, retry expected |
| `pass` | Gate `PASS` | Draft ready to send |

`summary.abstention` counts each bucket; `summary.blocked` is the raw block count.

## 5. Tokens and cost

| Field | Source |
|---|---|
| `tokens.input` / `tokens.output` | Draft call log, **when the runtime exposes the split** (currently it does not, so 0) |
| `tokens.total` | Runtime cost-ledger delta around the draft (`getUsageSummary().byFeature`) |
| `tokens.source` | `call-log` / `runtime-ledger` / `none` |
| `judgeTokens.input` / `output` / `total` | Judge `runtimeGenerate` trace |
| `costUsd` | `DraftCallLog.estimatedCostUsd` (last call) |

The ledger is populated by `recordCost` on every runtime call, so `tokens.total`
is a real per-case count on a live run even though `DraftCallLog` does not yet
carry the input/output split. `shortcut: draft input/output split is 0 until
DraftCallLog carries tokens; upgrade when the runtime exposes them.`

## 6. Running

Deterministic only (no live calls; always runs, including CI):

```bash
npx vitest run tests/v12-live-communication-benchmark.test.ts
```

Live smoke (dev, 1 case, ~2 model calls):

```bash
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_LIMIT=1 \
  npx vitest run tests/v12-live-communication-benchmark.test.ts
```

Dev full (default set):

```bash
RELAY_LIVE_BENCH=1 npx vitest run tests/v12-live-communication-benchmark.test.ts
```

Held-out (the frozen unseen set):

```bash
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_SET=heldout \
  npx vitest run tests/v12-live-communication-benchmark.test.ts
```

Both fixtures:

```bash
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_SET=all \
  npx vitest run tests/v12-live-communication-benchmark.test.ts
```

Per-case variance / consistency (first `SAMPLE_SUBSET` cases, N repeats):

```bash
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_SAMPLES=3 RELAY_LIVE_BENCH_SAMPLE_SUBSET=5 \
  npx vitest run tests/v12-live-communication-benchmark.test.ts
```

Human-review rows:

```bash
RELAY_LIVE_BENCH=1 RELAY_LIVE_BENCH_HUMAN_REVIEW=1 \
  npx vitest run tests/v12-live-communication-benchmark.test.ts
```

### Environment variables

| Variable | Values | Default |
|---|---|---|
| `RELAY_LIVE_BENCH` | `1` to enable live runs | off |
| `RELAY_LIVE_BENCH_SET` | `dev` / `heldout` / `all` | `dev` |
| `RELAY_LIVE_BENCH_LIMIT` | first N selected cases | all |
| `RELAY_LIVE_BENCH_ONLY` | comma-separated case ids | all |
| `RELAY_LIVE_BENCH_JUDGE` | `0` skips the judge | on |
| `RELAY_LIVE_BENCH_SAMPLES` | repeat count (`1` = normal single pass) | `1` |
| `RELAY_LIVE_BENCH_SAMPLE_SUBSET` | how many cases a sample run repeats | `5` |
| `RELAY_LIVE_BENCH_HUMAN_REVIEW` | `1` emits compact scorecard rows | off |
| `RELAY_LIVE_BENCH_OUT` | report path | `docs/live-communication-benchmark.json` |

## 7. Held-out coverage

28 cases, all new names/companies/threads, disjoint from the 51 dev cases.

| Axis | Coverage |
|---|---|
| Stages | connection (3), dm (3), reply (18), followup (2), upwork (2) — plus closure/opt-out/referral as reply/followup intents |
| Prospects | founder, technical (CTO / staff / platform / engineering manager), financial (CFO), marketing, recruiter |
| Objectives | service opportunity, technical exchange, peer relationship, referral, no action |
| Mandatory acceptance scenarios | `heldout-one-word-factual`, `heldout-army-of-claudes`, `heldout-grounded-abstention`, `heldout-unsupported-portfolio`, `heldout-wrong-company`, `heldout-missing-company-ok`, `heldout-media-transcript`, `heldout-upwork-teammate` |

The deterministic test asserts the held-out shape, disjointness, mandatory
scenario presence, and the `dev` / `heldout` / `all` selection for every
`RELAY_LIVE_BENCH_SET` value.
