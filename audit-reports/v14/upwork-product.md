# V14 — Upwork + product-marketing code-path audit

Read-only audit. Branch `feat/relay-v14` @ `f8aadb8f` (one commit ahead of the
stated production SHA `7c471eb6`). No source files were edited; no tests run; no
external calls made.

Scope followed: `src/lib/upwork/**`, `src/app/api/upwork/**`,
`src/app/(app)/upwork/**`, `src/lib/leads/**`, `src/lib/prospect/**`,
`src/lib/knowledge/**`, `src/lib/content/**`, `src/lib/generation/**`,
`src/lib/sales/**`, `src/lib/relay/product-marketing.ts`, and the three named
migrations plus the migrations that actually define the Upwork lifecycle.

---

## 1. Upwork job qualification

**What decides relevance.** A real, pure function — not a stub.
`scoreUpworkFacts()` (`src/lib/upwork/score.ts:109`) computes nine bounded
dimensions from `UpworkJobFacts` only: job quality, commercial value, technical
fit, client quality, competition, timing, scope clarity, proof match, evidence
quality (`score.ts:121-243`), then applies disqualifying hard caps
(`score.ts:248-264`) and maps to a canonical band
(`qualifyCanonicalScore`, `src/lib/scoring/qualification.ts:52`). The legacy
0–10 adapter is `computeUpworkScore()` (`src/lib/score/upwork-rubric.ts:29`).
Job facts come from the deterministic reader `readUpworkJobFacts()`
(`src/lib/upwork/facts.ts:419`), which parses rate, client, proposals, connects,
skills, screening questions, start timing, posted age, suspicious signals and
completeness. Profile choice is deliberately a separate ranking
(`matchProfilesToJob`, `score.ts:297`).

**Where the canonical score is stored.** `upwork_jobs.canonical_score`,
`score_version`, `score_breakdown`, `job_facts`, `scored_at`
(migration `20261021000000_upwork_canonical_score.sql:8-15`), written by
`SupabaseStore.updateUpworkJobScore()` (`src/lib/store/supabase-store.ts:3560`).
Callers: extract route (`src/app/api/upwork/extract/route.ts:118-127`) and
save route (`src/app/api/upwork/jobs/route.ts:82-102`). The job page recomputes
the same number on the fly (`src/app/(app)/upwork/[id]/page.tsx:112-123`).

### Findings

- **[MED] The `proofMatch` dimension is never grounded for Upwork.** The score
  reads `opts.orgProofTags` (`score.ts:112`) and defaults to `[]`; the adapter
  forwards it (`upwork-rubric.ts:62`), but **no caller ever passes it** —
  extract, jobs, job page and new-job page all omit it. Result: `proofMatch` is
  always the constant `0.4` ("No org proof supplied — unverified",
  `score.ts:230-238`) regardless of the org's real approved proof. The
  `orgCapabilities` input is likewise never supplied, so `technicalFit` always
  uses the hardcoded `DEFAULT_ORG_CAPABILITIES` list
  (`src/lib/intelligence-v3/dimensions.ts:278-281`, used at `score.ts:111`).
  Evidence: `grep orgProofTags` → only the type, the scorer and the adapter.
  *Next action:* derive org-wide proof tags (verified proof cards across the
  org's profiles) and the org's real capability set once, and pass them into
  `computeUpworkScore` at the extract/jobs call sites. Until then the two
  dimensions are decorative and can inflate fit.

- **[LOW] Two different scores are shown on the same page.** Header shows the
  recomputed `score.total` (`page.tsx:183`); the action panel shows the
  persisted `job.score` (`page.tsx:199` → `upwork-job-actions.tsx:84,304-311`).
  If score persistence failed (extract swallows the error at
  `extract/route.ts:128-130`) the header can read 7/10 while the apply button is
  disabled. *Next action:* pass `job.score ?? score.total` to the action panel,
  or hide the header number until `job.score` is non-null.

- **[LOW] Dead comment.** `apply/route.ts:16` references `verdictFor()` in
  `upwork-rubric.ts`; the function is now `verdictForQualification`. Cosmetic.

---

## 2. Profile / sender selection

**Intended path.** The generate route ranks only the acting rep's assigned
Upwork profiles (`generate/route.ts:114-132`) with
`rankProfilesForOpportunityForUpwork` + `pickUpworkProfile`
(`src/lib/upwork-v2.ts:659`), which uses best-match, not list order. The match
route uses the canonical sender routing engine with `eligibleProfileIds` as the
authority (`match/route.ts:62-75`, `score.ts:297-318`). Scope is resolved once
by `resolveUpworkRepScope()` + `canActOnUpworkJob()`
(`src/lib/upwork/scope.ts:44-80`).

### Findings

- **[MED] Reply generation does not use the profile that sent the proposal.**
  `reply/route.ts:108` reads the sender from
  `job.messages.find(m => m.type === 'cover')?.senderProfileId`, but **nothing
  ever writes a `cover` message** — the only message writers are
  `logUpworkMessage()` calls in the message/followup routes with types
  `reply`/`followup` (`message/route.ts:76-83`, `followup/route.ts:84-91`), and
  `submit_upwork_application` writes `upwork_proposal_versions` +
  `upwork_applications`, not `upwork_messages`
  (`20261111000000_rpc_org_guards.sql:60-72`). So `coverSenderProfileId` is
  always `null` and line 111 silently falls back to `upworkProfiles[0]` (list
  order). The canonical source exists: `upwork_applications.person_profile_id`.
  The same dead read makes `alreadySentClaims` and the gate's `priorMessages`
  always empty (`reply/route.ts:154-158, 245-247`; also
  `generate/route.ts:192-195`). *Next action:* fetch the application in the
  reply route, use `application.personProfileId` for the sender, and seed
  `alreadySentClaims`/`priorMessages` from `application.proposalText`.

- **[MED] Revenue identity defaults to `assignedIdentityIds[0]`, ignoring
  channel.** `apply/route.ts:150` and `draft/route.ts:109`. `assignedIdentityIds`
  is built from every executable identity on the profile regardless of channel
  (`src/lib/profiles/assigned-profiles.ts:55`). A profile carrying both a
  LinkedIn and an Upwork identity can therefore attribute the Upwork
  application/draft (and its Connects) to the LinkedIn identity.
  *Next action:* `sender.identities.find(i => i.channel === 'upwork')?.id ??
  sender.assignedIdentityIds[0] ?? null` in both routes.

- **[LOW] `matchProfilesToJob` platform fallback is a known wrong default.**
  When `eligibleProfileIds` is omitted it filters `!platform || platform ===
  'upwork'` (`score.ts:307`), but the comment at `score.ts:292-296` says the
  platform column defaults to `linkedin` on import. Both current callers pass
  the eligible set, so this is latent only. *Next action:* drop the platform
  fallback or require the eligible set.

- **[LOW] `rankProfilesForOpportunityForUpwork` passes
  `opportunityIndustries: []`** (`generate/route.ts:688`), so the industry
  component of the match score is always zero even though
  `detectIndustries()` exists (`score.ts:331`). Cosmetic.

---

## 3. Portfolio evidence injected into proposals

**What is injected.** `loadProfileEvidence()` reads six tables with no status
filter (`src/lib/generation/profile-evidence.ts:24-31`), and
`rankGenerationProof()` ranks them (`src/lib/generation/sales-context.ts:267-380`).
Safety filters that **do** exist: proof cards must be verified and not
self-declared fake/test/demo (`sales-context.ts:291`,
`src/lib/relay/profile-intelligence.ts:117-122`); proof items need
`permissionOnFile` (`sales-context.ts:308`); reviews need `safeForOutreach`
(`sales-context.ts:344`). Irrelevant items are dropped by `relevanceScore > 0`
(`sales-context.ts:377`).

### Findings

- **[MED] Unapproved / imported portfolio projects are injected.** The table has
  no status or approval column (`0081_revenue_identity_os.sql:73-81`; the
  enrichment migration adds only content fields,
  `20261004000000_profile_enrichment.sql:48-55`). The batch importer writes
  `source_kind: 'import'` with `published_at` left null
  (`src/app/api/profile-intelligence/batch/[id]/process/route.ts:469-483`), and
  `rankGenerationProof` includes every portfolio project
  (`sales-context.ts:324-341`). The prompt marks them
  `[unverified — your own experience, not a client result]`
  (`sales-context.ts:561`), and `toClaimableText`/`findUnsupportedClaims` treat
  them as supported entities (`sales-context.ts:662`, `519-520`), so the gate
  will not flag them. Net: an imported, never-reviewed project can be cited as
  experience in an Upwork proposal. *Next action:* add an approval flag (or
  reuse `published_at`) and filter it in `rankGenerationProof`; smallest correct
  change is to skip portfolio projects whose `published_at` is null until an
  owner approves them.

- **[MED] An explicit `proofId` bypasses the safety filters.**
  `generate/route.ts:200-237` looks up `evidence.proofCards.find(...)` /
  `evidence.proofItems.find(...)` and injects the first match as
  `rankedProof[0]` with no `isProductionSafeProof` / `permissionOnFile` check,
  despite the comment "only when it is real canonical proof". A crafted API
  call can force an unverified or fake card into the proposal and the claim
  gate. The UI does not send `proofId`, so this is a trust-boundary defect, not
  a live UI bug. *Next action:* reject/ignore a `proofId` that fails the same
  predicates used by `rankGenerationProof`.

- **[LOW] Claim allowlist is broader than the prompt.** `toClaimableText`
  includes every proof card (`sales-context.ts:660`) and every proof item
  (`:661`) regardless of verification/permission, so the deterministic gate
  accepts text the model was never shown. *Next action:* apply the same filters
  in `toClaimableText`/`toAllowedNumbers` as in `rankGenerationProof`.

---

## 4. Proposal personalization

**Intended path.** The generate route builds the target from the job's real
fields — title, description, required skills, budget, timeline, screening
questions, application requirements, tags (`generate/route.ts:177-197`) — and
formats it with `formatTargetBlock` (`sales-context.ts:599-621`). Proof comes
from `store.getProfileEvidence(profile.id)` (`generate/route.ts:161`) and
approved knowledge from `getKnowledgeVersionBlock` (`:170`). Screening answers
are generated into a separate array and gated
(`application-gate.ts:234-290`). This is genuinely job-specific, not a generic
template.

### Findings

- **[LOW] Job description is clipped to 900 chars in the prompt**
  (`sales-context.ts:614`) while scoring reads the full paste. A long job's
  later requirements can be invisible to the writer. *Next action:* raise the
  clip for the proposal target or add an extractive "key requirements" block.

- **[LOW] `alreadySentClaims` is always empty** (`generate/route.ts:192-195`)
  because no `cover` message exists (see §2). The writer is told nothing about
  what it already claimed, so a regenerate can repeat itself.

- **[LOW] Screening answers are not editable in the new-job form**
  (`src/app/(app)/upwork/new/page.tsx` `FormState` has no
  `screeningQuestions`/`applicationRequirements`). They survive the save
  because `updateUpworkJobFields` ignores `undefined`
  (`supabase-store.ts:3550-3551`), so this is a UX gap, not data loss.

---

## 5. Screening questions

**Confirmed good.** Questions come from the job's own `screeningQuestions`
(`generate/route.ts:167`), are injected verbatim into the prompt
(`generate/route.ts:389-391`), and the deterministic gate requires every asked
question to be answered, checks answer length by question type, blocks
non-answers, blocks ungrounded delivery claims, and blocks answers that copy the
cover letter (`application-gate.ts:234-290`). The proposal body is told not to
contain the answers (`generate/route.ts:317-323`). No defect found.

---

## 6. Application outcomes

**Where recorded.**

- Client reply: `POST /api/upwork/jobs/[id]/message` with `direction: 'inbound'`
  logs the message, moves `APPLIED → CLIENT_REPLIED`, sets
  `firstReplyAt`/`latestReplyAt`, emits `UPWORK_CLIENT_REPLIED`, cancels
  follow-up tasks and notifies (`message/route.ts:85-132`). The manual
  `PATCH` path also sets timestamps and emits (`jobs/[id]/route.ts:104-109,
  129-160`).
- Interview / won / lost: `PATCH` sets `interviewAt`/`wonAt`/`lostAt` and emits
  `UPWORK_INTERVIEW`/`UPWORK_WON`/`UPWORK_LOST` (`jobs/[id]/route.ts:110-121,
  129-160`).
- Archive: `POST .../archive` or `PATCH` sets `archivedAt`
  (`supabase-store.ts:3936-3958`, `jobs/[id]/route.ts:119-121`).
- Follow-ups: `POST .../followup` logs `upwork_messages` rows, completes the
  task and schedules the next (`followup/route.ts:78-126`); the sweep emits one
  notification per step (`sweep.ts:40-127`).

There **is** a path to record a client reply. The gaps are below.

### Findings

- **[MED] `latestReplyAt` is never updated after the first reply.** The
  inbound branch is gated on `job.status === 'APPLIED'`
  (`message/route.ts:85`), and the `PATCH` branch is gated on
  `next === 'CLIENT_REPLIED'` (`jobs/[id]/route.ts:104`). A second client
  message on a `CLIENT_REPLIED` or `INTERVIEW` job is logged but leaves
  `latestReplyAt` (and the reply-time metric) stale. *Next action:* in the
  message route, for any inbound message with an application, always set
  `latestReplyAt = now` and `firstReplyAt ??= now`, independent of current
  status.

- **[MED] Manager on-behalf reply logging 500s.** `message/route.ts:94` calls
  `store.updateUpworkJob(id, { status })` **without** the resolved scope, while
  the `PATCH` route passes `repScope` (`jobs/[id]/route.ts:123`).
  `updateUpworkJob` defaults to owner-only for non-admins
  (`supabase-store.ts:3604-3608`), so a manager who passes a managed teammate's
  `repId` (explicitly supported at `message/route.ts:50-63`) passes the scope
  check at line 44 but updates 0 rows and throws `Could not update this job.`
  *Next action:* pass `repScope` at `message/route.ts:94`.

- **[MED] `upwork_jobs.sender_profile_id` is never set by the apply path.** The
  submission RPC updates `revenue_identity_id` and `connects_used` only
  (`20261111000000_rpc_org_guards.sql:74-79`); the backfill that repairs it reads
  `upwork_messages.sender_profile_id` (`20261110050000_..._backfill.sql:81-102`),
  but no message is written (see §2). New applications therefore leave the
  job's sender null, so the dashboard's per-profile attribution falls back to
  "Unknown". *Next action:* add
  `sender_profile_id = coalesce(p_person_profile_id, sender_profile_id)` to the
  RPC in a new migration (one line).

- **[LOW] Timeline offers unreachable stages.** `upwork-job-timeline.tsx:50-76`
  renders all eight stages as clickable; `PATCH` rejects illegal transitions
  (`lifecycle.ts:56-65`), so clicking "Won" from "Saved" shows a raw 400. UX
  only. *Next action:* disable stages not in `TRANSITIONS[status]`.

- **[LOW] Comment/code mismatch.** `lifecycle.ts:53-55` says "WON/LOST require
  an interview", but `CLIENT_REPLIED → WON/LOST` is allowed
  (`lifecycle.ts:60`). Either tighten the transition or fix the comment.

- **[NOTE] No interview-prep module exists.** `src/lib/upwork/**` has facts,
  score, match, pipeline, lifecycle, sweep, scope, integrity, views, dashboard,
  application-gate, draft-key — no interview-prep generator. `INTERVIEW` is a
  status only. This is a missing feature, not a defect.

---

## 7. Product marketing (Relay / Clipdesk)

**How product mentions are selected.** Products are not a parallel table; they
are `category='product'` knowledge entries with a structured `product` JSONB
(migration `20261214000000_v122_company_products.sql:15-24`). The catalog is
`projectPublishedProducts` (`src/lib/knowledge/service.ts:702-739`): published,
unexpired, latest version per key, and not `retired`
(`src/lib/relay/product-marketing.ts:30-33`). The leads draft route re-resolves
the client's `productId` against that catalog on every request and silently
drops unknown/unpublished ids (`src/app/api/leads/[id]/draft/route.ts:135-151`).
The brief gate names a product only in commercial mode + a commercial objective
+ a warranted message (`src/lib/ai/brief.ts:402-424`), and product
`approvedClaims` are added to the gate's allowlist
(`src/lib/ai/draft-stream.ts:152-155`). Personal vs commercial **is**
distinguished on that path, and there is no forced product mention.

### Findings

- **[MED] The product gate is bypassed by the shared evidence block.**
  `formatEvidenceBlock` always appends `formatKnowledgeBlock`
  (`sales-context.ts:575-577`), and `formatKnowledgeBlock` includes
  `category === 'product'` entries (`sales-context.ts:533-550`). Every
  generation path that calls it — Upwork generate/reply
  (`generate/route.ts:248`, `reply/route.ts:183`), email
  (`src/lib/email/service.ts:309-324`), inbound reply
  (`src/lib/inbound/reply.ts:165`), execution handoff
  (`src/lib/execution/service.ts:330`), job discovery
  (`src/lib/job-discovery/documents.ts:214`), and the leads draft writer
  (`src/lib/ai/draft.ts:357`) — therefore receives the Relay and Clipdesk
  descriptions unconditionally. In personal mode `brief.product` is null, but
  the product text is still in the prompt; the V13 claim that personal mode
  "omits it" is only true of the brief line, not the evidence block. The
  Upwork/email/inbound paths have no mode gate at all. *Next action:* give
  `formatKnowledgeBlock` an allowlist (or strip `product` entries in
  `buildUserPrompt` when `brief.product` is null) so the evidence block and the
  brief gate agree.

- **[LOW] Explicit commercial mode is not propagated to the returned brief.**
  `compileCommunicationBrief` resolves `mode = requestedMode ??
  modeRecommendation.mode` (`brief.ts:361`) and uses it for the product gate
  (`:407`), but returns `mode: modeRecommendation.mode` (`:438`). An explicit
  `communicationMode: 'commercial'` can therefore include a Product line while
  the brief prints `(personal mode)`. *Next action:* return the resolved `mode`.

- **[LOW] Prohibited product claims are prompt-level only.** `neverClaim` is
  injected into the prompt (`src/lib/relay/message-forge.ts:540`) but
  `evaluateCommunication` does not reject a prohibited claim verbatim. Known
  and accepted for V13; a `neverClaim` gate input is the upgrade path.

- **[LOW] `internal` products are still marketable.** `isMarketableProduct`
  excludes only `retired` (`product-marketing.ts:30-33`). Known/accepted.

- **`src/lib/content/**` does not consume `company_products` or
  `company_knowledge_entries` at all (grep: only unrelated uses of the word
  "product"). Product claims live entirely in `src/lib/knowledge/service.ts`
  and `src/lib/sales/company-knowledge.ts`. No defect there.

---

## 8. Product revision / archive behavior

**Confirmed working.** `reviseEntry` creates a new draft version linked by
`supersedes_id` (`knowledge/service.ts:467-519`); `publishEntry` sets approval
metadata and refuses to re-publish an archived entry
(`:435-461`, error class at `:143-148`); `archiveEntry` is terminal
(`:521-536`); `projectPublishedProducts` picks the highest published,
unexpired, marketable version (`:702-739`); `getKnowledgeVersionBlock` picks
the highest published version and reports superseded keys (`:682-694`).

**Propagation.** New generations re-read the catalog/block every request
(leads draft `leads/[id]/draft/route.ts:135-151,235`; Upwork generate/reply
`generate/route.ts:170`, `reply/route.ts:132`; email `email/service.ts:313`;
inbound `inbound/reply/route.ts:97`). An unknown/archived/retired id degrades
to "no product", so a revision or archive does propagate to subsequent
proposals. Saved drafts/applications are snapshots and are not re-grounded —
expected.

### Findings

- **[LOW] `upsertEntry` can create a half-formed product.** For
  `category === 'product'` with no `product` payload it derives
  `normalizeProductProfile({ name: title, description: body })`
  (`knowledge/service.ts:419-421`), producing a product with empty
  `approvedClaims`/`prohibitedClaims`. This is intentional for the generic
  knowledge UI, but such a product is immediately marketable once published.
  *Next action:* if product entries should always be admin-structured, route
  generic product edits through `registerProduct`/`editProduct` instead.

- **[LOW] `projectKnowledgeVersionBlock` superseded-key wording is ambiguous.**
  When two versions of a key are published, the prompt says "Superseded by a
  newer approved version — do not use: [key]" while the block also includes the
  newer version's text (`knowledge/service.ts:658-666,546-548`). Not a data
  bug; clarify the wording or list the superseded version ids.

---

## Ranked minimal code changes

1. **Reply route: use the application's sender and proposal.**
   `src/app/api/upwork/jobs/[id]/reply/route.ts` — fetch
   `store.getUpworkApplication(id)`; set `senderProfileId` from
   `application.personProfileId`; seed `alreadySentClaims`/`priorMessages` from
   `application.proposalText`. Fixes the wrong-profile default and the empty
   grounding (§2, §4, §6).
2. **Message route: always maintain reply timestamps, and pass the scope.**
   `message/route.ts:85-94` — update `firstReplyAt ??= now` / `latestReplyAt =
   now` for any inbound message with an application; call
   `store.updateUpworkJob(id, { status }, repScope)`. Fixes stale reply metrics
   and the manager 500 (§6).
3. **Channel-correct the revenue identity default.**
   `apply/route.ts:150`, `draft/route.ts:109` — prefer the profile's `upwork`
   identity over `assignedIdentityIds[0]` (§2).
4. **Gate the explicit `proofId`.** `generate/route.ts:200-237` — require the
   same `isProductionSafeProof` / `permissionOnFile` predicates used by
   `rankGenerationProof` (§3).
5. **Filter unapproved portfolio projects.** `sales-context.ts:324-341` (or
   `loadProfileEvidence`) — skip projects with null `published_at` / no
   approval until an owner publishes them (§3).
6. **Make the product evidence block agree with the product gate.**
   `sales-context.ts:533-578` + `src/lib/ai/draft.ts:357` — omit `product`
   entries when the brief has no product (personal/silent mode); the Upwork /
   email / inbound paths need the same relevance/mode rule (§7).
7. **Pass real org proof/capabilities into the Upwork score.**
   `extract/route.ts:118`, `jobs/route.ts:82` (and the two pages) — supply
   `orgProofTags` / `orgCapabilities` derived from the org's verified proof so
   `proofMatch` and `technicalFit` stop being constants (§1).
8. **Set `sender_profile_id` in the apply RPC.** New migration, one line in
   `submit_upwork_application` (§6).
9. **Stop wiping `budget_max` for fixed jobs.** `extract/route.ts:181` returns
   `budgetMax: ''`; echo `fixedBudget` so the new-job save preserves the
   canonical min=max budget (§4/§8 data-quality note below).
10. **Seed `lastClientMsg` from existing inbound history.**
    `src/components/upwork-communication.tsx:27` — initialize from the latest
    `job.messages` inbound entry so "Generate reply" works on a reload (§6 UX).
11. **Single score source on the job page.** `page.tsx:199` — use
    `job.score ?? score.total` (§1).
12. **Return the resolved mode from the brief.** `brief.ts:438` (§7).

### Data-quality note (not a code defect)

`extract/route.ts:180-181` always returns `budgetMax: ''`, and
`upwork/new/page.tsx:145-146,198-199` then saves `budgetMax: null` for
fixed-budget jobs, wiping the `budget_min == budget_max` invariant the extract
route deliberately set (`extract/route.ts:97-100`). Display falls back to
`budgetMin`, and scoring uses `budgetMax ?? budgetMin`, so the impact is limited
to stored data and any surface reading `budget_max` directly. One-line fix in
the extract SSE.

---

## Confirmed-good (no change needed)

- Canonical Upwork scoring is real, pure, band-aligned and persisted; the job
  score is independent of profile choice (`score.ts:1-12,297-318`).
- Profile eligibility uses the acting rep's assignment as the authority; an
  ineligible `profileId` is rejected, not silently replaced
  (`generate/route.ts:124-142`).
- Screening answers are job-grounded and deterministically gated, including
  "every asked question answered" (`application-gate.ts:285-289`).
- The client-reply path exists and records first/last reply, interview, won,
  lost, archive, follow-up and delete events with idempotent keys.
- Product revisions create a new draft version, archive is terminal, and the
  published catalog is re-resolved on every generation.
- Prohibited product claims reach the writer as `neverClaim` (prompt-level).
