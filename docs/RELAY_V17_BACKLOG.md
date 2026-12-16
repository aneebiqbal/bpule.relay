# Relay V17 — production reliability backlog (workstream 4)

Branch `feat/v17-backlog`. Baseline `f72b8ced95e6886059d419705204d6d70158f532`
(production) / `04f246aa` (`main`). Contract: `docs/RELAY_V17_CONTRACT.md`.

Scope: **prepare, do not execute.** Nothing in this file was run against
production. Every production mutation below is an owner-authorized action with
a prepared, idempotent, reversible command. Production checks were read-only.

Ownership: this workstream owns `scripts/release/**`,
`scripts/upwork-backfill-application-fit.ts`, `docs/RELAY_V17_BACKLOG.md`,
`src/lib/ai/**`, `src/lib/ui/**`, `src/lib/supabase/**`, `next.config.ts`. Changes
in other owners' files are listed as **integration notes** with the exact edit.

## Release closure — 2026-12-17 (`9af26d62`)

| Workstream | State | Evidence |
|---|---|---|
| Commercial intelligence (A) | **Done.** `/reports/business` composes contracts, channel acquisition, Upwork + cross-channel progression, employee contribution, AI spend (coverage-basis labelled), confirmed Connects, dossier conversion and period comparison; company goal configurable in Settings and shown as collected-vs-goal progress. | `tests/business-performance.test.ts`; browser shots in `qa-artifacts/relay-release-shots/` |
| Backup reliability evidence (B) | **Corrected, not executed.** Authorization request now states the verified facts: PG 16.16, `archive_mode=off`, host-local daily 03:17 dump (14-day retention), existing PITR scripts, real PG16.16 rehearsal proof. WAL archiving/offsite/restart remain owner actions. | `docs/RELAY_BACKUP_AUTHORIZATION_REQUEST.md`; diagnostic run `48648616026` |
| Coaching lifecycle (C) | **Done.** Rep correction submission, manager verification event, append-only history with actor attribution, rep-visible manager feedback. | `supabase/migrations/20261230010000_training_correction_lifecycle.sql`; `tests/training-correction-lifecycle.test.ts` |
| Onboarding journey (C) | **Done.** DB-persisted employee and Upwork-profile journeys that link the canonical authorities and preserve incomplete setup. | `/onboarding-journey`; `tests/onboarding-journey.test.ts` |
| Settings / Studio (D) | **Done.** Settings group navigation + revenue-goal control with validation/save feedback; Studio review queue, research record and recorded-outcome capture. | `/settings#revenue-goal`, `/content/review`, `/content/research` |

**External blocker.** Deployment requires a GitHub admin to dispatch **Deploy
Relay** (gate `confirm_production_release == "I APPROVE"`) and the VPS SSH
secrets; this session has repository write access but not admin dispatch
rights. Production verification at `relay.bpulse.dev` is therefore pending the
owner's authorized deployment.

## Workforce OS release closure — 2026-12-17 (`69d6d984`)

| Item | State | Evidence |
|---|---|---|
| Team Command Center execution truth | **Done.** Segment click reveals requirement lanes, exact ledger events and open tasks; expandable identity breakdown; per-person blockers; canonical commercial contribution in workload. | `qa-artifacts/wf-shots/team-segment-hassan-25.png`; `tests/team-command-center.test.ts` |
| Universal assignment drawer | **Done.** One `/team` drawer for recurring channel requirements (`/api/admin/work-setup`) and one-off/client tasks (`/api/tasks`), with existing-workload preview. | `qa-artifacts/wf-shots/drawer-filled.png`, `drawer-dark.png` |
| Profile / channel management | **Done.** Profile-scoped open-work transfer with impact preview; seats/targets/pause already existed and are reused. | `src/lib/tasks/transfer.ts`, `profile-transfer-dialog.tsx` |
| Owner→rep synchronization | **Done (code + migration).** Rep Dashboard/`/api/rep/today` honour targetable lanes, effective windows and pauses; eligibility-only seats no longer read as assigned; Team Live explicit-precedence parity; co-seat reads fixed without recursive RLS. | `supabase/migrations/20261235000000_seat_authority_coseat_reads.sql`; browser parity runs |
| Metric reconciliation journey | **Verified.** Hassan LinkedIn 25/20 over-completion and Madiha Email 12/30 reconcile across Team, Rep Dashboard, Employee 360 and Profile 360. | `docs/RELAY_WORKFORCE_OS_CHECKPOINT_2026-12-17.md` §2 |
| Revenue integrity | **Integrated.** Confirmed Upwork outcomes attribute to canonical contracts idempotently; dry-run by default, owner approval required for historical writes. | `bd8bd18b`, `docs/upwork-financial-reconciliation.md` |
| Performance eligible-lane parity | **Done (`43873aa8`).** `/performance` renders every eligible plan lane dynamically, grouped by identity → channel → activity, with remaining/effective/allocation and drill-down. | `docs/RELAY_WORKFORCE_FINAL_CERTIFICATION_2026-12-17.md`; `tests/rep-eligible-lanes.test.ts` |

**Production:** live at `bb21768b` (owner-dispatched). The `69d6d984`
increment is pushed but not yet deployed — dispatch requires GitHub admin
rights this session does not have.

## Priority

| # | Item | Priority | Owner auth | Unattended |
|---|---|---|---|---|
| 1 | Five contaminated style cards | P1 — customer-facing wrong-name greetings | Yes | Dry-run only |
| 2 | Upwork application fit backfill | P2 — missing evidence on 16 real applications | Yes | Dry-run only |
| 3 | PostgreSQL PITR | P1 — only 24 h RPO today, no PITR | Yes + one restart | No |
| 4 | Eval cron (`RELAY_EVAL_ORGANIZATION_ID`) | P3 — disabled, no spend | Yes | No (first run observed) |
| 5 | Obsolete Vercel GitHub App integrations | P3 — CI noise only | Yes (GitHub) | No |
| 6 | Hydration warnings | P2 — production React #418 on `/dashboard` | No (code) | Yes |
| 7 | Shared cache requirement | P3 — latent multi-instance limit | No (code) | Yes |
| 8 | Intent classifier: question without "?" | P2 — a genuine buying cue can keep a decline | No (code) | Yes |
| 9 | Team "follow-ups" metric semantics | P3 — status-lane count, not Inbox policy count | No (docs/UI) | Yes |

## Item 1 — five contaminated style cards

**Current state.** Carried over from V14.2. `scripts/release/v134-identity-remediation.mjs`
already implements the repair: dry-run by default, `--apply` (idempotent, audit
table), `--audit`, `--rollback`, `--self-check`. It rewrites only
`voice_profiles.style_card.greeting` and nulls unsent
`conversation_states.composer_draft`; sent messages are counted as evidence and
never rewritten.

**Dry-run (read-only, this environment).** Production DB access was not
available, so the dry-run ran against the local schema clone `relay_local_mac`
(`DATABASE_URL` at `127.0.0.1:5432`/`5433`, no production rows). The detection
logic itself was proved with `--self-check`.

```
$ node scripts/release/v134-identity-remediation.mjs --self-check
self-check passed

$ node --env-file=.env.local scripts/release/v134-identity-remediation.mjs
{
  "mode": "dry-run",
  "contaminatedStyleCards": 0,
  "wrongCachedDrafts": 0,
  "sentMessagesWrongGreeting": 0,
  "preferencesWithNames": 0,
  "styleCards": [],
  "drafts": []
}
```

Zero rows is expected on the empty clone; it is **not** production evidence. The
production dry-run must be run with the owner DDL URL.

**Remediation runbook (owner-authorized).**

```bash
# 1. Read-only dry-run against production. Exit 1 if a repair is required.
RELAY_DDL_DATABASE_URL=<owner-ddl-dsn> \
  node scripts/release/v134-identity-remediation.mjs

# 2. Review the printed styleCards/drafts, then apply (idempotent, audited).
RELAY_DDL_DATABASE_URL=<owner-ddl-dsn> \
  node scripts/release/v134-identity-remediation.mjs --apply

# 3. Evidence: what apply recorded.
RELAY_DDL_DATABASE_URL=<owner-ddl-dsn> \
  node scripts/release/v134-identity-remediation.mjs --audit
```

**Risk.** Rewrites stored greetings and clears unsent cached drafts. A wrong
`--apply` is recoverable with `--rollback`; sent messages are never touched, so
no historical attribution changes. The audit table
(`relay_identity_remediation_audit`) is created by `--apply`/`--audit` and needs
DDL privilege — the dry-run does not create it.

**Rollback.**

```bash
RELAY_DDL_DATABASE_URL=<owner-ddl-dsn> \
  node scripts/release/v134-identity-remediation.mjs --rollback
```

Restores `before_text` and stamps `rolled_back_at`; idempotent.

**Owner authorization:** yes — production write. **Unattended:** dry-run only.

## Item 2 — Upwork application fit backfill

**Current state.** The 16 production applications predate the apply route
persisting `fit_score`/`fit_reason`/`risks`/`profile_match`; those columns are
null/empty. `scripts/upwork-backfill-application-fit.ts` recomputes the same
deterministic `buildApplicationFitEvidence` the apply route writes and labels
every touched row `fit_evidence_retrospective = true`. Dry-run by default,
`--apply` writes, `--verify` is read-only and exits non-zero while any
application lacks fit evidence. This workstream added an explicit `--rollback`.

**Dry-run (read-only, this environment).** Local clone, no production rows:

```
$ npx tsx scripts/upwork-backfill-application-fit.ts
would write: 0, skipped: 0
Dry run. Re-run with --apply to write.

$ npx tsx scripts/upwork-backfill-application-fit.ts --verify
applications=0 missing_fit_score=0 retrospective=0
verify ok: every application carries fit evidence

$ npx tsx scripts/upwork-backfill-application-fit.ts --rollback
rollback: no retrospective rows to clear
```

Again, zero on the empty clone is not production evidence.

**Remediation runbook (owner-authorized).**

```bash
# 1. Dry-run; expect 16 rows with deterministic fit scores.
npx tsx scripts/upwork-backfill-application-fit.ts

# 2. Write (idempotent: only rows with null fit_score are selected, and a
#    written row is labelled so a rerun skips it).
npx tsx scripts/upwork-backfill-application-fit.ts --apply

# 3. Verify (read-only, exit 0).
npx tsx scripts/upwork-backfill-application-fit.ts --verify
```

The script uses `createServiceSupabase()`, so run it with the service role
(`SERVICE_DATABASE_URL` / `RELAY_DB_PROVIDER=postgres`, or Supabase service key).

**Risk.** Fills null columns on historical rows and labels them retrospective;
it never submits an application and sends nothing. No built-in before-image, so
take the dry-run output (or a read-only export of the affected ids) before
`--apply`.

**Rollback.**

```bash
npx tsx scripts/upwork-backfill-application-fit.ts --rollback
```

Clears `fit_score`/`fit_reason`/`risks`/`profile_match` and
`fit_evidence_retrospective` on rows labelled retrospective by this script; a
fresh application is never labelled, so it is untouched.

**Owner authorization:** yes — production write. **Unattended:** dry-run only.

## Item 3 — PostgreSQL PITR

**Current state.** Production PostgreSQL **16.16**, `archive_mode=off`,
`wal_level=replica`, `archive_command` disabled, daily 03:17 logical dump with
14-day retention → **RPO up to 24 h**. Last authorized read-only measurement
(V14.2, run `48648616026`): WAL **1033 B/s = 85.2 MiB/day**, 14-day projection
**1.16 GiB**, data volume **49 GiB free**. Disk is not a constraint. The restore
path was rehearsed on a real PG16.16 scratch cluster
(`scripts/release/v141-pitr-rehearse.sh`, batch A recovered / batch B excluded).

**Remediation runbook (owner-authorized; one restart).**

```bash
# 0. Read-only sizing (or dispatch the "Relay DB Diagnostic" workflow).
RELAY_PITR_DSN=<owner-ddl-dsn> scripts/release/pitr-measure.sh --seconds 60

# 1. Phase 0 — no restart: archive_command + archive_timeout, pg_reload_conf().
RELAY_PITR_DSN=<owner-ddl-dsn> scripts/release/pitr-enable-archiving.sh phase0 --apply

# 2. Phase 1 — the ONE restart, hard-gated on the approval variable. Refuses
#    if archive_command is still empty. Verifies archive_mode=on and
#    pg_stat_archiver.failed_count=0, then takes the first base backup.
RELAY_PITR_RESTART_APPROVED=1 RELAY_PITR_DSN=<owner-ddl-dsn> \
  scripts/release/pitr-enable-archiving.sh phase1 --apply

# 3. Daily base backup after the 03:17 logical dump (needs PGPASSWORD).
PGPASSWORD=... scripts/release/pitr-base-backup.sh
# 4. Bound the local WAL archive (never deletes below the oldest retained base).
scripts/release/pitr-wal-prune.sh --apply
# 5. Encrypted offsite copy (owner-chosen destination + passphrase).
RELAY_OFFSITE_DEST='s3://bucket/relay/' RELAY_OFFSITE_PASSPHRASE=... \
  scripts/release/pitr-offsite-backup.sh --apply

# 6. First restore drill (reversible; writes only inside RELAY_PITR_RESTORE).
RELAY_PITR_BASE=/var/lib/relay/base/<date> \
RELAY_PITR_RESTORE=/var/lib/relay/restore \
RELAY_PITR_WAL_ROOT=/var/lib/relay/wal \
RELAY_PITR_TARGET='2026-12-10 13:58:06.499068+00' \
  scripts/release/pitr-restore.sh
```

**Risk.** A restart with `archive_mode=on` and an empty `archive_command`
archives nothing and climbs `failed_count` — phase 1 refuses this. The offsite
passphrase is unrecoverable if lost. A PITR restore rolls the durable AI budget
ledger back with the cluster, so restore to the latest archived WAL unless an
incident demands an earlier target, and never restore over the live cluster.

**Rollback.** Phase 0 is reload-only: `ALTER SYSTEM RESET archive_command` /
`archive_timeout`, `pg_reload_conf()`. Phase 1 needs a second owner-approved
restart (`ALTER SYSTEM SET archive_mode='off'`). The restore drill is reversible
(separate data directory; `RELAY_PITR_FORCE=1` to reuse it).

**Owner authorization:** yes — restart window + offsite destination/credentials.
**Unattended:** no — the restart and first drill must be observed.

## Item 4 — eval cron configuration

**Current state.** `RELAY_EVAL_ORGANIZATION_ID` is unset, so
`GET /api/eval/cron-run` returns `200 {skipped:true}` before constructing a
service client or running the harness — no org, no run, no spend. An unknown
configured org returns 503. The route requires `Authorization: Bearer $CRON_SECRET`.

**Remediation runbook (owner-authorized).**

```bash
# 1. Read-only: which organization owns the golden set?
psql "$RELAY_DDL_DATABASE_URL" -Atc \
  "select organization_id, count(*) from golden_set where active group by 1"
psql "$RELAY_DDL_DATABASE_URL" -Atc \
  "select id, name from organizations where id = '<org>'"

# 2. Owner sets the env var in /home/deploy/apps/relay/.env.production and
#    confirms CRON_SECRET is set, then pm2 restart relay (or deploy).

# 3. Add an off-peak trigger. The repo's deploy/job-*.timer units are the
#    pattern; an eval timer is a new deploy/ file (not this workstream's).

# 4. Verify (charges the org's durable budget).
curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
  https://relay.bpulse.dev/api/eval/cron-run
```

**Risk.** Real model spend charged to the org's durable budget; the golden set
must be non-empty and reference existing leads. If the org has no budget, the
harness fails closed (no spend).

**Rollback.** Unset `RELAY_EVAL_ORGANIZATION_ID` and restart → `{skipped:true}`.

**Owner authorization:** yes — spend + production env. **Unattended:** no.

## Item 5 — obsolete Vercel GitHub App integrations

**Current state.** Two external GitHub App status contexts post FAILURE on every
PR — `Vercel – bpule-relay` and `Vercel – scout-inbox` — linking a "Account is
blocked" page. The repository has no Vercel hosting dependency; `ci.yml` fails
if `.github/workflows/deploy.yml` reintroduces a Vercel reference. Production
deploys through the VPS/pm2 workflow.

**Remediation (owner-only, no repo change).**

1. GitHub → Settings → Applications → **Vercel** → **Remove** (or **Suspend** if
   the account is shared) for both installs.
2. Or resolve the blocked Vercel account. No workflow-file change fixes this.

**Risk.** None to code. Suspending instead of removing is the lower-risk first
step. **Rollback:** reinstall the GitHub App. **Owner authorization:** yes
(GitHub account). **Unattended:** no.

## Item 6 — hydration warnings

**Current state (reproduced, read-only).** Production `/dashboard` logs React
error **#418** (hydration text mismatch). A read-only browser probe over
`/dashboard`, `/team`, `/leads`, `/chats`, `/tasks`, `/upwork`, `/prospect`
found the error **only on `/dashboard`** (a second pass over `/team/people`,
`/team/profiles`, `/team/tasks` also found none). Comparing the server HTML with
the hydrated DOM pinpointed it:

```
SSR       due 12/7/2026   (×3)
HYDRATED  due 12/8/2026   (×4)
```

Root cause: `src/components/v4/v4-manager-home.tsx:236` renders
`new Date(task.dueAt).toLocaleDateString()` — no timezone. The server formats in
UTC; the viewer's browser formats in its local zone, so an instant near midnight
UTC is a different date. The same class of bug exists in
`src/lib/rep-home/action-presentation.ts:138` (`relativeWait` reads `Date.now()`
internally; its two call sites are wrapped in `suppressHydrationWarning`, which
is why the rep-home instance is quiet).

**Owned-file fix (this workstream).** `src/lib/ui/time.ts` gains
`formatDateInTimezone(iso, timezone)` — an explicit-zone date formatter that is
identical on server and client for the same instant — and the relative helpers
now refuse a non-finite clock instead of emitting `NaNm`. Tests:
`tests/v17-backlog.test.ts` (9 cases).

**Integration notes (apply by the orchestrator in the owning workstreams).**

| File | Exact edit |
|---|---|
| `src/components/v4/v4-manager-home.tsx:236` | replace `new Date(task.dueAt).toLocaleDateString()` with `formatDateInTimezone(task.dueAt, timeZone)` (import from `@/lib/ui/time`; `timeZone` is already a prop). Also make `toDateInput` (lines 178–183) use the same zone instead of `getFullYear/getMonth/getDate`. |
| `src/lib/rep-home/action-presentation.ts:138` | `relativeWait(iso, now)` — take the caller's clock; pass the server `now` from `v4-rep-home.tsx` (lines 516, 527) and `v4-manager-home.tsx` (line 633). Removes the internal `Date.now()`. |
| `src/components/team/team-workload-table.tsx:396` | `formatRelativeTime(rep.lastActivityAt, Date.now())` → pass the page's server `now` prop. |
| Other implicit-zone `toLocaleDateString`/`toLocaleString` call sites (same class; audit and convert to `formatDateInTimezone`/`formatFullTimestamp`) | `src/app/(app)/admin/health/page.tsx:305`, `src/app/(app)/admin/ai-usage/page.tsx:123`, `src/app/(app)/content/drafts/page.tsx:172,195`, `src/components/tasks/task-detail-drawer.tsx:182,190`, `src/components/opportunities/dossier-card.tsx:58`, `src/components/opportunities/dossier-detail.tsx:40`, `src/components/upwork-communication.tsx:212`, `src/components/leads/archived-leads-list.tsx:45`, `src/components/lead-workspace-simple.tsx:570`, `src/components/content-v3/studio-home.tsx:228`, `src/components/prospect/prospect-analyze.tsx:899`, `src/components/profile-intelligence/profile-detail.tsx:295`, `src/components/admin/scoring-qa-center.tsx:159`, `src/components/admin/knowledge-manager.tsx:56`, `src/components/training/curriculum-manager.tsx:39`. |

**Risk.** Rendering-only. The formatter must receive the **org operating
timezone** (`loadOperatingPolicy`), never the legacy `organizations.timezone` or
`rep.timezone` (see `tests/timezone-authority.test.ts`). **Rollback:** revert the
call sites; the helper is additive. **Owner authorization:** no (code only).
**Unattended:** yes.

## Item 7 — shared cache requirement

**Current state.** `src/app/api/prospect/analyze/route.ts` keeps two module Maps
(`analyzeCache`, `extractionCache`) with `CACHE_TTL_MS = 5 * 60 * 1000`;
`src/lib/ai/dedup.ts` keeps a 30 s in-flight Map. All are **process-local**.
Production runs a single pm2 instance (`deploy/activate.sh:106`, no cluster
mode), so today this is correct: a cache miss only costs a duplicate model call,
and persisted reuse for saved leads already goes through the database
(`findLeadByV3ReuseKey`). Scaling past one instance loses cross-node reuse
(duplicate spend), not correctness.

**Owned-file mitigation (this workstream).** `src/lib/ai/cache.ts` and
`src/lib/ai/dedup.ts` now resolve a cache scope from `RELAY_CACHE_NAMESPACE` /
`RELAY_CACHE_SHARED=1`; `ContentCache.shared` declares whether a shared store is
configured. The default stays process-local. This makes the limit explicit in
code and gives a multi-instance deployment one namespace to pin. Tests:
`tests/v17-backlog.test.ts`.

**Integration note (apply by the orchestrator).**
`src/app/api/prospect/analyze/route.ts` — replace the two module Maps with
`ContentCache` instances built with a **shared** store when
`RELAY_CACHE_SHARED=1` (e.g. a DB-backed store), and set the **same**
`RELAY_CACHE_NAMESPACE` on every instance. A shared store must be failure-safe:
a miss is fine, a write failure must not fail the request. Until a shared store
exists, keep the Maps process-local and leave `RELAY_CACHE_SHARED` unset.

**Risk.** Namespacing changes keys; in-process entries invalidate once per
deploy (harmless). **Rollback:** unset both env vars; keys revert to the
un-namespaced form. **Owner authorization:** no for the code; yes to provision a
shared store. **Unattended:** yes.

## Verification

- `pnpm exec vitest run tests/v17-backlog.test.ts` — 9 passed.
- Targeted regressions: `tests/ai-routing-optimization.test.ts`,
  `tests/v15-bug64-analysis-cache.test.ts`, `tests/ai-cost-metering.test.ts`,
  `tests/v11-identity.test.ts`, `tests/v141-upwork-extraction-fallback.test.ts`,
  `tests/v142-upwork-acquisition.test.ts` — 164 passed.
- `tests/ai-intelligence-layer.test.ts` had one env-dependent failure during this
  session (`sol model is gpt-4.1`): the shared `.env.local` symlink was changed
  by another workstream mid-run (`SCOUT_AI_SOL_MODEL=gpt-oss-120b`), so the
  registry resolved a different model. Unrelated to this diff; it passes when the
  env is restored.
- `pnpm exec tsc --noEmit` — clean.
- `pnpm eslint src/lib/ui/time.ts src/lib/ai/cache.ts src/lib/ai/dedup.ts` — 0 errors.
- `pnpm build` — green (see build log).

## Blockers

- **Production DB access unavailable in this environment.** The item 1 and 2
  dry-runs ran against the local schema clone (empty); the exact commands need
  the owner DDL URL. Production dry-run output is still required before `--apply`.
- **Items 3, 4, 5 need owner authorization** (restart window + offsite target;
  eval spend + env; GitHub account). Nothing was executed.
- **Item 6/7 integration notes** touch files owned by other workstreams; the
  orchestrator must apply them.

## Post-V17 UI gap closure — committed, deploy blocked (2026-12-12)

Commit `7af18d2f` on `main` (pushed to `origin/main`). No new version, no new
architecture, no business-logic change.

| Change | File | Why |
|---|---|---|
| Owner dashboard executive metric strip + canonical 14-day team trend | `src/lib/team/load-manager-home.ts`, `src/components/v4/v4-manager-home.tsx`, `src/app/(app)/dashboard/page.tsx` | The brief's executive overview and performance analytics were missing. Reuses `loadTeamTrend` / `TeamTrendChart` (one aggregate read); degrades to an honest "no activity" note, never invented figures. |
| Roster table phantom `Select` column removed | `src/components/team/team-workload-table.tsx` | The vestigial header took 258px, misaligned every column header and pushed the per-person actions off-screen at 1440/1280. Actions now wrap. |
| Today eyebrow reads `Today` | `src/components/v4/v4-manager-home.tsx` | It read `Home / Team` on the Today surface. |
| Executive brief source table scrolls internally | `src/components/admin/executive-brief.tsx` | 48px horizontal page overflow at 390px. |

Verification: `tsc --noEmit` clean; `eslint` no new errors; `pnpm build` green;
`tests/manager-home`, `tests/v15-owner-overview`, `tests/v16-team-inline-management`,
`tests/v142-executive-effectiveness`, `tests/v9-executive-brief`, `tests/admin-command-center`,
`tests/relay-shell-nav` — 163 passed.

## Ultra visual acceptance (2026-12-12) — local staging build

Two independent critics inspected the rendered screenshots (not the source) at
1440 / 1280 / 390, light and dark, against the production baseline. Commits
`7af18d2f`, `baf8a7c7`, `c4c43554`, `dc5008b8` on `main` (pushed).

What changed after the critics' first pass:
- Metric strips are one hairline-divided surface (no card grid); columns match
  the item count, so no empty tracks.
- Roster rows are single-line with sticky actions and a portalled overflow menu
  (follow-up / deactivate / leave / transfer); the menu no longer swallows its
  own clicks (verified: *Set leave* flips the row to **On leave**).
- Employee detail: primary action first, notes full width.
- Profile detail: labelled readiness / coverage / task counts; no `0/0` bars.
- Targets report: no-target cells show an em dash, not 30 "No target" captions.
- Control Center: internal UUIDs demoted to a tooltip.
- People & Roles: unassigned managers/members are listed.
- System & quality: card grid → compact tool list.
- Dashboard trend fills zero days and states its unit.

Evidence: `qa-artifacts/ultra/before/` (production `d04a4e6f`),
`qa-artifacts/ultra/after-local/` (39 light shots),
`qa-artifacts/ultra/after-local-dark/`, `qa-artifacts/ultra/functional/results.json`.
Zero horizontal overflow on every surface; zero page errors.

Gate: `tsc --noEmit` clean · `eslint` 0 errors · `pnpm build` green · 240 targeted
tests pass · authenticated browser flow PASS (assign composer, leave write,
channel target editor, work filters, admin control center).

**Blocker:** the authenticated GitHub account (`fizza04`) cannot dispatch
`Deploy Relay` — `HTTP 403: Must have admin rights to Repository`. Production is
still `d04a4e6f`. Owner action: run the workflow from the GitHub UI on `main` and
type `I APPROVE`, or grant the account admin and re-run
`gh workflow run deploy.yml --ref main -f confirm_production_release="I APPROVE"`.
After deploy, confirm `/api/deploy-status` reports `dc5008b8` or later and
re-capture `/dashboard`, `/team`, `/team/profiles`, `/admin/control-center`,
`/admin/system`, `/admin/people`, `/admin/intelligence` at 1440 and 390.

Known remaining critique (not fixed, not a blocker): on a 390px phone the roster
table keeps its actions pinned but the numeric columns need a horizontal swipe;
the Next.js dev indicator ("N · n issues") is a dev-only overlay, absent in a
production build.

## Item 8 — intent classifier: a question without "?" keeps a decline

**Observed.** Production lead `0780ccda-7533-45ba-8f5b-c2a6bdcdeac4` (owner
`aaaaaaaa-0000-0000-0000-000000000004`) thread:

```
yes sure please share
sorry i dont need this idea
DO you have another idea so you can tell me still
```

`classifyClientMessage('DO you have another idea so you can tell me still')`
returns `NEUTRAL` because `BUYING_QUESTION` (`src/lib/conversation/intent.ts`)
requires a trailing `?`. After a NEGATIVE, a NEUTRAL turn keeps the rejection, so
`resolveConversationIntent` reports `declined: true` and the lead is excluded
from the actionable follow-up queue. The AI analysis
(`conversation_states.memory.lastClientAnalysis`) reads the same turn as a
decline *and* a question ("asked if you have another suggestion"), so the two
authorities disagree on this one turn.

**Effect.** One lead (`bpulse`) moved out of the follow-up queue when the
canonical eligibility landed (880 → 879). No data was mutated; the historical
thread and attribution are intact.

**Decision needed.** Either (a) accept the deterministic resolver as the
authority and leave the lead closed, or (b) extend the classifier to recognise
auxiliary-fronted questions without `?` ("do you have…", "can you send…") as a
reopening QUESTION. (b) is a policy/classifier change with broad blast radius —
re-run the full `bug-lead-003-negative-intent` review matrix and the golden set
before shipping.

**Owner auth:** no. **Unattended:** yes (once decided).

## Item 9 — Team "follow-ups" is a status-lane count, not the Inbox policy count

**Observed.** Team (`/team`) per-person "follow-ups" and the "Outstanding issues"
hint come from `followUpsOverdue` on the people directory, which
`src/lib/team/manager-home-summary.ts` defines as a **status-lane** count:
`openLeads.filter(status === 'contacted' || 'followed_up').length`. Dashboard /
Today / Chats / the commitments drawer use the canonical Inbox policy count
(`deriveConversationRow` + `evaluateFollowUpPolicy`). The two legitimately differ
(`bpulse`: Team 11 vs Dashboard 879); the source comment states the difference is
intentional.

**Effect.** A manager comparing Team's "commitments" to Today's "Follow-ups due"
sees different numbers for the same word. Not a capped-page bug — a semantic
difference.

**Decision needed.** Either (a) document the difference in the UI copy ("follow-up
lane" vs "follow-ups due"), or (b) make the Team metric read the canonical Inbox
count (`getInboxCountsForRepIds`, already available). (b) is a metric change to a
shipped surface — owner sign-off required.

**Owner auth:** no. **Unattended:** yes (once decided).
