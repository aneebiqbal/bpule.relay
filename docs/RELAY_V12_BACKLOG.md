# V12 autonomous execution backlog

Baseline: PR #100 merged at `70032e78` (V11). **V12 = PR #101** (2 commits, `dc649d62`). Production `/api/version` = `80e874a0` (V7.2, deploy idle). Remote `main` = `754785b6` (merge of #100).

## Sprint 1 — production truth & data audit
- [x] Verify deployed SHA, appVersion, provider, deploy state (read-only). Evidence: `/api/version` = 80e874a0, appVersion 0.8.0, scoring relay_decision_v3.3.0, postgres/aiven.
  - Status: DONE. Blocker: production DB/VPS credentials are owner-gated; no production conversation export performed.
- [x] Verify canonical release branch vs remote main. Evidence: PR #100 MERGEABLE, 10 commits, 7 merge-commits behind main.
  - Status: DONE (audit). Rebase/merge is owner-gated.
- [ ] Production communication data audit (sample sizes, failure rates).
  - Owner: TBD. Blocker: no read-only production DB/SSH access. Local DB is a 10-lead QA fixture, not production.

## Sprint 8 — live-model benchmark
- [x] Build stratified live scenario fixture (51 cases incl. A–L). `tests/fixtures/v12-live-communication-cases.json`.
- [x] Build harness running the real `streamDraft` path + deterministic checks + blinded judge + latency/cost. `tests/v12-live-communication-benchmark.test.ts`.
- [x] Baseline run: 51 cases, 44 judged, p50 5.5s / p95 10.3s / max 16.4s, $0 (free tier). Judge: relevant 4.36, natural 4.27, strategic 4.14, identity 4.86, specific 3.16, commercially_useful 3.18. Identity: 0 sender leaks, 0 forbidden hits, 0 formulaic openers.
- [x] Baseline defects found: 5 empty drafts (company gate marked UNSAFE), closed/referral mishandled, `i work with` generic false positive, praise/repeated-name tells.
- [x] Fixes: company non-unsafe + dm-only; specificity check proactive-only; closure/refusal phrase coverage; referral reopen; praise + repeated-name + vague-overlap tells; connection/DM prompt specificity.
- [x] Improved full run + before/after report (`docs/RELAY_V12_BENCHMARK_{BASELINE,FINAL}.json`).
- [x] Follow-up PR #101 opened (V12 not in main; #100 merged at the V11 head).
- **Blocker:** no held-out split and no independent judge model (same provider family); judge schema needs a retry because the model sometimes returns booleans.

## Sprint 2–7, 9–11 — communication intelligence
- [ ] Persona/versioned communication profiles (V11 added profile blocks; verify founder vs BD voice separation).
- [ ] Relationship memory compaction (conversation_states/sales_memory) — audit for stale context.
- [ ] Research retrieval objective-scoping — verify `selectEvidenceForObjective` is wired into every generation path (Upwork, email, follow-up).
- [ ] Video/audio/transcript context — audit existing ingestion; minimal integration only.
- [ ] Feedback loop: draft → edit → sent → outcome learning. Audit existing tables (`content_draft_feedback`, `edit_learning`, `message_evaluations`).
- [ ] Commercial measurement denominators (approval/edit/identity-error rates).
- [ ] Conversation workspace actions (shorter / more natural / answer directly / close / no action).
- [ ] Release closure: rebase #100 onto main, full suite, build, browser acceptance.

## Cross-cutting audit (Sprint 12)
- [ ] Legacy generation routes / duplicate prompt authorities.
- [ ] Dead buttons, cache keys, missing permissions, silent failures.
