# Relay — Release Truth (V10.2 / PR #98)

Date: 2026-12-08
Branch: `feat/relay-v102-production-regression` @ `6d3d5cf9` (== PR #98 head)
Production: https://relay.bpulse.dev

---

## 1. Verdict

```
DEPLOYED:          80e874a0  (main, V7.2)   — the code production is running
RELEASE CANDIDATE: 6d3d5cf9  (PR #98 head)  — 37 commits / 229 files ahead of main
STATUS:            CODE READY — RELEASE BLOCKED ON OWNER ACTIONS (§7)
DEPLOY:            NOT PERFORMED from this workspace
```

**The errors the owner reported are in the deployed V7.2 code.** Every fix on
this branch is unreleased: merging or committing changes nothing in production.
Deploying this branch (PR #98) is required, after the owner actions in §7.

---

## 2. Deployed vs latest delta

| Fact | Value |
|------|-------|
| Production `/api/version` | `sha=80e874a0…`, `appVersion=0.8.0`, `databaseProvider=postgres`, `authProvider=aiven` |
| Production `/api/deploy-status` | `{"state":"idle","sha":null}` |
| `main` / `origin/main` | `80e874a0` (V7.2 — "per-channel assignment + drop Vercel") |
| This branch / PR #98 head | `6d3d5cf9` |
| Delta | 37 commits ahead, 0 behind, 229 files, +31,742 / −294 |
| New migrations vs main | 18 (V7.3.1 → V10.1) |
| Merge base | `80e874a0` (production == the base) |

Open PR stack (all target `main`, all `MERGEABLE`):

| PR | Head | Title | CI |
|----|------|-------|----|
| #95 | `abd0ee6f` | V8.1 — Eight-day BD onboarding | `test` red (4 contracts) — fixed by later commits |
| #96 | `40a57e49` | V9 — Intelligence Core | green |
| #97 | `29495fd9` | V10 — Autonomous Growth OS | green |
| #98 | `6d3d5cf9` | V10.1 — Master Audit & Revenue Readiness | green |

`#95 ⊂ #96 ⊂ #97 ⊂ #98` (verified with `git merge-base --is-ancestor`).
**Merge #98 alone** — its branch already contains #95–#97 — or merge in order
after #95's red is understood. #95's `test` failure is four contract tests
(the new `/training` route, the team-nav surface count, and white-on-light in
`src/components/training/training-workspace.tsx`); the same suite is green at
#98. Nothing here is merged; do not describe V10.x as shipped.

> Concurrent work: another agent is adding V10.2 (untracked
> `20261213000000_v102_sender_confirmation.sql`, `src/**` edits). It is WIP, not
> part of the #98 candidate; the ledger pin in §3 is a snapshot.

---

## 3. Migration ledger

| Fact | Value |
|------|-------|
| Numbered files | 247 in the #98 candidate (184 with 14-digit prefixes, 63 legacy 4–5 digit); 248 in the working tree with the untracked V10.2 file |
| Unique prefixes | 246 (247 with the V10.2 file) |
| Collisions | 1 — `20261110080000` shared by the policy-skipped v4.9 reconciliation and `..._upwork_lifecycle_v51.sql` (documented, exempt) |
| New since main | 18 in the candidate (19 in the working tree) |
| Local ledger (`relay_local_mac`) | 229 recorded, 17 pending |
| Production ledger | owner-gated; read with `node scripts/apply-migrations.mjs` (read-only, no DDL URL) |

Local pending set (17): `0044_seed_revenue_identities`, `0079_seed_client_contracts`,
`0080_seed_portfolio_projects`, `20261208130000_per_channel_responsibility`,
`20261208140000_provenance_repair_backup`, `20261209120000_bd_training_program`,
`20261210000000_v9_company_knowledge`, `20261210010000_v9_opportunity_dossiers`,
`20261210020000_v9_relay_brain`, `20261211000000_v10_training_curriculum`,
`20261211010000_v10_upwork_application_unique`, `20261211030000_v10f_dossier_research`,
`20261211040000_v10_discovery_sources`, `20261212000000_v101_commercial_outcomes`,
`20261212010000_v101_discovery_quality`, `20261212030000_v101_outcomes_stage_taxonomy`,
`20261212040000_v101_revision_org_created_idx`.

The local DB has V10.1 objects applied out-of-band, so it is **not** a valid
apply rehearsal. Rehearse on a staging clone (§7).

Ordering: `scripts/apply-migrations.mjs` sorts lexicographically. That is safe
for the 14-digit prefixes (lexicographic == numeric); the legacy 4–5-digit files
sort non-numerically but are already recorded. New migrations keep the 14-digit
form.

Ledger audit: `npx vitest run tests/qa-relay-release-readiness.test.ts --silent`.
It fails on a non-policy duplicate prefix, a 14-digit prefix out of numeric
order, a manifest version absent from disk, or a local-ledger pending set that
drifted from the pinned list (opt-in; skips without a database URL).

---

## 4. Environment / deployment

`/api/version` confirms production runs `postgres` + `aiven`. `.env.local` and
`.env.staging` agree (`postgres`/`aiven`); the `.env.*pre-aiven.bak` files are
`neon`/`neon` (historical).

The only in-repo production env artifact, `.env.production.backup`, is **stale
and redacted**: `RELAY_DB_PROVIDER="[SENSITIVE]"`, Supabase + `VERCEL_*` keys,
and it fails production validation (missing `RELAY_DDL_DATABASE_URL` and the
four `RELAY_AI_*` cap keys). The real production env is on the VPS
(`/home/deploy/apps/relay/.env.production`) and is owner-gated.

```bash
env -i PATH="$PATH" node scripts/qa/env-validation.mjs \
  --mode=production --env-file=.env.production.backup
# RESULT: FAIL — RELAY_DB_PROVIDER invalid; RELAY_AI_* + RELAY_DDL_DATABASE_URL missing
```

Ambiguity to resolve owner-side: the runtime CA variable is `DATABASE_SSL_CA`
(inline PEM or path). `deploy/activate.sh` comments that `.env.production` sets
`AIVEN_CA_CERT_PATH`, but **no code reads that name**; activate.sh instead
exports `DATABASE_SSL_CA` from `/home/deploy/apps/relay/aiven-ca.pem`. Confirm
the VPS env uses `DATABASE_SSL_CA` (or relies on the activate.sh fallback).

Provenance repair (V7.3.1, owner-gated): migration
`20261208140000_provenance_repair_backup.sql` creates the snapshot table only;
`npm run repair:provenance` (`scripts/repair-sender-provenance.ts`) performs the
data repair in `--dry-run` / `--apply` / `--rollback <runId>` modes and needs the
owner DDL connection. Evidence-only, idempotent, reversible.

---

## 5. CI / Vercel blockers

- **Vercel GitHub App is blocked.** Every open PR carries two FAILURE status
  contexts, `Vercel – bpule-relay` and `Vercel – scout-inbox`, linking to
  `vercel.com/knowledge/why-is-my-account-deployment-blocked`. That leaves all
  four PRs `UNSTABLE`. Production deploys through the VPS/pm2 workflow
  (`deploy.yml` → `deploy/activate.sh`); main dropped Vercel in `80e874a0`.
  **Owner:** remove/suspend the Vercel GitHub App integration (GitHub →
  Settings → Applications) or resolve the blocked account. No workflow-file
  change fixes this.
- **PR #95 `test` red** (4 contract tests) — see §2; green at #98.
- **Supabase secrets absent** in CI, so the `rls-adversarial` job is skipped by
  design (it does not exercise Aiven). Not a blocker; the repository-artifact
  RLS contracts in the readiness suite cover the new tables.
- **Deploy secrets.** `deploy.yml` needs `VPS_SSH_KEY`, `VPS_HOST` and
  `RELAY_DDL_DATABASE_URL`. This token cannot read secret names (GitHub 403),
  so the owner must confirm all three are set before dispatching.
- `release-manifest.json` / `qa-artifacts/release-state.json` are stale
  generated artifacts (2026-10-28 / 2026-11-18). Regenerate with
  `pnpm qa:release && pnpm qa:manifest`; do not hand-edit.
- **Deploy identity fixed (this audit).** `deploy.yml` now resolves
  `RELEASE_SHA` from the checked-out commit and uses it for the build identity,
  the release directory and activation. Previously a pinned `release_sha` was
  checked out while `github.sha` (the dispatch ref's HEAD) was baked into
  `/api/version` and the release path, so a pinned deploy would report one SHA
  while serving another. No other workflow change was needed or safe.

---

## 6. Rollback

Unchanged: Aiven point-in-time recovery, or a new additive reverse migration;
application rollback via `relay-current` → previous release (two retained).
Never delete a ledger row to re-run a migration.

---

## 7. Owner actions (in order)

1. **Clear Vercel.** Remove the Vercel GitHub App integration (or unblock the
   account) so the PRs leave `UNSTABLE`.
2. **Merge the candidate.** Merge PR #98 (contains #95–#97) to `main`, or merge
   #95 → #96 → #97 → #98 in order. Do not describe V10.x as shipped until merged.
3. **Production credentials.** Confirm the repository secrets `VPS_SSH_KEY`,
   `VPS_HOST` and `RELAY_DDL_DATABASE_URL` are set; provide the owner DDL DSN
   (`avnadmin`/`postgres`) as `RELAY_DDL_DATABASE_URL` and/or VPS `.env.ddl`,
   and place `aiven-ca.pem` at `/home/deploy/apps/relay/aiven-ca.pem`. No
   secret was requested or printed by this audit.
4. **Staging migration rehearsal (owner-run):**
   ```bash
   node scripts/qa/env-validation.mjs --mode=staging --env-file=.env.staging
   RELAY_DDL_DATABASE_URL=<staging-owner-dsn> node scripts/apply-migrations.mjs
   ```
   Confirm the pending set applies and re-runs cleanly (idempotent resume).
5. **Release gate refresh (owner-run, full suite):**
   `pnpm qa:release && pnpm qa:manifest` with `E2E_BASE_URL` pointed at a
   deployed preview; confirm `gitSha` == the merged commit and
   `migrationVersion` == the newest migration on disk.
6. **Provenance repair (owner-run, optional):** `npm run repair:provenance`
   (`--dry-run` first) after the deploy, then `--apply`; keep the run id.
7. **Production deploy (owner-run):** dispatch `.github/workflows/deploy.yml`
   with `confirm_production_release = "I APPROVE"` and `release_sha` = the merged
   commit, after a pre-deploy Aiven snapshot. Verify `/api/version` reports the
   new SHA.

---

## 8. Verification log (this workspace)

| Check | Result |
|-------|--------|
| `npx tsc --noEmit` | exit 2 — 4 errors, all in the concurrent V10.2 WIP `src/lib/conversation/sender-review.ts`; this task's files are clean (tests are excluded from tsc) |
| `npx vitest run tests/qa-relay-release-readiness.test.ts --silent` | 41 passed |
| Migration duplicate-prefix audit | 1 documented policy collision, 0 others |
| `apply-migrations.mjs` read-only pending check | 17 pending, fails closed with the DDL request (exit 1) |
| `deploy.yml` YAML parse | valid (ruby YAML) |
| `env-validation.mjs --mode=production` (`.env.production.backup`) | FAIL, keys only |
| Production `/api/version`, `/api/deploy-status` | read-only GET |
| Production writes / deploys | none |
