# Pulse Growth — consolidated release checklist (2026-12-18)

One coordinated production release across Relay, Clipdesk, Mythos and TreeWallet.
Nothing here is deployed yet. Every item below is an owner-controlled action.

---

## 0. Certification addendum (final, 2026-12-18)

Branches are **pushed**. Relay is already merged to `main` and CI-certified.

| Product | Remote branch | Remote SHA | CI / build | Merge state |
|---|---|---|---|---|
| Relay | `origin/main` | `8fe86d0fb4258c8c28470a6ca5d1ffe03c114324` | `lint-typecheck-build`, `test`, `release-gate` all **success** | already on `main` |
| Clipdesk | `origin/pulse/growth-activation` | `654a051be73206ea38bb1fe609008a31c6b36ae6` | web build green on `main`; growth tests pass | fast-forward from `origin/main` `458f1608` |
| Mythos | `origin/feat/landing-museum-editorial` | `172eb0195bee8d9b7216787dc574bd0ac85f6f3d` | backend 198 tests, admin/landing/mythos-site builds green | fast-forward from `origin/main` `4358875` |
| TreeWallet | `origin/feat/marketing-homepage` | `3343a89f0bd642bcb2d08a27a0295ced31a6c534` | api + admin typecheck, admin build + 14 tests green | fast-forward from `origin/main` `a7c2e7b` |
| Mythos learning site | `origin/main` | `324113562380059762424b0dede739f61ba5180a` | static build green, JSON-LD present | already on `main` |

**Verified Madiha journey** (production build, `madiha@scout.dev`, `MEMBER` of bpulse):
Growth domain visible, Admin domain hidden; `/admin/growth-dashboard`,
`/admin/marketing` render; `/admin/command`, `/admin/people`, `/admin/system`,
`/admin/deployments` redirect to `/dashboard`; `/admin/knowledge` is intentionally
read-only for signed-in users. No horizontal overflow at 390px.

**Blocked merge/deploy instructions** (integration owner):
- Clipdesk: `git checkout main && git merge --ff-only pulse/growth-activation` → CI → `Deploy to VPS`.
- Mythos: `git checkout main && git merge --ff-only feat/landing-museum-editorial` → apply `20261218000001_aso_records.sql` → Railway deploy.
- TreeWallet: `git checkout main && git merge --ff-only feat/marketing-homepage` → deploy.

---

## 1. Release identity

| Product | Repository | Branch | Commit to release | Production today | Deploy mechanism |
|---|---|---|---|---|---|
| Relay | `products/scout` | `main` | `2dae174af9935671714711a69a8da81cdf4ed3aa` | `883f497deece4e61069d3d537ffceb7ce6228507` | GitHub `Deploy Relay` manual dispatch (requires `I APPROVE`) |
| Clipdesk | `products/clipdesk` (handed off from worktree `clipdesk-pulse-growth`) | `pulse/growth-activation` | `654a051b` (rebased onto `main` `458f1608`) | unknown — verify with `GET /healthz/runtime` | CI on `main` → `Deploy to VPS` |
| Mythos | `mythos-archive-final-handoff` | `feat/landing-museum-editorial` | `172eb0195bee8d9b7216787dc574bd0ac85f6f3d` | Railway | Railway deploy from the release branch |
| Mythos learning site | `mythosLearn/mythos-site` | current | `324113562380059762424b0dede739f61ba5180a` | `mythoslearn.com` | static build (`python3 scripts/build_site.py --release`) |

All commits are **local and unpushed**. Relay's release gate certifies a pushed
commit's check runs, so Relay must be pushed and CI-green before dispatch.

---

## 2. Database migrations

Apply databases first, in this order.

### Relay (Aiven PostgreSQL)

```bash
# Staging/production DDL — owner credential only.
RELAY_DDL_DATABASE_URL=<owner-url> \
DATABASE_SSL=false \
node scripts/apply-migrations.mjs
```

Pending migrations:

| Version | File | Effect |
|---|---|---|
| `20261260000000` | `growth_analytics_foundation.sql` | `growth_events`, `growth_snapshots`, `seo_page_metadata` + RLS |
| `20261262000000` | `growth_marketing_ops.sql` | `has_relay_growth_access()`, re-points growth policies at the capability, seeds `ACCESS_RELAY_GROWTH` for `MEMBER`, creates `marketing_keywords` / `marketing_experiments` / `marketing_observations` / `marketing_calendar` |

Both are idempotent (`create table if not exists`, `drop policy` + `create
policy`). Locally applied and verified. `20261262000000` depends on
`is_org_admin_or_owner()` (20261101120000) and `capabilities` (0023), so it must
run **after** those — the numeric ordering already guarantees it.

Pre-deploy: set `RELAY_GROWTH_HASH_SECRET` once (never rotate; rotating breaks
retention continuity), plus `RELAY_INTERNAL_IPS` / `RELAY_ANALYTICS_EXCLUDE_HOSTNAMES`.

### Mythos (Supabase)

```bash
# Apply with the Supabase migration tool / SQL editor.
supabase/migrations/20261218000001_aso_records.sql
```

Creates `aso_records` (RLS enabled, no policies → service-role only). Depends on
`app_schema_versions`, which already exists.

### Clipdesk

No migration. Growth reads existing canonical tables only.

---

## 3. Deployment order

1. **Databases** — Relay migrations, then Mythos migration.
2. **Relay** — push `main`, wait for `lint-typecheck-build`, `test`,
   `release-gate`; dispatch `Deploy Relay` with `confirm_production_release=I APPROVE`
   and `release_sha=2dae174a…`.
3. **Clipdesk** — integration owner lands `pulse/growth-activation` on `main`
   (rebase already done), CI green, then `Deploy to VPS`.
4. **Mythos** — merge `feat/landing-museum-editorial` to the Railway release
   branch, deploy backend + admin, then deploy the learning-site static build.
5. **Verify production** (section 5).

---

## 4. Rollback

| Product | Rollback |
|---|---|
| Relay | Re-dispatch `Deploy Relay` at the previous SHA `883f497d…`. The new tables are additive; leave them in place (dropping them would lose collected growth data). The `has_relay_growth_access()` function is additive. |
| Clipdesk | `scripts/deploy-release.sh` at the previous `main` SHA. No schema change. |
| Mythos | Railway rollback to the previous deployment. `aso_records` is additive; leave it. |
| Learning site | Re-publish the previous static build. |

---

## 5. Production verification (after deploy)

- Relay: `GET /api/version` reports `2dae174a…`; `/sitemap.xml` lists 25 URLs;
  `/robots.txt` disallows `/admin`, `/dashboard`, `/login`; `/pricing` has its
  own canonical + OG; sign in and open **Growth → Growth Dashboard**, **Marketing
  Ops**, **SEO Metadata**, **Integrations**.
- Clipdesk: `/` redirects to `/landing`; `/sitemap.xml` omits `/`; `/pricing`
  has its own title/canonical; `/admin/growth` requires auth.
- Mythos: `GET /health` is 200; admin **Growth** loads summary/revenue/store
  status; **ASO** can add and delete a record; `mythoslearn.com` serves
  JSON-LD (`WebSite`, `Organization`, `BreadcrumbList`).
- Baseline: `GET /api/cron/growth-snapshot` with the cron secret writes the
  day's snapshot (verified locally: `growth_snapshots` rows for 2026-12-17).

---

## 6. Verification evidence already captured

- Relay: full unit suite **8273 passed / 0 failed**; production build green
  (`.next/standalone/server.js`); live browser evidence on `:3001` — Growth
  domain in the nav, dashboard freshness panel, Marketing Ops keyword add, SEO
  manager, sitemap dropping `/docs/faq` on a `robots_index=false` override (25 →
  24 → 25).
- Clipdesk: web production build green on `main`; `tests/unit/test_growth.py`
  3 passed; browser evidence on `:3123` — `/` → `/landing`, per-page metadata,
  sitemap without `/`, robots disallows `/admin`.
- Mythos: backend build green, **198 tests pass** (incl. 4 new ASO tests);
  admin build green; landing build green; mythos-site build green with JSON-LD
  and Twitter cards in `public/index.html`.

---

## 7. P7 verification results (checked against the code, not assumed)

| Item | Result |
|---|---|
| Sitemap vs SEO index toggle | **Fixed.** Sitemap now drops a page whose stored `robots_index=false`; verified live (25 → 24 → 25). |
| Robots disallow vs noindex | Consistent. Auth screens noindex via `(public)` layout and are disallowed; the app is noindexed by `(app)` layout and disallowed. |
| Duplicate events / attribution | No duplicate path. `track()` feeds one growth sink; `tracker.ts` covers different events. `prospect_analysis_started` is rejected as an unknown growth event (dropped, not double-counted). |
| Zero vs missing instrumentation | **Fixed.** Dashboard shows a Data freshness panel and says "no events recorded yet" instead of a bare zero. |
| Visitor retention vs product retention | **Fixed.** Relabelled "Visitor return (7 days)" and stated it is site return, not product-user retention. |
| Test-event exclusion / consent | **Fixed.** Internal-org usage is now flagged `isTest` at the `track()` call site and excluded at ingestion; DNT/GPC honoured client-side. |
| Mythos canonical `.org`/`.com` | Env-driven (`NEXT_PUBLIC_SITE_URL`, default `https://mythosarchive.com`). No code change; the domain decision is an owner action. |
| Growth authorization / tenant isolation | **Fixed.** Growth pages/APIs require membership of the internal org **and** `ACCESS_RELAY_GROWTH`; RLS re-pointed at `has_relay_growth_access()`; unauthenticated API calls return 401. |
| Cron execution / snapshot freshness | **Verified locally.** `GET /api/cron/growth-snapshot` wrote daily + weekly rows for 2026-12-17. The systemd timer is a deploy artifact and must be installed on the production host. |
| Accessibility / responsive | Growth/Marketing surfaces use the existing app shell (nav, tabs with `role="tab"`/`aria-selected`, labelled inputs). Pre-existing landing contrast issues are unchanged and reported. |

---

## 8. Owner action checklist (blocking)

1. **Approve the release** — reply `I APPROVE` for Relay, and confirm Clipdesk and
   Mythos deploy authorization.
2. **Push Relay `main`** (`2dae174a`) and wait for CI; then dispatch the deploy.
3. **Provide `RELAY_DDL_DATABASE_URL`** (owner DDL credential) for staging/production.
4. **Set Relay secrets**: `RELAY_GROWTH_HASH_SECRET`, `RELAY_INTERNAL_IPS`,
   `RELAY_ANALYTICS_EXCLUDE_HOSTNAMES`; configure GA4 / GTM / Search Console / Bing
   tokens if those channels are wanted.
5. **Land Clipdesk** `pulse/growth-activation` on `main` (integration owner).
6. **Merge Mythos** `feat/landing-museum-editorial` to the Railway release branch
   and apply `20261218000001_aso_records.sql`.
7. **Create Madiha's account** in the bpulse organization with the `MEMBER` role;
   the `ACCESS_RELAY_GROWTH` capability is already seeded for `MEMBER`.
8. **Resolve Mythos reachability**: `mythosarchive.com` sits behind Cloudflare
   Access (not crawlable); `mythoslearn.com` serves a different site with 200
   soft-404s; decide the `.com` vs `.org` canonical split.
9. **Install the growth snapshot timer** on the production host
   (`deploy/growth-snapshot.timer` / `.service`), or schedule the cron endpoint.
10. **Optional store credentials** for Mythos ASC / Google Play reporting.

No analytics, rankings, reviews, downloads, revenue or AI citations were
fabricated. Unconfigured integrations report **Not Connected**, not zero.
