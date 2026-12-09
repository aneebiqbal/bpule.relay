# Relay migration ledger runbook

Audience: the owner/operator running a Relay release. Scope: the numbered SQL
migrations in `supabase/migrations/` and the `supabase_migrations.schema_migrations`
ledger. This is the authoritative procedure; `deploy/activate.sh` calls the same
runner.

## Invariants

- Migrations are **additive and idempotent where possible**. Never edit a file that
  is already recorded in the ledger; add a new compensating file instead.
- The ledger key is the **numeric filename prefix**, not the full filename. Two
  files may not share a prefix: the runner keys `insert ... values ($1)` on the
  prefix, so the second file is silently skipped. `scripts/apply-migrations.mjs`
  now fails closed on any duplicate prefix among non-policy-skipped files.
- Files sort **lexicographically** by prefix, then apply in that order. Use a
  prefix strictly greater than the current HEAD prefix for any new migration.
- Each file runs in **one transaction** together with its ledger insert. A failed
  file is left unrecorded and the runner exits non-zero.
- Policy skips: `20261110080000_responsibility_reconciliation_v49.sql` is skipped
  unless `RELAY_INCLUDE_V49=1`. `RELAY_SKIP_MIGRATIONS` takes a comma-separated
  list of prefixes. Skipped files are exempt from the duplicate-prefix guard.

## Inspect

```bash
# Ledger state (read-only; any role)
psql "$DATABASE_URL" -Atc "select version, installed_at from supabase_migrations.schema_migrations order by version"

# Pending files vs ledger, without DDL credentials
node scripts/apply-migrations.mjs   # no RELAY_DDL_DATABASE_URL -> read-only pending check
```

A non-empty pending list without an owner DDL URL fails closed and prints the
exact credential request. A populated `public` schema with an **empty** ledger
also fails closed (wrong database).

## Apply

```bash
# Owner-level DDL connection only. Never SERVICE_DATABASE_URL / DATABASE_URL.
RELAY_DDL_DATABASE_URL=postgres://avnadmin:...@relay-prod-final.../defaultdb \
  node scripts/apply-migrations.mjs
```

The runner refuses a DDL URL that equals `SERVICE_DATABASE_URL`/`DATABASE_URL` or
targets a different host/database than the app. Production is Aiven Postgres
`relay_prod_final`; the VPS trust store is `aiven-ca.pem` (`DATABASE_SSL_CA`).

Re-running is safe: recorded prefixes are skipped, so a partial run resumes.

### Demo-seed abort risk (V12)

`0044_seed_revenue_identities.sql`, `0079_seed_client_contracts.sql` and
`0080_seed_portfolio_projects.sql` are fixture seeds bound to production-era
profiles (`60000000-…`) and `auth.users` rows. They are pending in a clean
ledger and can fail on Aiven/Postgres 18; a failure makes the runner exit
non-zero, which makes `deploy/activate.sh` abort **before** the app switch.
If they are pending in production, set `RELAY_SKIP_MIGRATIONS=0044,0079,0080`
in `/home/deploy/apps/relay/.env.production` (activate.sh sources it with
`set -a`); `deploy.yml` does not set this variable. Do not use
`RELAY_SKIP_MIGRATIONS=1` for a release that still needs additive migrations.
Local scratch `relay_local_mac`: 230 recorded, 17 pending (the three seeds are
always in that pending set).

## Rollback

There is no automatic down-migration. To roll back:

1. Restore the database from the pre-deploy snapshot (Aiven point-in-time
   recovery), **or**
2. Add a new additive migration that reverses the change (preferred for anything
   that already wrote data), then deploy normally.
3. Roll the application back with `deploy/activate.sh` to the previous
   `relay-current` release; the last two releases are retained.

Never delete a ledger row to "re-run" a migration — the schema and the ledger
would disagree.

## Pinned-SHA / production deploy

1. `pnpm qa:release` then `pnpm qa:manifest`; confirm `release-manifest.json`
   `gitSha` matches the commit under test and `migrationVersion` is the HEAD
   migration prefix.
2. Dispatch `.github/workflows/deploy.yml` with `confirm_production_release =
   "I APPROVE"` and optionally `release_sha`.
3. `deploy/activate.sh <sha>` applies migrations first, then atomically switches
   `relay-current` and restarts pm2, then health-checks `/login`. It rolls back
   on failure.

Owner-gated: production DDL URL, VPS `aiven-ca.pem`, and the approve dispatch.

---

## V10.1 audit additions (2026-12-08)

- **Executable ledger audit:** `npx vitest run tests/qa-relay-release-readiness.test.ts --silent`.
  It fails on any duplicate numeric prefix among non-policy-skipped files, a
  `release-manifest.json` `migrationVersion` that is not on disk, a V10/V10.1
  table without RLS or an org-scoped select policy, a canonical write policy
  without an admin predicate, an ungated new write route, or a non-atomic
  AI-budget reservation. The policy-skip exemption mirrors
  `POLICY_SKIP_FILES` in the runner (which ships standalone and cannot import it).
- **Prefix discipline:** new migrations keep a 14-digit timestamp prefix, so the
  lexicographic apply order is chronological. Legacy 4–5-digit files sort
  non-numerically (`00905_…` before `0091_…`); they are all recorded already, so
  there is no live effect — do not copy that style for new work.
- **New index:** `20261212040000_v101_revision_org_created_idx.sql`,
  `company_knowledge_revisions (organization_id, created_at desc)`, idempotent.
  Needed by `listRevisions()` and the RLS select policy; measured locally at
  22,814 rows: seq scan + top-N sort 2.488 ms → index scan 0.324 ms.
- **Env contract:** validate before a rehearsal or deploy with
  `node scripts/qa/env-validation.mjs --mode=local|staging|production`
  (`--env-file=` optional). Keys and modes: `docs/RELAY_RELEASE_READINESS.md` §4.
  The script prints presence booleans only — never values — and exits non-zero on
  a missing required key. `RELAY_DDL_DATABASE_URL` is production-only.

---

## V10.2 release-truth additions (2026-12-08)

- **Deployed vs candidate.** Production runs `80e874a0` (main, V7.2). The
  release candidate is PR #98 at `6d3d5cf9`, 37 commits ahead, with 18 new
  migrations. Production's ledger/pending set is owner-gated; read it with
  `node scripts/apply-migrations.mjs` (read-only, no DDL URL). Do not rehearse
  on `relay_local_mac`: V10.1 objects were applied there out-of-band, so its
  17-file pending list is not a production preview.
- **Pending-set pin.** `tests/qa-relay-release-readiness.test.ts` pins the local
  ledger's 17-file pending set and skips when no database URL is configured or
  the database is unreachable. It is a snapshot: applying a pending file
  locally shrinks the set and the test asks for the list to be re-confirmed.
  Production's pending set must be confirmed on a staging clone before deploy.
- **Local ledger schema.** `relay_local_mac` records `version, name,
  applied_at`; the runner's bootstrap creates `version, installed_at`. The
  runner only reads `version`, so both work — do not assume `installed_at`
  exists in an older ledger.
- **Provenance repair.** `20261208140000_provenance_repair_backup.sql` is DDL
  only (snapshot table + indexes). The data repair is owner-run:
  `npm run repair:provenance -- --dry-run`, then `--apply`; `--rollback <runId>`
  restores a run. Never apply the data repair from the migration runner.
- **CA variable.** The runtime reads `DATABASE_SSL_CA` (inline PEM or a path).
  `AIVEN_CA_CERT_PATH` is read nowhere; `deploy/activate.sh` exports
  `DATABASE_SSL_CA` from `/home/deploy/apps/relay/aiven-ca.pem` at deploy time.
- **Env validation.** `--mode=production` requires `RELAY_DDL_DATABASE_URL` and
  the four `RELAY_AI_*` cap keys. The in-repo `.env.production.backup` is
  redacted/stale and fails it; the real production env is on the VPS.
