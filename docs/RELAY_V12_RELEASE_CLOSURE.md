# Relay V12.1 — Release Closure

- **Date:** 2026-12-09
- **Scope:** read-only production/git reconnaissance + local migration rehearsal. No merge, push, deploy, SSH, or production write was performed.
- **Release candidate:** PR #101, branch `feat/relay-v103-release-stabilization`, head `7b718f4342ca78b247d4a45b33c150f7eabf3a13` (short `7b718f43`).
  **Superseded by V12.1** — the branch now carries the V12.1 communication-intelligence work; see the
  V12.1 addendum at the end of this document for the current release SHA.
- **Production host:** `https://relay.bpulse.dev`
- **Worktree:** `v121-release` at `7b718f43` (clean).

---

## 1. Production truth (live endpoints, read-only)

`GET /api/version` (2026-12-09):

```json
{"sha":"80e874a044aa7d5b94e01dc1bb1ca8e7c120e7c0","shortSha":"80e874a","ref":null,"deploymentId":null,"env":"production","buildTime":"2026-12-07T02:15:07.775Z","appVersion":"0.8.0","scoringVersion":"relay_decision_v3.3.0","buyerIntentVersion":"buyer_intent_v5","databaseProvider":"postgres","authProvider":"aiven"}
```

`GET /api/deploy-status`:

```json
{"state":"idle","sha":null,"startedAt":null,"finishedAt":null,"error":null}
```

- **`/api/health` does not exist** — HTTP 404 (Next.js HTML 404 page). The authenticated health surface is `/api/admin/health` (401 without a session; not called).
- `/` returns HTTP 200.
- Production is on **V7.2** (`80e874a0`), not the V12.1 candidate. Deploy is idle: nothing in flight, nothing failed.

## 2. Git reconciliation

| Ref | SHA | Note |
|---|---|---|
| local `v121-release` (HEAD) | `7b718f43` | == PR #101 head == `origin/feat/relay-v103-release-stabilization` |
| `origin/main` | `754785b6` | merge of PR #100; base of PR #101 |
| merge-base(`origin/main`, HEAD) | `70032e78` | V11 head that #100 merged |
| PR #100 merge commit | `754785b6` | merged 2026-12-09T11:16:06Z from `70032e78` |

Commit graph (relevant slice):

```
* 7b718f43 (HEAD -> v121-release, origin/feat/relay-v103-release-stabilization)
* dc649d62 test(relay): V12 live-model communication benchmark + evidence
* 3c43683c fix(relay): V12 communication gate and intent correctness
| * 754785b6 (origin/main) Merge PR #100  ← parents 495763d8 + 70032e78
| |\
| |/
* | 70032e78 feat(relay): V11 unified Upwork generator + composer context
```

- `git rev-list --left-right --count origin/main...HEAD` = **8 3**: `origin/main` has 8 commits not in HEAD (the #93–#100 merge chain), HEAD has 3 commits not in `main` (the V12 work).
- **PR #101 is `MERGEABLE`, `mergeStateStatus: UNSTABLE`, `reviewDecision: ""`.** The only red contexts are the two external Vercel status checks (§6). All four CI jobs are green: `lint-typecheck-build`, `test`, `rls-adversarial`, `release-gate` (run `48301093454`).
- PR #101 changes **14 files, none under `supabase/migrations`** — V12.1 adds **no new migrations**. The migration delta for this release is zero.
- Local `main`/`origin/main` refs in this worktree were fetched fresh; `origin/main` = `754785b6` is the true production baseline (the older docs that cite `80e874a0` as `main` are stale).

## 3. Migration ledger

Repo ledger (`supabase/migrations`):

- **250 files total; 248 numbered** (`^[0-9]+_`), 2 unnumbered helpers (`apply_observability_ddl.sql`, `helper_add_identity_assignments_updated_at.sql`).
- Highest prefix: **`20261213000000`** (`20261213000000_v102_sender_confirmation.sql`).
- **`0044_seed_revenue_identities.sql`, `0079_seed_client_contracts.sql`, `0080_seed_portfolio_projects.sql` all exist.** They are demo/fixture seeds bound to hardcoded production-era profiles (`60000000-…-10/11`) and `auth.users` rows (`fizza@scout.dev`, `zaira@scout.dev`, …).
- One documented prefix collision: `20261110080000` shared by `…_responsibility_reconciliation_v49.sql` (policy-skipped unless `RELAY_INCLUDE_V49=1`) and `…_upwork_lifecycle_v51.sql`. Exempt; the runner fails closed on any other duplicate.

### 3.1 Pending-migration abort risk (real)

`scripts/apply-migrations.mjs` applies every pending numbered file in one transaction; a failure is left unrecorded and the runner exits non-zero. `deploy/activate.sh` runs it **before** switching `relay-current` and calls `fail` on non-zero, so a failing seed **aborts the deploy** (no app switch, previous release stays live).

If the production ledger does not already contain `0044`, `0079`, `0080`, the runner will attempt them. `0079`/`0080` insert into `client_contracts`/`portfolio_projects` with `(select p.id from profiles p where p.id = '60000000-…')`; on a database without those fixture profiles the statements still succeed (scalar subquery yields NULL) but are pointless, while `0044` inserts into `auth.users`/`auth.identities` and can fail on Aiven/Postgres 18 constraints. Treat all three as **expected-failure demo seeds** and skip them.

**Mitigation (owner, before dispatch):** set `RELAY_SKIP_MIGRATIONS=0044,0079,0080` in `/home/deploy/apps/relay/.env.production`. `activate.sh` runs `. .env.production` with `set -a`, so the runner receives it; the runner's skip list is honored in both the read-only and DDL branches. `deploy.yml` itself passes only `RELAY_DDL_DATABASE_URL` and does **not** set this variable, so it must live in the VPS env (or be added to the dispatch). Do **not** use `RELAY_SKIP_MIGRATIONS=1` for a release that needs the V11 migrations applied.

### 3.2 Local read-only rehearsal (scratch DB)

Target: `relay_local_mac` on `localhost:5433` (verified scratch: 205 public tables, ledger table present). Read-only pending check only — **nothing applied**:

```bash
DATABASE_SSL=false SERVICE_DATABASE_URL="postgres://mac@localhost:5433/relay_local_mac" \
  node scripts/apply-migrations.mjs
```

Result (exit 1, fail-closed pending report, as designed):

```
17 pending migration(s) require an owner-level DDL connection: 0044_seed_revenue_identities.sql,
0079_seed_client_contracts.sql, 0080_seed_portfolio_projects.sql,
20261208130000_per_channel_responsibility.sql, 20261208140000_provenance_repair_backup.sql, …
Set RELAY_DDL_DATABASE_URL (CI secret or VPS .env.production). The app/service roles are DML-only.
```

- Local ledger: **230 recorded** rows; **17 pending**; 230 + 17 = 247 = numbered files minus the one policy skip. The pending list matches `tests/qa-relay-release-readiness.test.ts` `LOCAL_PENDING` exactly.
- This is a **pending-list rehearsal only**, not an apply rehearsal. The runbook and `tests/qa-relay-data-integrity.test.ts` (R1–R4) already establish that `relay_local_mac` is not a valid apply target (V10.1 objects applied out-of-band). A true apply rehearsal needs a staging clone with the owner DSN.
- **Production ledger/pending set: BLOCKED.** `RELAY_DDL_DATABASE_URL` is absent from `.env.local` (presence-only check); production DB access is owner-gated. The owner must run the same read-only command against production (or a staging clone) before dispatch.

## 4. Deploy path (verified from files)

- `.github/workflows/deploy.yml`: `workflow_dispatch` only; requires `confirm_production_release == "I APPROVE"`; `permissions: contents: read`; concurrency group `relay-production`; checks out `release_sha` (default dispatch ref), resolves `RELEASE_SHA=$(git rev-parse HEAD)`, builds standalone, ships `release.tar.gz` + `ops.tar.gz` (`supabase/migrations`, `scripts/apply-migrations.mjs`, `deploy/`), then `ssh … bash deploy/activate.sh "$RELEASE_SHA"` with `RELAY_DDL_DATABASE_URL` from the repo secret.
- `deploy/activate.sh`: writes `deploy-status.json`; extracts; links `.env.production`; **DDL precedence** = dispatcher secret → `.env.production` → `.env.ddl`; translates `AIVEN_CA_CERT_PATH` → `DATABASE_SSL_CA`, falls back to `/home/deploy/apps/relay/aiven-ca.pem`; applies migrations (or fails closed); installs job timers if passwordless sudo; atomic `relay-current` switch; pm2 restart with `RELAY_GIT_SHA`; health-checks `/login` (30 × 2s) and **auto-rolls back** to the previous release on failure; prunes to the last 2 releases; writes `live`.
- **CA alias risk:** the runtime and runner read only `DATABASE_SSL_CA`. `AIVEN_CA_CERT_PATH` is translated by `activate.sh` but read by no code. If the VPS env sets only `AIVEN_CA_CERT_PATH` and `activate.sh` is bypassed, TLS verification fails. Confirm the VPS uses `DATABASE_SSL_CA` or relies on the `aiven-ca.pem` fallback.
- **Release-SHA guards:** `ci.yml` → `release-gate` → "Deploy workflow guard" parses both workflows as YAML, asserts `! grep -niE 'vercel' deploy.yml`, `git rev-parse HEAD`, `env.RELEASE_SHA`, and rejects `RELAY_GIT_SHA: ${{ github.sha }}`. `tests/release-approval-gate.test.ts` asserts manual-dispatch-only + `I APPROVE`; `tests/deploy-rollback.test.ts` behaviorally tests the activate rollback. All green in PR #101.
- **Owner-gated deploy secrets:** `VPS_SSH_KEY`, `VPS_HOST`, `RELAY_DDL_DATABASE_URL`. This token cannot read secret names (GitHub 403); the owner must confirm all three are set.

## 5. Backup / rollback readiness

- **No in-repo scheduled backup.** `supabase/aiven/backup-restore-test.sh` exists: it dumps a source DB with `pg_dump` (custom format), restores into a disposable DB, and checks schema + exact row-count parity. It is a **certification harness, not a scheduled backup**, and requires `AIVEN_ADMIN_URL` (owner-gated). It was **not run** in this session.
- Runbook rollback path: Aiven point-in-time recovery (platform-managed), or a new additive reverse migration, or application rollback to the previous `relay-current` release (last 2 retained). PITR is an Aiven platform feature and is **not verified here**.
- **Status: BLOCKED / unverified.** The owner must (a) confirm an Aiven snapshot/PITR window exists for the deploy time, and (b) optionally run `supabase/aiven/backup-restore-test.sh` on a disposable database. Application-level rollback is tested and ready.

## 6. Vercel check status

- PR #101 carries two **FAILURE** status contexts: `Vercel – bpule-relay` and `Vercel – scout-inbox`, both linking `https://vercel.com/knowledge/why-is-my-account-deployment-blocked` ("Account is blocked"). This is an external GitHub App / account state, present on merged PRs too; it is **not** a code signal and does not block a merge (`main` is unprotected).
- The repository has **no Vercel dependency**: no `vercel.json`, no `.vercel`, no `VERCEL_*` hosting config; `deploy.yml` has zero `vercel` references.
- `ci.yml` line 154 guard (`! grep -niE 'vercel' .github/workflows/deploy.yml`) is **active and passing**. It is not a no-op; removing it would drop a real invariant. **Do not remove it.** Docs referencing Vercel are historical (`docs/archive/*`, `docs/qa-closure/*`, `docs/RELAY_RELEASE_READINESS.md` §5/§9.3).
- **Safe removal = owner action only:** GitHub → Settings → Applications → Vercel → Remove/Suspend (or unblock the account), then confirm the two `Vercel – …` contexts disappear. If `main` branch protection ever lists them as required, remove them there too. No workflow-file change is needed or safe.

## 7. Scheduler / worker endpoints

All cron routes use `requireCronSecret` (`src/lib/supabase/service.ts`): exact `Authorization: Bearer $CRON_SECRET`; if `CRON_SECRET` is unset the route returns **500** (fail closed), otherwise a missing/wrong header returns **401**. No rep session is used.

| Route | Methods | Auth | Repo timer unit |
|---|---|---|---|
| `/api/cron/operational-scheduler` | GET, POST | Bearer `CRON_SECRET` | **none found** |
| `/api/cron/job-discovery` | GET | Bearer `CRON_SECRET` | `job-discovery.timer` (15 min) |
| `/api/cron/job-inventory` | GET | Bearer `CRON_SECRET` | `job-inventory.timer` (15 min) |
| `/api/cron/job-verification` | GET | Bearer `CRON_SECRET` | `job-verification.timer` (10 min) |
| `/api/cron/job-preparation` | GET | Bearer `CRON_SECRET` | `job-preparation.timer` (20 min) |
| `/api/cron/job-notifications` | GET | Bearer `CRON_SECRET` | `job-notifications.timer` (daily 09:00) |
| `/api/cron/job-retention` | GET | Bearer `CRON_SECRET` | none found |
| `/api/cron/archive-stale-leads` | GET | Bearer `CRON_SECRET` | none found |

`deploy/install-job-discovery.sh` installs only the five `job-*` units (discovery, inventory, verification, preparation, notifications). **The global `operational-scheduler` and `job-retention`/`archive-stale-leads` have no repo-managed timer**; their production schedule is external and **BLOCKED/unverified** from here. `deploy/activate.sh` runs the installer only when passwordless sudo is available (otherwise it prints a warning and continues).

## 8. Blockers

1. **Production pending-migration set unknown (owner-gated).** If `0044/0079/0080` are pending, the deploy aborts at the migration step. Mitigation in §3.1.
2. **Production ledger / DB access absent** (`RELAY_DDL_DATABASE_URL` not in `.env.local`; no SSH key). Cannot verify production schema state.
3. **Backup/PITR unverified.** No scheduled backup; restore harness not run.
4. **Vercel GitHub App blocked** — external; leaves PR #101 `UNSTABLE`. Not a merge blocker (main unprotected).
5. **Scheduler coverage gap** — `operational-scheduler`, `job-retention`, `archive-stale-leads` have no in-repo timer.
6. **Release manifest stale/absent** — `release-manifest.json` is not on disk; regenerate with `pnpm qa:release && pnpm qa:manifest` before dispatch (do not hand-edit).

## 9. Exact owner actions (in order)

1. **Clear Vercel** (optional but recommended): GitHub → Settings → Applications → Vercel → Remove/Suspend, or unblock the account. Confirm the two `Vercel – …` contexts vanish.
2. **Confirm repo secrets:** `VPS_SSH_KEY`, `VPS_HOST`, `RELAY_DDL_DATABASE_URL` (owner Aiven DSN). Confirm `CRON_SECRET` in the VPS `.env.production`.
3. **Read the production pending set** (read-only, no writes):
   `node scripts/apply-migrations.mjs` with `SERVICE_DATABASE_URL=<prod app DSN>` (or a staging clone). Record the pending list.
4. **If `0044/0079/0080` are pending**, set `RELAY_SKIP_MIGRATIONS=0044,0079,0080` in `/home/deploy/apps/relay/.env.production` (or pass it through the dispatch). Do not set `RELAY_SKIP_MIGRATIONS=1`.
5. **Confirm CA:** VPS uses `DATABASE_SSL_CA` (or `aiven-ca.pem` exists at `/home/deploy/apps/relay/aiven-ca.pem`).
6. **Merge PR #101** into `main` (MERGEABLE; `UNSTABLE` does not block). Confirm `release-gate` green on `main`.
7. **Pre-deploy backup:** take an Aiven snapshot / confirm PITR window; optionally run `supabase/aiven/backup-restore-test.sh` on a disposable DB.
8. **Regenerate release artifacts:** `pnpm qa:release && pnpm qa:manifest`; confirm `release-manifest.json` `gitSha` == the merged commit and `migrationVersion` == `20261213000000`.
9. **Deploy:** Actions → "Deploy Relay" → Run workflow, `confirm_production_release = I APPROVE`, `release_sha` = merged `main` tip (blank = dispatch ref HEAD).
10. **Verify:** `/api/version.sha` == deployed commit; `/api/deploy-status` = `{"state":"live",…}`; `/login` 200; `/api/cron/*` timers still firing (`journalctl -u job-*.service`).
11. **Rollback (if needed):** dispatch "Deploy Relay" with `release_sha` = `80e874a044aa7d5b94e01dc1bb1ca8e7c120e7c0` (current production) and `I APPROVE`; for data, restore the Aiven snapshot.

## 10. Deployment checklist

- [ ] Vercel GitHub App removed/unblocked (optional; clears `UNSTABLE`)
- [ ] `VPS_SSH_KEY`, `VPS_HOST`, `RELAY_DDL_DATABASE_URL` secrets confirmed
- [ ] Production pending-migration set read and recorded
- [ ] `RELAY_SKIP_MIGRATIONS=0044,0079,0080` set if those seeds are pending
- [ ] `DATABASE_SSL_CA` / `aiven-ca.pem` confirmed on VPS
- [ ] PR #101 merged to `main`; `release-gate` green
- [ ] Aiven snapshot / PITR window confirmed
- [ ] `pnpm qa:release && pnpm qa:manifest` regenerated; `gitSha` matches
- [ ] Dispatch with `I APPROVE` and correct `release_sha`
- [ ] `/api/version.sha` == deployed commit; `/api/deploy-status` = `live`; `/login` 200
- [ ] Job timers verified in `systemctl list-timers`; `operational-scheduler` schedule confirmed

## Appendix — evidence commands

```bash
git remote get-url origin            # token extracted into GH_TOKEN, never printed
gh pr view 101 --json mergeable,mergeStateStatus,headRefOid,baseRefOid,statusCheckRollup
gh pr checks 101
curl -sS https://relay.bpulse.dev/api/version
curl -sS https://relay.bpulse.dev/api/deploy-status
DATABASE_SSL=false SERVICE_DATABASE_URL="postgres://mac@localhost:5433/relay_local_mac" \
  node scripts/apply-migrations.mjs   # read-only pending check
psql -U mac -p 5433 -d relay_local_mac -Atc \
  "select count(*) from supabase_migrations.schema_migrations"   # 230
```

**Not done (by design):** no SSH, no production DB connection, no merge, no push, no deploy, no production writes, no backup run.

---

## V12.1 addendum (2026-12-09)

The branch advanced after the recon above. V12.1 adds the communication-intelligence work (relationship
modes, objective-scoped evidence, factual-integrity gate, specificity gate, held-out benchmark,
composer preparation surface, Upwork reply scope fix). Production truth is unchanged: `/api/version`
still reports `80e874a0` (V7.2) and `/api/deploy-status` is `idle`.

- **Release SHA (V12.1):** see `git rev-parse HEAD` on `feat/relay-v103-release-stabilization` at dispatch time.
- **New verification:** tsc clean · eslint 0 errors · build green · 7077 passed / 0 failed / 48 skipped.
- **Held-out evidence:** `docs/RELAY_V12.1_HELDOUT.md` + `docs/RELAY_V12.1_BENCHMARK_*.json`.
- **Migrations:** V12.1 adds **no** migrations (PR #101 already added none; the 17 pending local
  migrations are unchanged). The `RELAY_SKIP_MIGRATIONS=0044,0079,0080` mitigation still applies.
- **Owner actions:** unchanged from §9; merge the branch, confirm the deploy secrets, read the production
  pending set, snapshot, regenerate the release manifest, dispatch with `I APPROVE`, verify `/api/version.sha`.

---

## V12.2 addendum (2026-12-09)

Read-only closure pass on the three long-pending demo seeds. No merge, push, deploy, SSH, or production
write. Application source, workflows, and deploy scripts untouched.

### V12.2.1 Per-migration verdicts

| File | Verdict | One-line reason |
|---|---|---|
| `0044_seed_revenue_identities.sql` | **SKIP** (hand-run only after correction) | Writes platform-managed `auth.users`; `reps.auth_user_id` FK now targets `neon_auth."user"`, not `auth.users`. |
| `0079_seed_client_contracts.sql` | **SKIP** (safe; conditional apply) | No hard dependency; succeeds only if `client_contracts.profile_id` is already nullable (V10.1 applied) and an org exists. |
| `0080_seed_portfolio_projects.sql` | **DO NOT APPLY blindly** | `portfolio_projects.profile_id` is `NOT NULL`; hard dependency on `0044` + `0078`. |

### V12.2.2 Evidence

**0044 — skip.**
- Inserts into `auth.users` / `auth.identities` (`0044_seed_revenue_identities.sql:3-33`). The repo itself
  documents that raw-SQL `auth.users` rows "break GoTrue sign-in on the hosted platform"
  (`supabase/migrations/0003_reseed_cleanup.sql:2-6`).
- `reps.auth_user_id` was repointed to `neon_auth."user"(id)` by
  `supabase/migrations/20261119150000_fix_reps_auth_fk.sql:4-6`. `0044:35-39` still sets it to
  `auth.users.id`, so unless those ids also exist in `neon_auth."user"`, the FK fails and the whole file
  rolls back. **Production `neon_auth."user"` contents: BLOCKED.**
- Hard dependencies: `identity_assignments.rep_id` is `NOT NULL` (`0081_revenue_identity_os.sql:98`) and
  `0044:61,66,80-81` resolve Aneeb/Hassan by name; a missing rep yields NULL → failure.
- `extensions.crypt` / `extensions.gen_salt` (`0044:4`) require pgcrypto in the `extensions` schema. Local
  scratch has it (`pg_extension` namespace `extensions`); **Aiven schema: BLOCKED**.
- Idempotency: users/identities/reps/profiles are guarded; `activity_log` (`0044:84-90`) is not, but the
  file is one transaction, so a failed run rolls back completely.

**0079 — skip.**
- 32 inserts into `client_contracts`; every `profile_id` is `(select p.id from profiles p where p.id =
  '60000000-…-10..14')` (`0079:1-143`).
- `organization_id` is `NOT NULL` + FK (`0081:48`) and comes from `(select o.id from organizations o limit
  1)`; zero orgs → failure (unlikely in production).
- `profile_id` was `NOT NULL` in `0081:49` and was relaxed by
  `supabase/migrations/20261212000000_v101_commercial_outcomes.sql:29`. If production has applied V10.1,
  NULL-profile rows insert (junk demo data); if not, `not-null` violation. No dependency on 0044/0078.

**0080 — do not apply blindly.**
- 29 inserts into `portfolio_projects` (`0080:1-139`); `profile_id` is `NOT NULL` + FK (`0081:76`) and no
  later migration relaxes it.
- Profiles `…-10..13` are created only by `0044:41-50`; `…-14` only by `0078_create_hassan_upwork.sql:3`
  (requires a `Hassan` rep). If 0044 is skipped or fails, 0080 fails `not-null constraint violated`.
  **Production profile existence: BLOCKED.**

### V12.2.3 Runner behavior — correction to §3.1

§3.1 says the runner applies "every pending numbered file in one transaction." That is **wrong**.
`scripts/apply-migrations.mjs` wraps **each file** in its own `begin`/`commit` with its ledger insert
(`apply-migrations.mjs:249-257`); a failure rolls back that file, increments `failed`, and the loop
**continues** to the next file (`:260-263`), exiting non-zero at the end (`:271`). Consequences: a failing
`0044` does not stop `0079`/`0080` from being attempted, and earlier successful additive migrations stay
applied. `deploy/activate.sh:84` still runs `node scripts/apply-migrations.mjs || fail "migration step
failed"`, so any failure aborts the deploy before the app switch. The skip list is honored in both the
read-only (`:118-121`) and DDL (`:237-243`) branches. `docs/RELAY_MIGRATION_RUNBOOK.md:18-19` already states
the per-file behavior correctly; no runbook edit was needed.

### V12.2.4 Release / PR state

- **PR #101:** `OPEN`, `mergeable: MERGEABLE`, `mergeStateStatus: UNSTABLE`, `reviewDecision: ""`.
- **Head SHA:** `668bb8f1916f73fdef013d15d18bc05c993dd502` (short `668bb8f1`), branch
  `feat/relay-v103-release-stabilization`; base `main` = `754785b67612296a1bb26434576659783ada8379`.
- **CI:** 4 green — `lint-typecheck-build`, `test`, `rls-adversarial`, `release-gate` (run `48328571330`).
  Two `Vercel – …` status contexts `FAILURE` (blocked external account; not a merge blocker).
- **31 files changed, 0 under `supabase/migrations`** — V12.2 adds no migrations.

### V12.2.5 Production truth (live, read-only)

`GET /api/version`:
```json
{"sha":"80e874a044aa7d5b94e01dc1bb1ca8e7c120e7c0","shortSha":"80e874a","ref":null,"deploymentId":null,"env":"production","buildTime":"2026-12-07T02:15:07.775Z","appVersion":"0.8.0","scoringVersion":"relay_decision_v3.3.0","buyerIntentVersion":"buyer_intent_v5","databaseProvider":"postgres","authProvider":"aiven"}
```
`GET /api/deploy-status`:
```json
{"state":"idle","sha":null,"startedAt":null,"finishedAt":null,"error":null}
```
Production is still **V7.2** (`80e874a0`), not the candidate; deploy idle.

### V12.2.6 Local scratch pending check (read-only, nothing applied)

`relay_local_mac` reachable: 205 public tables, ledger 230 rows (`version, name, applied_at`).
`DATABASE_SSL=false SERVICE_DATABASE_URL=postgresql://mac@127.0.0.1:5433/relay_local_mac node
scripts/apply-migrations.mjs` → exit 1, **17 pending**:
`0044_seed_revenue_identities.sql`, `0079_seed_client_contracts.sql`, `0080_seed_portfolio_projects.sql`,
`20261208130000_per_channel_responsibility.sql`, `20261208140000_provenance_repair_backup.sql`,
`20261209120000_bd_training_program.sql`, `20261210000000_v9_company_knowledge.sql`,
`20261210010000_v9_opportunity_dossiers.sql`, `20261210020000_v9_relay_brain.sql`,
`20261211000000_v10_training_curriculum.sql`,
`20261211010000_v10_upwork_application_unique.sql`, `20261211030000_v10f_dossier_research.sql`,
`20261211040000_v10_discovery_sources.sql`, `20261212000000_v101_commercial_outcomes.sql`,
`20261212010000_v101_discovery_quality.sql`, `20261212030000_v101_outcomes_stage_taxonomy.sql`,
`20261212040000_v101_revision_org_created_idx.sql`. Matches `tests/qa-relay-release-readiness.test.ts`
`LOCAL_PENDING` exactly (248 numbered − 230 recorded − 1 policy skip = 17).

### V12.2.7 Owner actions (updated)

1. **Read the production pending set** read-only (`node scripts/apply-migrations.mjs` with the app DSN, or a
   staging clone). **BLOCKED here** — `RELAY_DDL_DATABASE_URL`, `VPS_SSH_KEY`, `VPS_HOST` are absent from
   `.env.local` (presence-only); `CRON_SECRET`, `SERVICE_DATABASE_URL`, `DATABASE_URL` present.
2. **Skip the seeds by default:** if `0044/0079/0080` are pending, set
   `RELAY_SKIP_MIGRATIONS=0044,0079,0080` in `/home/deploy/apps/relay/.env.production` (activate.sh sources
   it with `set -a`, `:53-55`). Do **not** set `RELAY_SKIP_MIGRATIONS=1`.
3. **If the owner wants `0080`**, first confirm profiles `60000000-…-10..14` exist and `0078` is recorded;
   otherwise it will fail. **Do not hand-run `0044` as-is** — fix the `reps.auth_user_id` linkage to
   `neon_auth."user"` and confirm pgcrypto schema first.
4. Merge PR #101 (`668bb8f1`) after confirming `VPS_SSH_KEY`/`VPS_HOST`/`RELAY_DDL_DATABASE_URL`.
5. Snapshot / confirm PITR; `pnpm qa:release && pnpm qa:manifest`; dispatch with `I APPROVE`; verify
   `/api/version.sha` and `/api/deploy-status`.

**Still BLOCKED:** production ledger/pending set; `neon_auth."user"` contents; production profile
`60000000-…` existence; Aiven pgcrypto schema; Aiven PITR window.

---

## V12.3 addendum (2026-12-09)

Read-only closure pass on the three long-pending demo seeds plus the new V12.2 migration. No merge,
push, deploy, SSH, or production write. Only `docs/RELAY_V12_RELEASE_CLOSURE.md` changed.

### V12.3.1 Release / PR state

- **PR #101:** `OPEN`, `mergeable: MERGEABLE`, `mergeStateStatus: UNSTABLE`, `reviewDecision: ""`.
- **Head SHA:** `f230772a089d7a35f2072ee38ca89559394d43b4` (short `f230772a`) — equals this worktree
  HEAD and `origin/feat/relay-v103-release-stabilization`. Base `main` = `754785b67612296a1bb26434576659783ada8379`.
- **CI:** 4 green (run `48349262498`) — `lint-typecheck-build`, `test`, `rls-adversarial`, `release-gate`.
  Two `Vercel – …` status contexts `FAILURE` (blocked external account; not a merge blocker).
- **61 files changed.** V12.2.4's "0 migrations" is **superseded**: the branch now carries
  `supabase/migrations/20261214000000_v122_company_products.sql`. **Migration delta = 1.**

### V12.3.2 New migration — `20261214000000_v122_company_products.sql`

**Verdict: SAFE TO APPLY.** Additive only: `add column if not exists product jsonb` on
`company_knowledge_entries` and `company_knowledge_revisions`, plus two `comment on column` statements.
No new table, no policy change, no seed, no data write. If the column already exists it is a no-op.

Owner evidence (read-only):

```sql
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema='public'
  and table_name in ('company_knowledge_entries','company_knowledge_revisions')
  and column_name='product';
select version from supabase_migrations.schema_migrations where version like '20261210%' order by version;
```

- Column present → no-op. Column absent + both tables present → safe to apply.
- Tables absent → the runner applies the earlier v9 migrations first (sorted order), so still safe;
  confirm the v9 versions are recorded (or pending) rather than missing.
- **Do not add this version to `RELAY_SKIP_MIGRATIONS`.**

### V12.3.3 Per-migration evidence checklist (0044 / 0079 / 0080)

Run the ledger check first (read-only, owner DSN). The runner keys on the numeric prefix.

```sql
select version, name, applied_at
from supabase_migrations.schema_migrations
where version in ('0044','0078','0079','0080','0081','20261119150000','20261212000000','20261214000000')
order by version;
```

Recorded → the runner skips it; no action. Absent → pending; the runner will attempt it and a failure
aborts the deploy at `activate.sh:84`.

#### `0044_seed_revenue_identities.sql` — MUST HAND-RUN (skip as-is)

Evidence needed (all read-only):

```sql
-- (a) auth users the seed would create
select email, id from auth.users
where email in ('fizza@scout.dev','zaira@scout.dev','mehak@scout.dev','aneeb@scout.dev') order by email;
-- (b) neon_auth rows — the actual FK target since 20261119150000
select id, email from neon_auth."user"
where email in ('fizza@scout.dev','zaira@scout.dev','mehak@scout.dev','aneeb@scout.dev') order by email;
-- (c) reps.auth_user_id FK target
select conname, pg_get_constraintdef(oid) from pg_constraint
where conrelid='reps'::regclass and contype='f' and pg_get_constraintdef(oid) like '%auth_user_id%';
-- (d) pgcrypto in the extensions schema (0044:4)
select n.nspname as schema, e.extname from pg_extension e
join pg_namespace n on n.oid=e.extnamespace where e.extname='pgcrypto';
-- (e) Aneeb/Hassan reps + identity_assignments.rep_id nullability
select id, name from reps where name in ('Aneeb','Hassan');
select column_name, is_nullable from information_schema.columns
where table_schema='public' and table_name='identity_assignments' and column_name='rep_id';
```

Decision:
- Recorded → skip (already applied).
- Absent and **any** of: (b) missing an id, (c) FK still targets `auth.users`, (d) pgcrypto not in
  `extensions`, (e) Aneeb/Hassan rep missing or `rep_id` NOT NULL → **SKIP**. `0044:35-39` still sets
  `reps.auth_user_id` from `auth.users.id`, which no longer satisfies the `neon_auth."user"` FK.
- Absent and all satisfied → still **hand-run only** (writes platform-managed `auth.users`); correct
  `0044:35-39` to reference `neon_auth."user"(id)` first. Never apply as-is via the release runner.

#### `0079_seed_client_contracts.sql` — SAFE TO SKIP (conditional apply)

```sql
select column_name, is_nullable from information_schema.columns
where table_schema='public' and table_name='client_contracts'
  and column_name in ('profile_id','organization_id');
select count(*) as orgs from organizations;
select id from profiles where id in (
  '60000000-0000-0000-0000-000000000010','60000000-0000-0000-0000-000000000011',
  '60000000-0000-0000-0000-000000000012','60000000-0000-0000-0000-000000000013',
  '60000000-0000-0000-0000-000000000014');
```

Decision:
- Recorded → skip.
- Absent + `profile_id` nullable (V10.1 `20261212000000` applied) → **safe to skip**; applying only
  inserts junk demo rows with NULL profile. Also safe to apply.
- Absent + `profile_id` NOT NULL + any profile missing → **must skip** (not-null violation).
- No dependency on 0044/0078; `organization_id` needs ≥1 org.

#### `0080_seed_portfolio_projects.sql` — MUST HAND-RUN (hard dependency)

```sql
select column_name, is_nullable from information_schema.columns
where table_schema='public' and table_name='portfolio_projects'
  and column_name in ('profile_id','organization_id');
select id from profiles where id in (
  '60000000-0000-0000-0000-000000000010','60000000-0000-0000-0000-000000000011',
  '60000000-0000-0000-0000-000000000012','60000000-0000-0000-0000-000000000013',
  '60000000-0000-0000-0000-000000000014');
select version from supabase_migrations.schema_migrations where version='0078';
select id from reps where name='Hassan';
```

Decision:
- Recorded → skip.
- Absent + all five profiles exist → **safe to apply** (29 rows).
- Absent + any profile missing → **must skip** (`portfolio_projects.profile_id` is NOT NULL + FK and no
  later migration relaxes it). Profiles `…-10..13` come only from `0044:41-50`; `…-14` only from
  `0078` (needs a `Hassan` rep). Hand-run only after 0044 is corrected and applied.
- Never apply blindly.

**Default until the owner runs the checks:** `RELAY_SKIP_MIGRATIONS=0044,0079,0080`. This is not a
blanket skip — 0079 is safe to skip in every case, 0044/0080 are skip-by-default and hand-run only
after their checks pass, and `20261214000000` must never be skipped. Do not set
`RELAY_SKIP_MIGRATIONS=1`.

### V12.3.4 Production truth (live, read-only)

`GET /api/version`:
```json
{"sha":"80e874a044aa7d5b94e01dc1bb1ca8e7c120e7c0","shortSha":"80e874a","ref":null,"deploymentId":null,"env":"production","buildTime":"2026-12-07T02:15:07.775Z","appVersion":"0.8.0","scoringVersion":"relay_decision_v3.3.0","buyerIntentVersion":"buyer_intent_v5","databaseProvider":"postgres","authProvider":"aiven"}
```
`GET /api/deploy-status`:
```json
{"state":"idle","sha":null,"startedAt":null,"finishedAt":null,"error":null}
```
`/` = 200. Production is still **V7.2** (`80e874a0`), not the candidate; deploy idle.

### V12.3.5 Access blocker (stated once)

`VPS_SSH_KEY`, `VPS_HOST`, `RELAY_DDL_DATABASE_URL` are **absent** from `.env.local` (presence-only
check). `CRON_SECRET`, `SERVICE_DATABASE_URL`, `DATABASE_URL` are present. Production ledger/pending
set, `neon_auth."user"` contents, profile `60000000-…` existence, Aiven pgcrypto schema, and the Aiven
PITR window are therefore **BLOCKED** from this session.

### V12.3.6 Exact authorized release steps

1. Confirm repo secrets `VPS_SSH_KEY`, `VPS_HOST`, `RELAY_DDL_DATABASE_URL` (owner-gated).
2. Run the V12.3.3 read-only ledger + schema checks against production (or a staging clone) with the
   owner DSN; record the results.
3. Set `RELAY_SKIP_MIGRATIONS=0044,0079,0080` in `/home/deploy/apps/relay/.env.production` (activate.sh
   sources it with `set -a`, `:53-55`). Omit 0079/0080 only if their checks pass and demo rows are wanted.
   Never skip `20261214000000`; never set `=1`.
4. Confirm `DATABASE_SSL_CA` (or `/home/deploy/apps/relay/aiven-ca.pem`).
5. Merge PR #101 (`f230772a`) into `main`; confirm `release-gate` green on `main`.
6. Snapshot / confirm the Aiven PITR window.
7. `pnpm qa:release && pnpm qa:manifest`; confirm `gitSha` == merged `main` tip and
   `migrationVersion` == `20261214000000`.
8. Dispatch "Deploy Relay" with `confirm_production_release = I APPROVE`, `release_sha` = merged `main` tip.
9. Verify `/api/version.sha` == deployed commit; `/api/deploy-status` = `live`; `/login` 200; job timers.
10. Rollback (if needed): dispatch with `release_sha` = `80e874a044aa7d5b94e01dc1bb1ca8e7c120e7c0`;
    for data, restore the Aiven snapshot.

**BLOCKED here:** production ledger/pending set; `neon_auth."user"` contents; profile `60000000-…`
existence; Aiven pgcrypto schema; Aiven PITR window; VPS/DB access.

