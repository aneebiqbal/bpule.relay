# RELAY V22.3 — Intelligent Sales Execution OS

**Date:** 2026-12-20
**Baseline:** certified V22.1 admin experience (`b4076f05`), plus concurrent V22.2
communication-intelligence work (`03cd3c84`).
**Status:** audit + roadmap complete; Phase 1 delivered locally (not released).

---

## 1. Audit — what already exists (and what does not)

The canonical services are real and DB-backed. Sales is an information-architecture
and composition problem, not a build-from-scratch problem.

| Domain | Canonical authority | State |
|---|---|---|
| Leads | `leads` table; only `store.createLead` writes | Real; dedupe (url/contact/exact/fuzzy) built in |
| Lead stages | Board: `derivePipelineStage`; CRM: `stage-vocabulary.ts` | Real; **two vocabularies** (by design) |
| Companies | `companies` is a derived projection (`refreshCompanies`) | Real; never write directly |
| Prospects | `captured_prospects` → lead on convert | Real |
| Opportunities | `opportunity_dossiers` (`src/lib/opportunities/service.ts`) → lead on convert | Real |
| Next action | `rankNextActions` / `getNextBestAction` | Real; was inlined in two pages, now shared |
| Assigned work | `assigned_tasks` + `loadUnifiedTasks` | Real |
| Accountability | `daily_target_plans` / `daily_accountability` via `record_activity_event` | Real |
| Upwork | `upwork_os_*` Revenue OS, freshness cutoff, Proposal Studio, tri-state screening | Real; **dossier approval has no in-app approve button** |
| Email | `prepared_email_drafts` / `email_messages` / `contact_points`; manual confirm send | Real; **contact discovery is a no-op stub; Apollo disabled; Hunter absent; Gmail provider never registered** |
| Enrichment | Prospeo + Snov adapters; `contact_points` verification | Real where a provider key exists |
| Direct Apply | 10 adapters (Greenhouse/Lever/Ashby keyless but disabled by default), sync health, manual import, preparation, `applications` | Real; ATS sources need an operator slug |
| Capture | paste → V3/V2 extraction, duplicate guard, sender suggestion | Real; **CSV import writes immediately, no preview; no contact CSV** |
| Profile intelligence | parse → AI extract → diff → approval → apply → revision bump → propagation | Real |

### Duplicate / overlapping surfaces (consolidation targets, not deletion)
- Lead stage is re-derived in `derivePipelineStage`, `deriveLeadOperatingState`,
  `statusTypeRecord`, `outcomes.ts`, `stage-vocabulary.ts`, `performance.ts`.
- `/prospect` Saved/Watchlist and `/leads` board read the same leads.
- `/opportunities` and `/accounts` both project companies; `withCanonicalCompanies`
  reconciles them.
- The "what next" pipeline was duplicated in `/dashboard` and `/tasks`; **V22.3
  Phase 1 extracts it to `src/lib/relay/today-actions.ts`** (one authority).

### Real vs stubbed (do not claim otherwise)
- **Stubbed:** contact discovery (`getContactDiscoveryProvider()` → `none`);
  Apollo (disabled by design); Hunter (absent); Gmail provider factory never
  registered; CSV contact capture; Upwork dossier approve UI.
- **Disabled by data:** Greenhouse/Lever/Ashby need a company slug; only feed
  boards are enabled by seed.

---

## 2. Roadmap

One integration authority per phase; each phase is independently verifiable.

| Phase | Deliverable | Acceptance |
|---|---|---|
| **1 (done)** | Sales overview answers "what should happen next" | Seven signals + one next action + bounded queue; channel deep links preserved |
| 2 | Unified acquisition lifecycle | One readable `Captured → Qualified → Assigned → Preparing → Contacted/Applied → Replied → Meeting/Interview → Outcome` view; read-only classification + safe archive preview; no bulk delete |
| 3 | Smart capture | One contextual capture (URL/paste/profile/site/conversation/document/manual) → extraction → editable preview → duplicate detection → profile/channel suggestion → save; untrusted input; manual fallback |
| 4 | LinkedIn workspace + LinkedIn→Email | Extraction, company research, qualified leads, message prep, replies, follow-ups, competitor research, optimization; cross-channel attribution without double-counting |
| 5 | Contact discovery + enrichment | Provider-independent pipeline in the canonical `contact_points`; verified-only send; batch preview + cost limits; never fabricate |
| 6 | Email workspace completion | Discover/Contacts/Drafts/Sent/Replies/Follow-ups/History; manual send default; record confirmed send/reply |
| 7 | Upwork execution polish | Fresh Jobs policy UI, Proposal Studio quality, applications/replies/interviews, catalog, optimization approve flow |
| 8 | Direct Apply | Sources & health, capture, eligibility, preparation, confirmed submission, reply/interview/outcome |
| 9 | Optimization + manager visibility | Weekly optimization lifecycle; admin filters by employee/profile/channel/activity/date/status/outcome |

---

## 3. Phase 1 — delivered

**What changed**
- `src/lib/relay/today-actions.ts` (new): the single canonical "what do I do now"
  pipeline (workspace scope → queue → rank → live-conversation override → deep
  links). `/dashboard` and `/tasks` now call it; the duplicated inline copies are
  gone.
- `src/lib/sales/overview.ts` (new): composes the canonical authorities into the
  seven §2 signals and a bounded priority queue. No new counters, no second queue.
- `src/components/sales/sales-overview.tsx` (new): command-center composition —
  one next-action decision block, a seven-signal health strip, a bounded priority
  queue, and the channel entry points.
- `src/app/(app)/sales/page.tsx`: default view is the overview; `?channel=<key>`
  still opens the profile workspace (searchable selector, deep links, auth and
  history preserved).
- `tests/v223-sales-overview.test.ts`, `tests/release-consolidation-contracts.test.ts`
  updated; `scripts/qa/v221b-verify.mjs` updated to the new default view.

**Evidence**
- Unit suite: **8,376 passed / 0 failed** (641 files; 89 skipped).
- Contracts: 80 passed. `tsc --noEmit` clean. ESLint 0 errors.
- Production build: clean.
- Browser (`scripts/qa/v221b-verify.mjs`, real build + fixture DB): PASS — seven
  signals + next action on the default Sales view; channel workspace still renders
  each channel once with a working profile search; Employee 360 and Today intact.
  Screenshot: `qa-artifacts/v221/12-sales-overview.png`.
- Role parity: the overview is rep-scoped for reps and org-scoped for
  manager/admin; the queue source switches from the ranking pipeline to unified
  assigned work in org scope.

**Not done in Phase 1 (carried forward)**
- Historical date scope for the new signals (Phase 1 is current-state only).
- "Fresh qualified opportunities" counts all fresh dossiers org-wide; a rep-specific
  opportunity assignment does not exist yet.
- Direct Apply applications are counted from the `applications` table; Upwork from
  `upwork_applications`.
- No push/release: owner approval required.

---

## 4. Genuine blockers / cautions

1. **Pre-existing live-suite failure (not a V22.3 regression).**
   `tests/analyzer-eligibility-live.test.ts › sender match scores are computed from
   each profile's own knowledge` fails with `expected 42 to be greater than 42`.
   Reproduced identically on a clean worktree of `03cd3c84` (without these
   changes). Likely profile-knowledge/fixture drift from concurrent V22.2 work.
   CI does not run the live suite, so it does not block deploy, but it must be
   fixed before V22.3 is certified.
2. **Email is provider-blocked in this tree.** The Gmail provider factory has zero
   production callers and no provider keys are present locally; contact discovery
   is a stub. Phases 5–6 must not claim working discovery/delivery until a
   provider is configured.
3. **Upwork dossier approval has no in-app approve action** — only the dossier
   route can set `approved`. Phase 7 must add the review action.
4. **ATS adapters are real but disabled** pending operator slugs; Phase 8 must
   surface that honestly.
