# Studio V3 — Deployment Checklist

**Branch:** `release/studio-v3` · **Pipeline:** `.github/workflows/deploy.yml`
(manual `workflow_dispatch` only; CI runs on push/PR) · **Migration set:** 7
files, see [`STUDIO_V3_MIGRATION_RUNBOOK.md`](./STUDIO_V3_MIGRATION_RUNBOOK.md).

This is the run-for-the-record checklist. Nothing here is executed by the agent:
merge, deploy and the production migration stay owner-authorised.

---

## 0. Authority gate

- [ ] Owner has authorised the merge of `release/studio-v3` to `main`.
- [ ] Owner has authorised the production migration **before** the deploy run.
- [ ] `OPENAI_API_KEY` on the VPS is funded (the chat key, not only the image key).
      An unfunded key makes every AI-dependent smoke test fail with HTTP 429 —
      a billing precondition, not a code defect.
- [ ] `OPENAI_IMAGE_MODEL=gpt-image-2.6-flare` is set (the code default matches,
      but the env var must be explicit because `gpt-image-1.5` retires
      2026-12-01).

---

## 1. GitHub Actions secrets and variables

`deploy.yml` reads these repository secrets. Confirm each is present and scoped
to this environment (Settings → Secrets and variables → Actions).

| Secret | Used by | Check |
|--------|---------|-------|
| `VPS_SSH_KEY` | Configure SSH | present, `deploy@$VPS_HOST` can SSH |
| `VPS_HOST` | Configure SSH / upload / activate | resolves, `ssh-keyscan` succeeds |
| `RELAY_DDL_DATABASE_URL` | Activate release (schema) | owner-level; **not** equal to `DATABASE_URL` / `SERVICE_DATABASE_URL` |

- [ ] All three secrets present.
- [ ] The `Production` environment exists and has the required reviewers the
      owner wants; the deploy job targets it (`environment: Production`), so
      the dispatch cannot bypass that review.
- [ ] `RELAY_DDL_DATABASE_URL` is an owner role with `CREATE` on `public`
      (the runner prints `migration role: … (schema public CREATE=true)`).
- [ ] `deploy.yml` concurrency group `relay-production` with
      `cancel-in-progress: false` is unchanged (no two deploys at once).
- [ ] No `.env.production` is committed: `.gitignore` line 43 covers it, and
      `deploy.yml` copies it from the VPS and deletes it from the build
      (`find .next/standalone -name '.env*' -type f -delete`).

### VPS environment (`/home/deploy/apps/relay/.env.production`)

Set these on the VPS, never in the repo. The deploy sources this file before
running migrations and does not ship it.

```bash
# OpenAI — funded keys. Keep them out of logs and out of the repo.
OPENAI_API_KEY=<funded chat key>
OPENAI_API_KEY_IMAGE=<funded image key>      # optional but recommended
OPENAI_IMAGE_MODEL=gpt-image-2.6-flare

# Single-core VPS concurrency ceilings (defaults shown; override only with cause)
STUDIO_RESEARCH_MAX_GLOBAL=2
STUDIO_BRIEF_MAX_PER_PERSONA=2
STUDIO_BRIEF_MAX_PER_ORG=3
STUDIO_IMAGE_MAX_CONCURRENT=2
STUDIO_IMAGE_DAILY_LIMIT=20
```

- [ ] `OPENAI_API_KEY` set to the **funded** key (verify with a balance/quota
      call, not by triggering a paid generation).
- [ ] `OPENAI_IMAGE_MODEL` set and equal to the model the account can use.
- [ ] File mode `600`, owned by `deploy`.

---

## 2. Pre-migration backup verification

Run **before** the first DDL statement, from a host that can reach the database.
Use the **owner-level** `RELAY_DDL_DATABASE_URL` (the app roles cannot lock the
`auth` schema) and a **PostgreSQL 18+ client** — production is PG 18.7 and a
17.x `pg_dump` aborts with a server-version mismatch (verified 2026-11-29:
`pg_dump-18 --schema-only` succeeds; `pg_dump` 17.9 fails).

```bash
pg_dump-18 "$RELAY_DDL_DATABASE_URL" \
  --format=custom --compress=6 \
  --file="relay-pre-studio-v3-$(date +%Y%m%dT%H%M%S).dump"
pg_restore --list "relay-pre-studio-v3-"*.dump | head     # must open
psql "$RELAY_DDL_DATABASE_URL" -Atc \
  "select count(*) from supabase_migrations.schema_migrations"
```

- [ ] Dump file exists, non-empty, and `pg_restore --list` opens it.
- [ ] Record the dump name, size, and the pre-apply `schema_migrations` count.
- [ ] Restore-test into a throwaway database and confirm the pre-apply count.
- [ ] Confirm the provider PITR window covers the apply (Aiven automatic
      backups / Neon branch protect). The dump is the safety net.
- [ ] Confirm the release versions are **absent** from the ledger and count
      the pending versions: measured 2026-11-29 on production Aiven =
      **9** (`20261128060000`, `20261129000000`, + 7 release files); the Neon
      mirror shows 29 (runbook §1.2). Run this against `RELAY_DDL_DATABASE_URL`,
      which must be the Aiven owner DSN.

---

## 3. Deploy (schema first, then activation)

`deploy.yml` is **manual-only**: there is no `on: push` trigger, so merging to
`main` runs CI but never deploys. Deployment requires a `workflow_dispatch`
with the explicit `I APPROVE` input and passes the protected `Production`
environment review. `tests/release-approval-gate.test.ts` pins this gate.

Within the workflow, `node scripts/apply-migrations.mjs` runs **before** the
`relay-current` symlink flip and before `pm2 start`.

- [ ] Merge to `main` only after the owner authorises the merge; CI must be
      green on the merge commit.
- [ ] In GitHub Actions, run **Deploy Relay** → **Run workflow** with
      `confirm_production_release` = `I APPROVE` and `release_sha` = the exact
      merge SHA. Approve the `Production` environment review when prompted.
- [ ] Watch the `Activate release` step: the runner must report `failed=0`.
      Record `applied` / `skipped`.
- [ ] If the runner reports pending work but no owner URL, it fails closed by
      design — **do not bypass it**; supply `RELAY_DDL_DATABASE_URL`.
- [ ] `pm2 start server.js --name relay` succeeds and `/login` health-checks 200
      within 20 × 2 s.
- [ ] `pm2 save` ran (the workflow saves on health-check success).

### Post-apply schema verification

```bash
psql "$RELAY_DDL_DATABASE_URL" -Atc \
  "select version from supabase_migrations.schema_migrations order by version desc limit 7"
psql "$RELAY_DDL_DATABASE_URL" -Atc \
  "select to_regclass('public.content_work_claims') is not null,
          to_regprocedure('public.content_work_claim(text,text,text,int,int)') is not null"
```

- [ ] The 7 release versions are recorded.
- [ ] `content_work_claims` and both functions exist.
- [ ] `content_draft_review_events` has only `SELECT` + `INSERT` policies
      (`supabase/tests/release_rls.sql`, or `tests/release-rls.test.ts`).

---

## 4. Post-deployment smoke tests

Run against the deployed origin, in order. Each is a hard gate.

```bash
# 1. Deployed build is the tested build (no browser run against the wrong SHA).
node scripts/qa/qa-deployed.mjs --url=https://relay.bpulse.dev --sha=<merge-sha>

# 2. Image provider is real, quota durable, failures honest.
node scripts/qa/image-e2e.mjs --base https://relay.bpulse.dev

# 3. Health/circuit-breaker and chat-completion probes.
node scripts/qa/health-breaker-probe.mts --base https://relay.bpulse.dev
node scripts/qa/chat-completion-probe.mjs --base https://relay.bpulse.dev

# 4. Authenticated journeys (real logins, desktop + mobile).
E2E_BASE_URL=https://relay.bpulse.dev \
  npx playwright test --config playwright.staging.config.ts --project desktop-chrome
E2E_BASE_URL=https://relay.bpulse.dev \
  npx playwright test --config playwright.staging.mobile.config.ts
```

- [ ] `/api/version` reports the merge SHA.
- [ ] Image: first call 200; duplicate idempotency key 409 with no second charge;
      ledger row stores the model and cost, never the prompt.
- [ ] Chat completion returns a real completion (not a fallback) with the
      funded key.
- [ ] Desktop J1–J8 and mobile J9 pass with no skipped journey.
- [ ] `content_work_claims` stays empty in steady state (claims are released on
      completion); a persistent row means a request crashed mid-flight and the
      TTL will clear it.

---

## 5. Code-first rollback

**Preferred:** restore the pre-apply backup and redeploy the previous SHA. The
symlink rollback alone restores code, and the new code expects the new schema.

**Code-only rollback (no database change), in order:**

1. `cd /home/deploy/apps && ln -sfn relay-releases/<previous-sha> relay-current`
2. `pm2 restart relay` (or `pm2 delete relay && cd relay-current && pm2 start server.js --name relay`)
3. Health-check `/login`.
4. Leave the additive schema in place. Old code ignores the new tables, columns
   and functions; dropping them is the destructive step that loses data.

```bash
cd /home/deploy/apps
ln -sfn relay-releases/<previous-sha> relay-current
pm2 restart relay
for i in $(seq 1 20); do curl -fsS http://127.0.0.1:3000/login -o /dev/null && break; sleep 2; done
node scripts/qa/qa-deployed.mjs --url=https://relay.bpulse.dev --sha=<previous-sha>
```

- [ ] Rollback SHA is the last known-good release directory on the VPS.
- [ ] After rollback, confirm the previous SHA is served and `/login` is 200.
- [ ] Do **not** reverse migration `20261128080000_content_rls_cross_org_hardening`
      in place — it reopens the cross-org admin hole. Restore the backup instead.
- [ ] Per-migration reversal SQL is emergency-only and listed in runbook §6.

---

## 6. Concurrency limits applied

Durable, cross-process, TTL-bounded. Excess requests get **429**, never a queue.

| Resource | Scope | Default | Where |
|---|---|---:|---|
| Research | global | 2 | `STUDIO_RESEARCH_MAX_GLOBAL` |
| Brief generation | per persona | 2 | `STUDIO_BRIEF_MAX_PER_PERSONA` |
| Brief generation | per org | 3 | `STUDIO_BRIEF_MAX_PER_ORG` |
| Image generation | per org | 2 | `STUDIO_IMAGE_MAX_CONCURRENT` |
| Image generation | per org / day | 20 | `STUDIO_IMAGE_DAILY_LIMIT` |

- [ ] Env vars set on the VPS (§1); defaults are correct for a single core.
- [ ] A manual burst confirms 429s: two concurrent research POSTs succeed, the
      third returns 429 `Research concurrency limit reached`.
- [ ] No `content_work_claims` row outlives its request in normal operation.
