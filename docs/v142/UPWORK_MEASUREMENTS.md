# V14.2 Upwork acquisition — measurements

Date: 2026-12-11 · Branch `feat/v142-upwork` · Read-only investigation.
Production data comes from the authorized extracts `/tmp/v141-snapshot3/upwork_jobs.jsonl`
(97 rows), `/tmp/v141-snapshot3/upwork_applications.jsonl` (16 rows) and
`/tmp/v141-snapshot/upwork_extraction_failures.json` (23 events). No production
rows were written and nothing was applied to production.

Reproduce with `pnpm dlx tsx scripts/qa/v142-upwork-measure.ts`.

## 1. Population (97 jobs, 16 applications)

| Measurement | Result |
|---|---|
| Job status | 81 SAVED, 16 APPLIED |
| Verdict | 78 apply, 16 apply_if_connects, 3 skip |
| Rate or budget present | 74/97 (76%) |
| Canonical qualification present | 97/97 (100%) |
| Canonical score | min 34, median 60, max 81 |
| Score bands | STRONG 2, WORTH_PURSUING 76, MAYBE 16, LOW 3 |
| Apply / apply-if-connects | 94/97 (97%) |
| Applications ↔ applied jobs | 16/16, one per job, no orphans |
| Connects spent | 153 across 16 applications |
| Proposal length | 745–1363 chars, median 916 |
| Proposal relevance | Not measurable from the extract (no bodies, no proof refs, no screening answers); length is a proxy only |

## 2. Extraction reliability

**Provider failures observed:** 23 events, all on 2026-12-10 between 14:16 and
15:32 UTC: 13 aborts (8s `FAST_STRUCTURED` timeout), 9 Groq 429 rate limits,
1 `json_validate_failed` (56.5% / 39.1% / 4.3%).

On 2026-12-10, the day all 23 failures occurred, 29 jobs were still saved; no
save was lost.

**Fallback success:** the extract route retries once and then returns a
deterministic job with `error:null`, so a provider failure is attribution
(`degraded:true`, `stage:'deterministic-fallback'`), not a rep-facing
extraction failure. All 97 saved jobs carry canonical scores; no failed-save
row exists in the extract. The exact request denominator is not in the
authorized extract, so a precise provider success rate cannot be computed from
these files alone.

**Bounded representative sample (6 real-derived texts).** The authorized
extract has no job bodies, so the sample uses six Upwork pastes from
`scripts/lib/benchmark/golden-dataset.json` (real bpulse business history).
It compares the V14.1 deterministic fallback (`buildDeterministicJob`) with the
repaired facts authority (`readUpworkJobFacts`) on title, rate, proposals,
connects, skills and screening questions:

| Text | Fallback | Facts authority | Completeness |
|---|---|---|---|
| won-005 | 3/6 | 4/6 | 63% |
| won-015 | 3/6 | 4/6 | 50% |
| strong-002 | 4/6 | 4/6 | 50% |
| bad-002 | 4/6 | 4/6 | 50% |
| remote-worldwide-002 | 4/6 | 4/6 | 75% |
| won-018 | 4/6 | 4/6 | 63% |
| **Aggregate** | **22/36 (61%)** | **24/36 (67%)** | — |

This is directional only. It is a six-text deterministic sample, not a
sustained-reliability claim, and it does not exercise a live provider. The
authority agrees with the fallback wherever both see a fact and recovers two
more fields on this sample; the remaining misses are facts absent from these
short benchmark pastes (Connects, screening sections), not scanner errors.

## 3. Fit-score coverage and retrospective backfill

Production fit-score coverage before this workstream: **0/16 applications**
(`fit_score` null on all 16). That is expected: the fit-evidence migration and
apply-route persistence shipped in V14.1 but the historical backfill was an
owner action and had never run.

Preparation found a real defect: `scripts/upwork-backfill-application-fit.ts`
imports `mapUpworkJob` from `@/lib/store/supabase-store`, but that mapper was
module-private, so the script crashed with
`TypeError: (0 , import_supabase_store.mapUpworkJob) is not a function`. The
mapper is now exported. The script also gained a read-only `--verify` mode that
exits non-zero while any application lacks fit evidence.

Verified end-to-end against a temporary local fixture (one org/rep/profile/job/
application, then deleted):

```
dry run: would write … fit=60 match=0 reason=Hourly rate up to $70
--apply: written: 1
--verify: applications=1 missing_fit_score=0 retrospective=1 — verify ok
```

Every written row is labelled `fit_evidence_retrospective = true`; fresh
applications are written by the submission RPC with the column default
(`false`). A rerun selects only `fit_score IS NULL`, so it is idempotent.

## 4. Outcome tracking

0/16 applications have `first_reply_at`, `interview_at` or `won_at`. The 16
submissions span 2026-12-03 → 2026-12-10, so at least eight days of silence is
plausible; the extract cannot distinguish "no client replies" from "replies
not recorded". This is reported as unknown, not as zero engagement.

## 5. Workflow completed in this branch

- **Job intake / extraction fallback**: retained; measurement harness added.
- **Profile matching / fit assessment**: unchanged; fit evidence tested.
- **Apply/skip reasons**: `src/lib/upwork/decision.ts` produces an explicit
  deterministic decision; applying records `decision='apply'` plus the fit
  reason; a rep can record `skip` with a mandatory reason through
  `PATCH /api/upwork/jobs/[id]`. New additive migration
  `20261221000000_upwork_decision_reasons.sql`.
- **Approved portfolio selection**: `src/lib/upwork/portfolio.ts` cites only
  verified/approved proof cards and permission-on-file items, and names what it
  dropped.
- **Grounded proposal / screening answers**: existing generate/draft/apply path;
  tests retain the contract.
- **Human-reviewed application**: apply stays an explicit confirmation; the UI
  now exposes outcome recording and interview preparation.
- **Interview preparation**: `src/lib/upwork/interview-prep.ts` +
  `GET /api/upwork/jobs/[id]/prepare`.
- **Outcome recording**: `src/lib/upwork/outcomes.ts` is the single
  transition→timestamp/event/follow-up map used by the PATCH route, first-write-
  wins, with buttons for client reply / interview / won / lost.

Tests: `tests/v142-upwork-acquisition.test.ts` (17 tests). Existing Upwork
suites: 27 files / 358 tests pass. `tsc --noEmit` clean.

## 6. Risks

- The provider failure rate is measured from telemetry events without a request
  denominator; treat 23 as a floor, not a rate.
- Proposal relevance/outcome quality cannot be scored from these extracts:
  they carry lengths and timestamps only, so no claim is made about how well
  the 16 proposals matched their jobs.
- The extraction sample is small and uses benchmark pastes, not fresh
  production bodies (the authorized extract omits them).
- `profile_match` can degrade to a zero match when sender-profile assignment
  data is unavailable; the backfill and apply route both tolerate that rather
  than failing the write.
- Decision/outcome writes depend on the new migration; it must be applied
  before those routes are used in an environment.
