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
