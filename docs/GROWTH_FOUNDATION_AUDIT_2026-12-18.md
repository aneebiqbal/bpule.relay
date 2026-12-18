# Growth foundation audit — 2026-12-18

Scope: Relay (`products/scout`), Clipdesk (`products/clipdesk`), Mythos
(`mythos-archive-final-handoff`, `mythosLearn/mythos-site`). Audited before
implementation. Live HTTP checks were performed where reachable.

## Relay — relay.bpulse.dev

**Already present:** PostHog (identified-only, autocapture off, DNT respected),
a growth event taxonomy, a content-growth workspace, JSON-LD on the landing
page, a Search Console verification file.

**Verified gaps fixed:**

| Gap | Fix |
|---|---|
| Sitemap listed 4 of 25 public pages | Canonical registry drives sitemap, robots and SEO manager |
| `/verify-email`, `/onboarding`, `/inbox-fixture`, `/studio/drafts/*` indexable | noindex + robots disallow |
| Docs/legal pages inherited the homepage OG/Twitter card | per-page normalization in `applySeoOverrides` |
| `/docs/faq` had no FAQ schema; docs had no breadcrumb | FAQPage + BreadcrumbList JSON-LD |
| Onboarding analytics dead (no provider in the subtree) | `AnalyticsProvider` mounted once at the root layout |
| Double pageview (PostHog + explicit) | `capture_pageview: false` |
| `/api/analytics/track` was a no-op | now writes privacy-safe growth events |
| No bot/internal/test exclusion | server-side exclusion in `src/lib/growth/filter.ts` |
| No GA4/GTM/GSC/Bing config | opt-in snippets + `/admin/integrations` status |
| No editable SEO metadata | `/admin/seo` + `seo_page_metadata` |
| No dashboard / CSV / snapshots | `/admin/growth-dashboard`, `/api/growth/report`, `growth_snapshots` + cron |

**Not fixed (reported):** landing page has 2 `aria-hidden-focus` nodes and 18
`color-contrast` nodes under WCAG 2.1 AA. Pre-existing; unrelated to this work.
No bundle budget. See `docs/RELAY_GROWTH_BACKLOG.md`.

**Core Web Vitals:** self-hosted IBM Plex with `display: swap` (no external font
fetch), one `<h1>` per page, no layout-shifting animations. The single content
image (`src/components/post-workspace.tsx`) has no intrinsic `width`/`height`,
which is a CLS risk on the Studio draft surface; reported, not changed. The
largest shared chunks are the OpenAI and Recharts bundles, which load only on
the surfaces that use them. PostHog `capture_performance` is on, but there is no
CWV reporting surface; add one only if a marketing owner asks for it.

## Clipdesk — clipdesk.bpulse.dev

**Already present:** anonymous landing click counters, launch signups with
rate limits and a honeypot, a release manifest, an admin command center.

**Verified gaps fixed:**

| Gap | Fix |
|---|---|
| `/` and `/landing` were duplicate content | `/` redirects signed-out visitors to `/landing` |
| Root layout had no `metadataBase`/OG/Twitter/icons | added |
| `/pricing`, `/privacy`, `/terms` had no metadata | added, with canonical + robots opt-in |
| `/pricing` missing from sitemap; many app routes not disallowed | sitemap + robots updated |
| No growth funnel/reporting | `/api/admin/growth/summary` over existing tables + admin Growth page |
| Stale `/welcome` references | acceptance test, screenshot list and docs updated |
| `NEXT_PUBLIC_SITE_URL` etc. undocumented | `.env.example` |

**Not done:** cookie-less third-party analytics (deliberately — `/privacy`
promises anonymous clicks only). No CMS. `web/node_modules` is not installed in
this checkout, so the web app was typechecked by inspection, not built.

## Mythos — mythosarchive.com / mythoslearn.com

**Already present:** first-party landing funnel (14 events), app analytics
service, backend `analytics_events` table, Sentry, RevenueCat.

**Verified gaps fixed:**

| Gap | Fix |
|---|---|
| `analytics_events` was write-only | `GET /api/admin/analytics/summary` + admin Growth page |
| No waitlist/referrer reporting | included in the summary (`waitlist_referral_totals`) |
| No revenue reporting | `GET /api/admin/revenue/summary` (counts only, no amounts) |
| No ASC/Google Play reporting | `GET /api/admin/stores/status`, credential-gated, no fabricated metrics |
| mythos-landing legal/support/press/credits inherited homepage OG | `pageMetadata()` helper |
| Sitemap used a stale hardcoded date | build-time `lastModified` |
| mythos-site had no JSON-LD or Twitter tags | WebSite/Organization/BreadcrumbList (+Article) and Twitter tags |
| Missing env vars undocumented | `.env.example` |

**Owner blockers (not code):** `mythosarchive.com` is behind Cloudflare Access
and therefore not crawlable; `mythoslearn.com` serves a different site and
returns 200 for unknown paths. Both must be fixed before any SEO work is
visible. The `.com`/`.org` canonical split must be resolved.

## Cross-product notes

- No analytics, users, reviews, backlinks, rankings or AI citations were
  fabricated. Empty dashboards show zero.
- Revenue amounts are never reported; RevenueCat remains the billing authority.
- Every new endpoint is admin-gated; every new table is org-scoped to the
  Breakthrough Pulse internal organization with RLS.
- Production deploys were NOT performed. Relay requires a manual `I APPROVE`
  dispatch; Clipdesk and Mythos have their own authorized workflows.
