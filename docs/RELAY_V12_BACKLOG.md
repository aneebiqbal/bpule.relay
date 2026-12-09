# Relay V12.1 — execution backlog

Baseline: PR #101 head `7b718f43` (V12). V12.1 integration branch adds 12 commits on top.
Production `/api/version` = `80e874a0` (V7.2, deploy idle). Remote `main` = `754785b6`.
Production data access: **BLOCKED** — every `DATABASE_URL`/`AIVEN_*` in `.env.local` points at
`127.0.0.1:5433/relay_local_mac` (10-lead QA fixture); no `VPS_SSH_KEY` / `RELAY_DDL_DATABASE_URL`.

## Done (V12.1)
- [x] Release closure recon: `docs/RELAY_V12_RELEASE_CLOSURE.md` — git reconciliation, 17 local
  pending migrations, production ledger/backup/Vercel owner-gated, 11-step owner action list.
- [x] Relationship intelligence: `CommunicationMode` (personal/commercial/auto) with
  suppression-safe resolution; `recommendedObjective` + `recommendSilence`; `extractAlreadyAskedTopics`.
- [x] Objective-scoped evidence: `deriveObjectiveFromStrategy` + `selectEvidenceForObjective`
  (capped at 2) wired into `buildUserPrompt`; dead code now live.
- [x] Factual-integrity gate: wrong company = `identity` (unsafe) vs missing company = `company`
  (regeneratable); approved-claims guard for first-person achievements; AI-authenticity honesty;
  connection notes may not ask a question.
- [x] Specificity gate: surveillance openers without a leading "I"; connection greeting required;
  connection overlap claim needs approved sender evidence; one-word answers must use the client's
  word; client company corrections must be used.
- [x] `groundingFor` now includes `strategy.relevantProof` / `allowedNow` (fixed a false positive
  where a sourced dbt/Airflow claim was held as unsupported).
- [x] `latestInbound` is the client's last turn, not the whole thread (fixes question coverage and
  the short-answer rule).
- [x] Deterministic fallback no longer opens with surveillance language.
- [x] Held-out benchmark: 28 frozen unseen cases, dev/held-out split, consistency sampling,
  human-review scorecard, abstention taxonomy separating correct abstention / unresolved evidence /
  quality-held / regenerate.
- [x] Composer: preparation panel (recipient, sender, objective, intent, best next action, top proof),
  single Regenerate; Upwork reply route now org-bound + `canActOnUpworkJob` + manager scope.

## Blocked / not done
- [ ] Production conversation-data audit — no read-only prod DB/SSH. Local aggregate only (10 leads).
- [ ] Media/transcript integration — no transcript/caption ingestion exists in `src`; extension
  point documented, not built.
- [ ] Upwork `followup` / `message` on-behalf routes still admin-only (reply is fixed).
- [ ] Full Upwork/LinkedIn prompt unification (both now gated, still separate prompts).
- [ ] Independent judge model (judge is the same provider family).
- [ ] Deploy: owner-gated (Vercel app, Aiven DDL DSN, VPS SSH, snapshot).

## Verification
- tsc clean · eslint 0 errors · build green · **7077 passed / 0 failed / 48 skipped**.
- Held-out live benchmark: see `docs/RELAY_V12.1_HELDOUT.md`.
