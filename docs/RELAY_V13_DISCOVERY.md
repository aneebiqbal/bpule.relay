# RELAY V13 — Commercial Discovery & Qualification

Agent 6 (commercial opportunity effectiveness). Baseline `27d5ab3a`, branch
`v13-a6`. This document covers the discovery → dossier → shortlist → Today
pipeline, the false-positive classes found in local samples, the fixes shipped
here, and the owner actions still required for a real audit.

No production numbers are quoted. Every count below comes from deterministic
local samples and the existing test suite.

## 1. Current pipeline

### 1.1 Source ingest (job feed)

- `src/lib/job-discovery/ingest.ts:117` `runJobDiscovery` — one worker (expiring
  DB lock), bounded sources per tick, interval-aware `loadDueSources`
  (`ingest.ts:96`). Cron: `src/app/api/cron/job-discovery/route.ts:17`.
- `src/lib/job-discovery/ingest.ts:138` `runSource` — adapter fetch, upsert,
  snapshot, source health. A failed fetch never closes jobs; expiry comes only
  from an explicit `expires_at` or source state (`ingest.ts:369`).
- `src/lib/job-discovery/ingest.ts:206` `upsertJobs` — idempotent
  `(source_id, source_job_id)` upsert, content hash, eligibility, conservative
  quality screen (`quality.ts:50`), verification status.
- Feed bucketing: `src/lib/job-discovery/inventory.ts:59` `bucketFor` —
  quarantined / closed / duplicate / not_remote / stale_unverified /
  location_restricted / eligibility_unknown / recommended / eligible_low.
  Stale rule: `posted_at > 60d`, or verified older than 14d, or unseen older
  than 14d (`inventory.ts:75`).

### 1.2 Opportunity discovery (dossiers)

- `src/lib/opportunities/discovery-run.ts:479` `runOpportunityDiscovery` —
  reads the same `job_sources` rows, turns each parsed row into a dossier via
  `runOpportunitySource` (`discovery-run.ts:330`). Own lock
  (`opportunity-discovery`), bounded, no fabricated records.
- `src/lib/opportunities/sources.ts:95` `opportunityInputFromJob` — the real
  classification entry point: calls `classifySignalIntent`, stores the label,
  score, sub-scores and evidence-backed reasons in
  `context.discovery.intent`, and emits a `buyer_request` signal only for
  `purchasing_intent`.
- `src/lib/opportunities/dossier.ts:398` `assembleDossier` — deterministic
  freshness (`dossier.ts:210`), urgency (`:256`), contradictions, recommended
  action. A caller-supplied label wins; no text means no label.
- `src/lib/opportunities/service.ts:275` `upsertDossier` — merges evidence and
  reassembles; newest observation owns the label
  (`service.ts:239`).
- `src/lib/opportunities/sources.ts:232` `loadSourceHealth` — real per-source
  dossier count and `converted_lead_id` count from the database;
  `sources.ts:217` `qualifiedYieldFromHealth` aggregates that into a real yield.

### 1.3 Classification authority

`src/lib/intelligence-v3/buyer-intent.ts:240` `resolveVerifiedBuyerIntent` is
the canonical buyer authority for the **research/prospect** pipeline
(`intelligence-v2/commercial-reading.ts:111`, decision assembler, scoring,
conversation memory). It keeps `verifiedBuyerRequest` and `verifiedHiringNeed`
separate, so ordinary hiring never yields HIGH buyer intent. That authority is
**not** wired into the dossier discovery path — dossiers use
`src/lib/opportunities/intent.ts` (a keyword/context classifier). The two must
not be assumed equivalent.

### 1.4 Ranking and Today

- `src/lib/opportunities/shortlist.ts:133` `rankDossiers` — deterministic rank:
  intent weight (`:58`), ICP fit, service fit, freshness (`:59`), real source
  yield, value basis. API: `src/app/api/opportunities/shortlist/route.ts`.
- Today consumes dossiers through `src/lib/daily-actions/v9-load.ts:24`
  (`listDossiers(...).filter(OPEN/QUALIFIED).slice(0, 3)`), then
  `src/lib/daily-actions/v9-queue.ts:37` `v9DailyActions` surfaces at most one.
  **This is A4-owned** (Today/queue libs) and still selects by `created_at`
  recency, not the qualified rank.

## 2. Sample findings (local, deterministic)

The audit ran `classifySignalIntent` over 18 representative source rows plus 8
extra probes (job-board ads, funding/launch copy, vendor guides, seller CTAs,
third-party stories, role hires, capacity gaps). Before the fixes, 4 of 18
purchasing labels were obvious false positives; after the fixes, 0 of 18 and
0 of 8 mismatches on the intended labels.

| Class | Sample | Before | After |
|---|---|---|---|
| Funding-to-build | “Acme raises $40M Series B / We raised a Series B to build our AI platform” | `purchasing_intent` | `strategic_hypothesis` |
| Self-description | “We build internal tools for our platform and hire engineers” | `purchasing_intent` | `strategic_hypothesis` |
| Vendor guide | “Choosing a new ERP vendor / A guide to choosing the right software vendor” | `purchasing_intent` | `strategic_hypothesis` |
| Role hire | “Hiring: Content Studio Manager” | `purchasing_intent` | `hiring` |
| POC chatter | “Notes from our vendor POC / Our POC with the incumbent went well” | `purchasing_intent` | `strategic_hypothesis` |
| Agency roster job ad | “Agency Operations Manager / manage our agency partners and vendor contracts” | `partner_channel` | `hiring` |
| Capacity gap (false negative) | “Our backlog is growing and we need a software house to help ship” | `strategic_hypothesis` | `purchasing_intent` |

Genuine demand stayed purchasing: RFP/CRM rollout, “Rebuild our checkout and
payments … looking for a development studio”, Upwork “Need a React developer…”,
“We are looking for a development studio”, “We need to build a new checkout”,
“Replatform our legacy stack”, and a funding post that *also* names a provider
(“we need a development studio”) still classifies purchasing because the
provider rule, not the build-scope rule, carries it.

## 3. Fixes shipped (file:line)

### 3.1 Tighter intent classification — `src/lib/opportunities/intent.ts`

- `intent.ts:78` provider search is now first-person-scoped
  (`we/our/i/us` + sourcing verb + provider noun). “Choosing a new ERP vendor”
  (a guide) no longer qualifies.
- `intent.ts:84` “hire/engage a provider” carries a negative lookahead for a
  role title after the provider noun, so “Hiring a Content Studio Manager” is
  hiring, not engaging a studio.
- `intent.ts:90` bare `POC` no longer triggers; only a request context
  (`need/seeking/request/start … POC`, `proof of concept`, or `POC request`).
- `intent.ts:92` new capacity-gap rule (`backlog is growing`, `can't keep up`,
  `understaffed`, `overwhelming demand`) — recovers genuine outsourced demand.
- `intent.ts:96-102` build scope split: change verbs
  (`rebuild/replatform/migrate/integrate`) remain demand; net-new
  `build/develop/create/launch` now requires an explicit need/sourcing verb
  before the build verb. Self-descriptions and funding copy stop qualifying.
- `intent.ts:106` + `:256` `ANNOUNCEMENT` guard drops build/change evidence from
  funding/round copy while leaving provider-search evidence intact.
- `intent.ts:151-155` partner rules tightened: `our agency partners` (a roster)
  is not a partner programme; `become/join/find/looking for/seeking … partner`
  and `partner programme` / `channel partners` / `resellers` remain.
- `intent.ts:309` employment-type wording with no buyer evidence is `hiring`,
  not `strategic_hypothesis`.
- `intent.ts:34` `isQualifiedIntent` — only `purchasing_intent` and
  `partner_channel` are commercially qualified.

### 3.2 Stale-opportunity handling

- `src/lib/opportunities/shortlist.ts:155` — `rankDossiers` now drops dossiers
  whose freshness is `STALE` (>90 days, `dossier.ts:210`), so the daily
  shortlist never presents expired demand. The rows remain on the opportunities
  board.
- New `src/app/api/cron/opportunity-stale-sweep/route.ts` — cron-secret gated,
  service role, calls `markStaleDossiers` (`service.ts:820`) per org, bounded,
  idempotent. Purchasing-intent rows are reported, never auto-archived
  (`allowPurchasing` defaults off). **No repo timer ships for it** — the same
  coverage gap already documented for `archive-stale-leads`.

### 3.3 Source-quality weighting

- `src/lib/opportunities/shortlist.ts:163` — `RankOptions.sourceHealth` now
  carries `enabled` / `consecutive_failures`; a disabled or repeatedly failing
  source gets a 0.5 reliability multiplier on its yield contribution
  (`shortlist.ts:173`) and an “unreliable source” rank reason (`:183`).
  Historical conversion yield (`sources.ts:234`) remains the base signal.

### 3.4 Qualified-yield signal

- `discovery-run.ts:257,278` — per-source and aggregate `qualified` counts
  (purchasing + partner-channel only), counted at `:396`, aggregated `:535`,
  returned `:548`.
- `sources.ts:217` `qualifiedYieldFromHealth` — real stored
  `conversions / dossiers` across sources, null when no dossier exists.
- `src/app/api/opportunities/shortlist/route.ts` returns `qualified_yield`;
  `src/components/opportunities/shortlist-panel.tsx` shows it in the header;
  `src/components/opportunities/run-discovery-button.tsx` shows
  `created / updated / qualified` instead of raw records alone.

## 4. Tests

- `tests/v101-discovery-quality.test.ts` — added: funding/self-description/
  guide/role-hire/POC are not purchasing; capacity gap and first-person provider
  search are; agency-roster job ad is hiring; agency partner programme is
  `partner_channel`; `isQualifiedIntent`; `qualifiedYieldFromHealth`; STALE
  exclusion; disabled-source discount. Existing intent/ICP/rejection/stale/
  dedupe/ranking cases re-run.
- `tests/v10-discovery-sources.test.ts`, `tests/v9-opportunity-dossiers.test.ts`,
  `tests/prospect-qualification-gate.test.ts` re-run green.
- `npx tsc --noEmit` clean.
- Full targeted set (19 files, 191 tests) and
  `v9-today-queue` / `v101-daily-ops` / `qa-relay-data-integrity` green.

## 5. What still needs production data

1. **Real per-source yield.** `loadSourceHealth` computes dossier→lead
   conversion from `opportunity_dossiers.converted_lead_id`; this assumes every
   conversion path writes that column. Production row counts per source, and a
   sample of converted vs. non-converted dossiers, are needed before the 0.08
   yield weight and the reliability multiplier can be calibrated.
2. **A labeled audit sample.** ~100 dossiers sampled across sources and labels,
   human-marked buying / hiring / strategic / partner, to measure precision of
   `classifySignalIntent`. The local samples above are deterministic probes,
   not a prevalence estimate.
3. **Partner-channel weight.** `INTENT_WEIGHT.partner_channel = 0.22` is a
   judgement call; production conversion of partner dossiers will decide it.
4. **Stale sweep schedule and archive review.** The sweep route exists but is
   unscheduled; purchasing rows are deliberately reported, not archived.

## 6. Owner actions to unblock a real audit

1. **A4 (Today/queue owner)** — `src/lib/daily-actions/v9-load.ts:24-26`
   selects `.slice(0, 3)` by `created_at`. Replace with
   `rankDossiers(open, await getDefaultIcpProfile(client, orgId), new Date(), { sourceHealth: await loadSourceHealth(client, orgId), limit: 3 })`
   so Today shows the qualified shortlist and never a stale row. This is the
   only cross-owner change required for the V13 acceptance item
   “Qualified opportunity to Today”.
2. **Integrator/ops** — schedule
   `GET /api/cron/opportunity-stale-sweep` daily with `CRON_SECRET`
   (same gap as `archive-stale-leads`; add the systemd unit or external cron).
3. **Owner** — run the labeled audit sample above, set the org ICP
   `min_score` / negative terms, and confirm the conversion column is populated
   before trusting `qualified_yield`.

## 7. Deliberately not done

- No change to `src/lib/intelligence-v2/**` or `src/lib/intelligence-v3/**`
  buyer-intent rules: the golden set (252 tests) is green and the false-positive
  classes here live in the dossier classifier.
- No change to job-feed buckets (`job-discovery/inventory.ts`): board rows are
  already forced to `hiring` unless the headline itself is a sourcing request.
- No new dependencies, no fabricated production metrics, no new pipeline.
