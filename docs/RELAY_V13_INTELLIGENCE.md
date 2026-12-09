# Relay V13 — Management & Business Growth Intelligence

Scope: the executive view of the revenue loop — qualified opportunities,
conversations needing attention, meetings booked, commercial outcomes, source
effectiveness, rep workload, draft approval / human edit rates, and AI cost per
qualified opportunity. This document is honest about what is recorded, what is
estimated, and what is still missing.

## 1. What already existed (baseline `27d5ab3a`)

| Surface | File | What it showed |
|---|---|---|
| Pipeline + revenue dashboard | `src/components/admin/revenue-intelligence-dashboard.tsx` | Funnel counts from `relay_events`, daily outreach/replies, team leaderboard, sending identities, sources, lead-quality bands, live conversation stages, recent activity. |
| Aggregation API | `src/app/api/admin/revenue-intelligence/route.ts` | Funnel stages, extraction health, AI traces/cost totals, message dispositions, rep/identity/source performance, fit/confidence distributions, insights. |
| Insights | `src/lib/revenue-intelligence/insights.ts` | Fallback rate, latency consistency, cost coverage, funnel ordering, no-reply and qualified-zero warnings, message dispositions. |
| Metric health helpers | `src/lib/revenue-intelligence/metrics-health.ts` | Funnel/latency/cost health, fallback classification. |
| Commercial outcomes | `src/components/revenue/outcome-recorder.tsx` | Agreed contract value (`budget_earned`) and collected revenue (`collected_amount`) kept separate; per-source split. |
| Rep performance | `src/app/api/admin/rep-performance/route.ts` + `src/lib/relay/rep-performance.ts` (read-only) | Per-rep metrics, coaching insights, daily brief. |
| Rep activity | `src/app/(app)/performance/page.tsx` + `src/components/performance/*` | Consistency heatmap, action breakdown, day drilldown. |
| Executive brief | `src/app/(app)/admin/intelligence/page.tsx` + `src/components/admin/executive-brief.tsx` | Revenue actual-vs-pipeline labelling, qualified Upwork opportunities, decisions needing attention. |

### What was missing or misleading

1. **AI cost was computed but never shown per outcome.** The API summed
   `ai_traces.estimated_cost_usd` (`route.ts`) and the dashboard never rendered
   it; there was no cost per qualified opportunity.
2. **Draft approval / human edit rates were raw counts, not rates.** The API
   counted `SENT_UNCHANGED` / `LIGHT_EDIT` / `HEAVY_EDIT` / `REJECTED`
   dispositions but did not divide by reviewed drafts, so a manager could not
   tell approval from volume.
3. **No basis labels.** Funnel counts, cost, dispositions and commercial
   figures were presented without distinguishing recorded actuals from
   provider estimates, partial telemetry, or missing feeds.
4. **No operational drilldown.** The dashboard counted conversations and calls
   but never listed the open threads where the client replied after our last
   message — the cheapest revenue to recover.
5. **Product / capability interest was not aggregated.** V3 packets carry
   `episodes[].requestedCapabilities`, but nothing surfaced them.

## 2. Additions (branch `v13-a7`)

### 2.1 Pure derivations — `src/lib/revenue-intelligence/executive-metrics.ts`

- `MetricBasis` + `BASIS_LABEL` (`:10`, `:12`): `ACTUAL`, `ESTIMATE`,
  `PARTIAL_ESTIMATE`, `MISSING`.
- `draftApprovalMetrics` (`:56`): reviewed = drafts with a send disposition or
  send time; generated-only drafts are excluded from the denominator.
  Approval = sent / reviewed; human edit = (light + heavy) / reviewed.
  Basis is `ACTUAL` when at least one draft was reviewed, else `MISSING`.
- `costPerQualifiedOpportunity` (`:118`): recorded AI spend ÷ qualified
  opportunities. A fully covered figure is `ESTIMATE` (provider pricing ×
  measured tokens, never "actual money"); `< 95%` cost coverage is
  `PARTIAL_ESTIMATE`; no telemetry or no qualified opportunities is `MISSING`
  with a reason.
- `conversationsNeedingAttention` (`:170`): open (not won/lost) threads where
  `last_reply_at` is newer than `last_sent_at`, or a reply exists with no
  outbound message. Oldest unanswered first. Threads with no timestamps are
  counted as `unassessable`, never guessed.
- `pendingReviewDrafts` (`:232`): generated messages with no disposition and
  no send time, oldest first.
- `capabilityInterest` (`:285`): one vote per lead per requested capability
  from `canonical_intelligence.v3DecisionPacket.episodes[]`; reports coverage
  so a low count is not read as zero demand.

### 2.2 Insights — `src/lib/revenue-intelligence/insights.ts`

- `cost-per-qualified-opportunity` (`:90`, `:103`): reports the estimate with
  its basis, or a `WATCH` "unknown" when the denominator/telemetry is missing.
- `conversations-awaiting-reply` (`:153`): `ACTION` when open threads are
  waiting on a reply.
- `message-dispositions` (`:170`) explanation now includes approval and edit
  rates over reviewed drafts.

### 2.3 API — `src/app/api/admin/revenue-intelligence/route.ts`

- Computes the new metrics once (`:202`–`:237`) and passes them to
  `generateInsights` (`:254`–`:256`).
- Response adds `draftApproval`, `costPerQualified`, `attention`,
  `pendingDrafts`, `capabilityInterest` and `sampleCaps` (`:471`–`:491`).
  `sampleCaps` is true when a query hit its row limit (5000 events / 2000
  leads / 2000 messages / 5000 traces), so totals are not silently read as
  complete.
- Message counts are now derived from the single `draftApprovalMetrics` call
  (`:260`–`:268`), removing the previous duplicate filters.

### 2.4 UI — `src/components/revenue/executive-metrics-panel.tsx`

- `ExecutiveMetricsPanel` (`:116`): four labelled stat tiles (AI cost /
  qualified, draft approval, human edit rate, replies awaiting), then
  "Conversations needing attention" (`:215`) and "Drafts never reviewed"
  (`:250`), then requested-capability chips with coverage (`:276`).
- Every tile carries a `Recorded / Estimate / Partial estimate / Missing data`
  pill; no estimate is rendered as an outcome.
- Wired into the existing page at `src/app/(app)/admin/revenue-intelligence/page.tsx`
  between the pipeline dashboard and `OutcomeRecorder`. The existing dashboard
  and the admin-owned components were not modified.

### 2.5 Tests

`tests/revenue-intelligence-executive.test.ts` covers: reviewed-denominator
rates, unlabelled sent rows, MISSING with no reviews, cost basis (estimate /
partial / missing / no denominator), attention rules (reply newer than our
message, already answered, no outbound, won/lost excluded, unassessable,
oldest-first), pending drafts, capability interest (dedupe, coverage, MISSING),
and the new insights.

## 3. Honest data gaps

- **Cost is an estimate.** `ai_traces.estimated_cost_usd` comes from provider
  pricing tables and measured tokens (`src/lib/ai/cost.ts`, read-only). It is
  not an invoice. Cost coverage below 95% is labelled partial.
- **Cost spans all AI work**, including non-pipeline tasks; it is not a
  pipeline-only CAC.
- **Capability interest only exists for leads scored by the V3 decision
  packet.** V2-only leads have no `episodes[].requestedCapabilities`; coverage
  is always shown and the panel says so.
- **Attention needs `last_reply_at` / `last_sent_at`.** Threads without both
  timestamps are reported as unassessable, not assumed idle.
- **Row caps** (events 5000, leads 2000, messages 2000, traces 5000) can
  truncate a large window; `sampleCaps` exposes when this happened.
- **No forecasts.** Nothing here projects revenue or win probability. Pipeline
  counts are recorded-event counts; commercial figures come from
  `client_contracts` (see `OutcomeRecorder`).
- **Not employee surveillance.** Attention is a lead-level operational queue;
  no new per-rep scoring, monitoring or ranking was added.

## 4. What still needs production data

1. Enough `ai_traces` rows with `estimated_cost_usd` to reach ≥95% cost coverage
   before treating cost-per-qualified as a stable unit metric.
2. `LEAD_QUALIFIED` / `CONVERSATION_ADVANCED` events consistently emitted, so
   the qualified denominator and meeting counts are complete.
3. V3 scoring coverage across the lead backlog so capability interest describes
   the whole pipeline, not only V3-scored leads.
4. Confirmation that `last_reply_at` / `last_sent_at` are populated on every
   delivered inbound message and outbound send.
5. Real `client_contracts` rows (agreed + collected) to validate that the
   commercial actuals in `OutcomeRecorder` reconcile with finance.

## 5. Out of scope / not touched

- `src/lib/ai/**`, `src/lib/relay/**`, `src/lib/intelligence-v2/**`,
  `src/lib/intelligence-v3/**`, `src/components/admin/**` and product/feedback
  files were treated as read-only. No shared file required a change; nothing
  was forced across an ownership boundary.
- No new dependency, no new dashboard, no new table or migration.
