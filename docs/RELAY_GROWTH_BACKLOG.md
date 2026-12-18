# Relay growth analytics — implementation backlog

Status: implemented and verified locally on 2026-12-18. Not yet deployed
(production deploys require the manual `I APPROVE` dispatch).

## Shipped

- [x] Canonical public-page registry (`src/lib/seo/public-pages.ts`) shared by
      the sitemap, robots rules and the SEO manager.
- [x] `robots.txt` disallows every auth screen and the whole authenticated app.
- [x] `sitemap.xml` lists all 25 indexable pages (docs, legal, pricing).
- [x] Noindex on `/verify-email`, `/onboarding`, `/inbox-fixture`,
      `/studio/drafts/*`; public layout defaults to noindex unless a page opts in.
- [x] FAQPage + BreadcrumbList JSON-LD; per-page canonical/OG/Twitter
      normalization so docs and legal pages no longer inherit the homepage card.
- [x] Growth ingestion (`growth_events`) with UTM first-touch, bot/internal/test
      exclusion, hashed visitor ids, rate limits.
- [x] Growth Dashboard (`/admin/growth-dashboard`): visitors, sessions, signups,
      activations, revenue events, sources, campaigns, daily trend, week-1
      retention, event volume, previous-period and baseline comparisons.
- [x] CSV + Markdown portfolio exports (`/api/growth/report`).
- [x] Baseline snapshots (`growth_snapshots`) + nightly cron
      (`/api/cron/growth-snapshot`, `deploy/growth-snapshot.timer`).
- [x] Editable SEO metadata (`/admin/seo`, `seo_page_metadata`).
- [x] Integration status + opt-in GA4/GTM/Search Console/Bing snippets
      (`/admin/integrations`).
- [x] Onboarding analytics revived (provider mounted once at the root layout);
      double PostHog pageview removed.
- [x] Tests: `tests/growth-analytics.test.ts`, `tests/growth-ingest.test.ts`,
      `tests/seo-surface.test.ts` (24 tests).

## Open / next

- [ ] Apply migration `20261260000000_growth_analytics_foundation.sql` to the
      staging and production databases (needs the owner DDL credential).
- [ ] Deploy through the approved workflow. Until then the tables do not exist
      and the dashboard reads zero events.
- [ ] Configure `RELAY_GROWTH_HASH_SECRET` once, and `RELAY_INTERNAL_IPS` /
      `RELAY_ANALYTICS_EXCLUDE_HOSTNAMES` for the office/VPN and staging hosts.
- [ ] Configure GA4 / GTM / Search Console / Bing tokens when the accounts exist.
- [ ] Wire product-usage telemetry (`src/lib/analytics/tracker.ts`) to the
      dashboard's "usage" view once real events accumulate.
- [ ] Fix the pre-existing landing-page accessibility findings (2
      `aria-hidden-focus` nodes, 18 `color-contrast` nodes) — unrelated to this
      change, reported not hidden.
- [ ] Decide whether `content_history` engagement columns (likes, reach,
      comments) should appear in the Growth Dashboard.

## Known limits

- `shortcut: visitor hashing uses a fixed salt, rotating RELAY_GROWTH_HASH_SECRET
  changes every visitor id and breaks retention continuity; rotate only with a
  deliberate re-baseline.`
- The dashboard reads events directly for ranges up to 90 days; a 90-day raw scan
  is bounded but not aggregated. Upgrade to snapshot-only reads if the event
  table grows past a few hundred thousand rows.
- Excluded hits are dropped, not stored, so the filter rate is not reportable
  from the database.
