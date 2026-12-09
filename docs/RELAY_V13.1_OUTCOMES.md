# Relay V13.1 — Outcome Intelligence & Analytics

Agent 3, branch `v131-a3`, base `1acbb623`. Scope: the commercial-outcome
authorities, the `message_feedback` signal constraint, the executive outcome
metrics, and their surface on `/admin/revenue-intelligence`.

Everything below is derived from recorded rows. A lead status is **not** treated
as proof that a message caused an outcome; a flag is a human preference, not a
business result.

---

## 1. Canonical authorities (real state)

| Authority | Location | What it actually stores |
|---|---|---|
| `message_feedback` | `supabase/migrations/20261215000000_v13_feedback.sql:19-38` | One row per `(organization_id, message_id)`; `signal_type ∈ {HUMAN_PREFERENCE, BUSINESS_OUTCOME}` (`:27-28`); `status ∈ {OPEN, APPROVED, DISMISSED}` (`:30-31`); `reason` 1–280 chars; `approved_text`; `coaching_note`. **No category column.** |
| Flag writer | `src/lib/relay/feedback.ts:121-172` (`flagWeakMessage`) | Always writes `signal_type: 'HUMAN_PREFERENCE'` (`:164`). Idempotent per message. |
| Manager review | `src/lib/relay/feedback.ts:179-256` (`reviewFeedback`) | Sets `APPROVED`/`DISMISSED`, `approved_text`, `coaching_note`; opens one `REVIEW` task. |
| Outcome derivation | `src/lib/relay/feedback.ts:76-81` (`deriveBusinessOutcome`) | Read-only mapping from `leads.status`: `won` / `lost`(`lost`\|`dead`\|`no`) / `replied` / `open`. Never written back to feedback. |
| `BUSINESS_OUTCOME` writer | **none** | `grep` over `src/` finds no insert/update with `signal_type = 'BUSINESS_OUTCOME'`. `src/lib/brain/outcomes.ts` writes `decision_history`, not `message_feedback`. |
| `outcomes` stage taxonomy | `supabase/migrations/20261212030000_v101_outcomes_stage_taxonomy.sql:7-15` | `won, qualified_opportunity, meeting, proposal, positive_commercial_reply, connection_accepted, no_response, negative, lost, deferred, do_not_contact` + legacy `replied, read, check, slice, close, standing`. Base table `supabase/migrations/0001_scout_initial.sql:57-62`. |
| `client_contracts` | `supabase/migrations/20261212000000_v101_commercial_outcomes.sql:13-37` | One lead-linked row per won deal (`cc_lead_outcome_idx` partial unique, `:33-34`). `status ∈ {won, collected, written_off}`; `budget_earned` = agreed, `collected_amount` = collected — separate, never merged. |
| `leads.status` | `supabase/migrations/20261001000000_lead_connection_lock.sql:32` | `new, contacted, followed_up, replied, won, lost, no, dead`. A lead-level fact, not a message-level cause. |
| `conversation_states` | `supabase/migrations/0036_relay_intelligence.sql:100-110` | Per-lead `stage ∈ {new, contacted, replied, qualifying, interested, meeting, proposal, negotiation, won, lost}` plus `won_at` / `lost_at`. |
| `assigned_tasks` | `supabase/migrations/20261031120000_assigned_tasks.sql:4-27` | `kind ∈ {ADMIN, REVIEW, CALL, RESEARCH, PREPARE_PROPOSAL, CUSTOM, REQUEST_UPDATE}` (`:11-13`); `status ∈ {OPEN, IN_PROGRESS, DONE, CANCELLED}` (`:19-20`). `REVIEW` is the kind a coaching note opens (`feedback.ts:259-286`). |
| Meeting truth | `src/lib/sales/meetings.ts:18,36-38,72-74` | A meeting is a `MEETING_BOOKED` action event, or a conversation stage at/after `meeting`. **Lead status is never a meeting signal.** |
| Action ledger | `supabase/migrations/20261005000000_action_ledger_upwork.sql:6-58`; `MEETING_BOOKED` added in `20261101130000_meeting_booked_event.sql` | `OPPORTUNITY_CREATED` is emitted on `status_type = 'interested'` (`src/app/api/leads/[id]/status/route.ts:136`). |
| Funnel mapper | `src/lib/relay/funnel.ts:23-56` | Canonical one-stage-per-event mapping. `OUTCOME_RECORDED` → `WON`/`LOST`; `CONVERSATION_ADVANCED` → exactly one of `REPLIED`/`CALL`/`PROPOSAL`/`WON`/`LOST`/`QUALIFIED_CONVERSATION`. |
| Executive derivations | `src/lib/revenue-intelligence/executive-metrics.ts` | Pure functions with a `MetricBasis` on every result. |
| Executive surface | `src/app/api/admin/revenue-intelligence/route.ts`; `src/components/revenue/executive-metrics-panel.tsx` | The only dashboard. No new dashboard was added. |

### Divergence found and fixed

`route.ts` had an inline stage mapper that added `QUALIFIED_CONVERSATION` for
**every** `CONVERSATION_ADVANCED` event and *also* added `CALL`/`PROPOSAL`/`WON`/
`LOST` for the same event. A meeting or won thread was therefore counted as a
qualified conversation. The route now maps `CONVERSATION_ADVANCED` to exactly one
stage, matching `funnelStageFromEvent` (`route.ts:139-148`). `INTENT_DETECTED`
still maps to `QUALIFIED_CONVERSATION`.

---

## 2. `message_feedback` constraint audit

**Question.** `unique (organization_id, message_id)` allows one row per message,
but `signal_type` admits two signal types. A message that is both weakly written
**and** later won needs both a human preference and a business outcome. Does the
constraint force an overwrite?

**Finding.**

1. **No current conflict in code.** Only `flagWeakMessage` writes
   `HUMAN_PREFERENCE`; no code path writes `BUSINESS_OUTCOME`
   (`RELAY_V13_FEEDBACK.md:45,78` records this as a blocked/wired-later item).
2. **The conflict is latent and real.** The moment the outcome writer is wired,
   a second row for the same `(org, message)` would violate the unique key. An
   `upsert` would overwrite the human flag's `reason`/`status`; a plain insert
   would fail. Either way a human-preference record is lost or the outcome is
   dropped.
3. **The schema already promises both signals can coexist** — the column comment
   at `20261215000000_v13_feedback.sql:62-63` reserves `BUSINESS_OUTCOME` for the
   outcome-learning writer.

**Fix (implemented).** `supabase/migrations/20261215020000_v131_feedback_signal_unique.sql`
drops the blanket unique constraint and replaces it with a unique index on
`(organization_id, message_id, signal_type)`. One human preference **and** one
business outcome can now coexist per message; a repeat of either signal is still
idempotent. No second outcome table was created.

**Required follow-up in a file Agent 3 does not own.** `flagWeakMessage`
resolves an existing flag with `.eq('message_id', …).maybeSingle()`
(`src/lib/relay/feedback.ts:146-151`). Once a `BUSINESS_OUTCOME` row can exist
for the same message, that lookup must also filter
`.eq('signal_type', 'HUMAN_PREFERENCE')`, or `maybeSingle()` will return an
error for two-row messages. This is a one-line change in Agent 1's file and was
**not** made here. No `BUSINESS_OUTCOME` row exists today, so nothing breaks
until that writer is wired.

**Causal rule.** Even with the schema fixed, per-message business outcomes are
not used as causal evidence. `deriveBusinessOutcome` reads `leads.status`; the
executive metrics read `client_contracts` and `conversation_states`. A flag is
never converted into a win/loss.

---

## 3. Metrics and honest denominators

All pure functions live in `src/lib/revenue-intelligence/executive-metrics.ts`;
the route wires them at `route.ts:259-300` and returns them under
`communication` / `commercialProgression` (`route.ts:553-559`).

| Metric | Numerator | Denominator | Basis rules | Location |
|---|---|---|---|---|
| Draft flag rate | distinct generated outbound messages with a `HUMAN_PREFERENCE` flag | outbound messages carrying `draft_text` or `sent_text` (inbound and empty excluded) | `ACTUAL` when the flaggable population > 0, else `MISSING` | `executive-metrics.ts:263` |
| Manager approval rate | flags `APPROVED` | flags with a decision (`APPROVED` + `DISMISSED`); `OPEN` excluded | `ACTUAL` when decided > 0, else `MISSING` with a reason | `:300` |
| Human edit rate | sent drafts with `LIGHT_EDIT` + `HEAVY_EDIT` | reviewed drafts (sent in some form, or rejected); generated-only excluded | `ACTUAL` when reviewed > 0, else `MISSING` | `:56` (`draftApprovalMetrics`) |
| Recurring communication problems | normalised free-text `reason` clusters at count ≥ 2 | all `HUMAN_PREFERENCE` flags | `ACTUAL` when flags > 0, else `MISSING`; **no category inferred** | `:347` |
| Coaching completion | `REVIEW` tasks `DONE` | all `REVIEW` tasks (`CANCELLED` stays in the denominator and is reported separately) | `ACTUAL` when tasks > 0, else `MISSING` | `:389` |
| Qualified conversations | entities with `INTENT_DETECTED` or a non-advanced `CONVERSATION_ADVANCED` | distinct entities | `ACTUAL` from `relay_events`; one stage per advance | `route.ts:139-148` |
| Meetings | `MEETING_BOOKED` action events, `execution_status != 'failed'` | distinct events | `ACTUAL`; `MISSING`/gap when the window has no `action_events` | `executive-metrics.ts:430` |
| Opportunities | `OPPORTUNITY_CREATED` action events, `execution_status != 'failed'` | distinct events | same as meetings | `:430` |
| Won contracts | `client_contracts` rows with `status != 'written_off'` | distinct contracts | `ACTUAL`; agreed (`budget_earned`) and collected (`collected_amount`) reported separately; `written_off` counted separately | `:430` |
| AI cost per qualified opportunity | recorded/estimated AI cost | `LEAD_QUALIFIED` entities | `ESTIMATE` / `PARTIAL_ESTIMATE` / `MISSING`; never `ACTUAL` (invoices are final) | `:118` |

`commercialProgression` (`:430`) reports a `gap` when the window has no
`action_events`, so "0 meetings" is never silently presented as fact.

---

## 4. Surface

`/admin/revenue-intelligence` → `ExecutiveMetricsPanel`
(`src/components/revenue/executive-metrics-panel.tsx`) now shows: draft flag
rate, manager approval, coaching completion, won contracts, a recorded
progression strip (qualified conversations / meetings / opportunities / agreed
value), and a recurring-problems list. Every tile carries its `MetricBasis`
pill. No new route, page or dashboard.

---

## 5. Tests

`tests/v131-outcomes.test.ts` — 17 tests:

- flag-rate denominator excludes inbound/empty messages and ignores
  `BUSINESS_OUTCOME` rows;
- approval rate excludes `OPEN` flags and is `MISSING` with no decision;
- recurring problems normalise case/whitespace and honour the threshold;
- coaching completion keeps `CANCELLED` out of "done" but in the denominator;
- progression excludes failed action events, separates agreed from collected,
  and flags missing action telemetry;
- migration contract: the V13.1 key is signal-scoped and the V13 file is
  untouched.

`npx vitest run tests/v131-outcomes.test.ts tests/revenue-intelligence-executive.test.ts`
→ 38 passed. `npx tsc --noEmit` clean.

---

## 6. Honest gaps

1. **No `message_feedback.category`.** The V13.1 contract (§2) says the rep flag
   control uses `LearningCategory`, but the table stores only free-text
   `reason`. Recurrence is therefore clustered on normalised text, not a
   canonical category. Adding the column is Agent 1's schema; until then no
   problem type is inferred.
2. **No production audit.** Production read access is not available in this
   session, so the authority queries were verified against schema and code, not
   live rows. The V13 audit in `RELAY_V13_FEEDBACK.md:55-73` is still open.
3. **`BUSINESS_OUTCOME` is dormant.** The schema now permits a per-message
   outcome row, but nothing writes one, and the task forbids treating lead
   status as causal proof. The column is retained for the outcome-learning
   writer; the executive metrics do not read it.
4. **`opportunity_dossiers` is not the "opportunities" metric.** Dossiers are
   pre-lead staging (`20261210010000_v9_opportunity_dossiers.sql:1-6`). The
   late-funnel "opportunities" figure is the `OPPORTUNITY_CREATED` action event,
   which is what the action ledger counts (`src/lib/action-ledger.ts:309-312`).
   Note that the ledger's `opportunities` total also folds in `CLIENT_WON`;
   the executive metric deliberately counts only `OPPORTUNITY_CREATED` so wins
   are not double-counted.
5. **Window semantics differ by authority.** `message_feedback`, `assigned_tasks`
   and `action_events` are filtered by their event time; `client_contracts` by
   `recorded_at` (falling back to `created_at`), matching `revenueSummary`.
   A contract recorded outside the window is excluded even if the deal was won
   inside it.
6. **`rep-performance.ts` was not changed.** Its `conversionRate` uses
   `status !== 'new'` as "contacted" (`src/lib/relay/rep-performance.ts:66`),
   which includes `no`/`dead`; that is a rep-surface definition and was left
   alone. It is not used by the executive metrics above.
