# Relay Growth Operating Guide

For Madiha (Digital Growth Specialist). Everything here is doable from the UI.
Engineering is only needed for the one-time setup in section 8.

---

## 1. Where to work

| Surface | URL | Access |
|---|---|---|
| Growth Dashboard | `https://relay.bpulse.dev/admin/growth-dashboard` | Admin / Owner |
| SEO Metadata | `https://relay.bpulse.dev/admin/seo` | Admin / Owner |
| Integrations | `https://relay.bpulse.dev/admin/integrations` | Admin / Owner |
| Docs (public) | `https://relay.bpulse.dev/docs` | Anyone |

All three admin surfaces are under **Admin → Intelligence** in the sidebar.

---

## 2. Reading the Growth Dashboard

The dashboard counts **first-party** events. Nothing is purchased, scraped or
estimated. If a number is zero, it means no real traffic was recorded.

| Metric | Meaning |
|---|---|
| Visitors | Distinct hashed visitors (cookie-less, DNT respected) |
| Sessions | Distinct browsing sessions |
| Signups | Completed account creation |
| Activations | First real work: onboarding complete, first lead saved, or first outreach generated |
| Revenue events | Subscription started / renewed |
| Page views | Client-side page navigations |

**Traffic sources** groups by `source / medium`. **(direct) / (none)** is
traffic with no UTM and no external referrer.

**Campaign performance** groups by `utm_campaign`. A campaign row only appears
once a link carrying `utm_campaign` has been visited.

**Week-1 retention** cohorts visitors by the week they first appeared and counts
how many returned within 7 days.

### Ranges and comparisons

- **7 / 30 / 90 days** changes the window.
- **vs previous** compares against the immediately preceding period of the same
  length.
- **vs baseline** compares against the most recent stored weekly snapshot before
  the window. Baselines are written nightly by the `growth-snapshot` cron. If no
  baseline exists yet, the dashboard says so.

### Exports

- **Export CSV** — one file with `daily`, `source`, `campaign` and `retention`
  sections. Import it into Sheets or a portfolio appendix.
- **Portfolio report** — a Markdown summary with the headline numbers, source
  and campaign tables, retention cohorts, and the comparison deltas. Paste it
  into a doc or send it as-is.

---

## 3. Campaign links (UTM)

Use this shape:

```
https://relay.bpulse.dev/pricing?utm_source=linkedin&utm_medium=social&utm_campaign=launch-2026
```

| Parameter | Use for | Example |
|---|---|---|
| `utm_source` | The platform or site | `linkedin`, `google`, `newsletter` |
| `utm_medium` | The channel type | `social`, `cpc`, `email`, `referral` |
| `utm_campaign` | The initiative | `launch-2026`, `pricing-test` |
| `utm_content` | A/B variant or asset | `variant-b`, `hero-video` |
| `utm_term` | Paid keyword | `sales+outreach` |

Attribution is **first-touch**: the first UTM a visitor arrives with is stored
and credited to their signup, even if they return through another channel.

---

## 4. Managing SEO metadata

Open **Admin → SEO Metadata**. You see every public page (home, pricing, all
docs, and the legal pages).

- **Edit** a page to change its title, description, canonical path, Open Graph
  title/description/image, and whether search engines may index it.
- **Save**. The change applies on the next page render (within about five
  minutes). No deploy, no engineer.
- **Customized** means the page uses your override. **Default** means it uses
  the built-in value.

Guidelines:

- Title: 50-60 characters. Put the primary keyword near the front.
- Description: 140-160 characters. One clear promise, no filler.
- Canonical: leave empty unless the page is a duplicate of another URL.
- OG image: leave empty to use the shared Relay OG image, or set
  `/og?title=...&subtitle=...` for a page-specific card.
- Index toggle: turn off only for a page that should not rank.

The page list is also the sitemap. `robots.txt` and `sitemap.xml` are generated
from the same registry, so a page cannot be in the sitemap while being
disallowed.

---

## 5. What is excluded automatically

Every report excludes:

- **Bots** — known crawlers and headless clients (Googlebot, curl, Playwright,
  monitoring probes, empty user agents).
- **Internal traffic** — hostnames listed in `RELAY_ANALYTICS_EXCLUDE_HOSTNAMES`
  (staging hosts) and IP ranges in `RELAY_INTERNAL_IPS`.
- **Test accounts** — email domains in `RELAY_GROWTH_TEST_EMAIL_DOMAINS`
  (default `bpulse.dev`) and sessions flagged as tests.

Excluded hits are dropped before storage, so they can never inflate a number.
Do **not** exclude `relay.bpulse.dev` — that is your real audience.

---

## 6. Verified analytics events

The following events are emitted by the product today. Each flows into the
Growth Dashboard.

**Acquisition:** `landing_viewed`, `pricing_viewed`, `start_free_clicked`
**Conversion:** `signup_started`, `signup_completed`, `login_completed`
**Activation:** `activation_started`, `activation_completed`, `first_lead_saved`,
`first_outreach_generated`
**Retention / usage:** `page_view`, `home_opened`, `prospect_analysis_completed`,
`lead_saved`, `outreach_generated`, `content_published`
**Revenue:** `subscription_started`, `subscription_renewed`,
`subscription_cancelled`

Product telemetry that already exists (PostHog) is mirrored into the growth sink
at `src/lib/analytics/track.ts`, so a new `track(...)` call site is captured
automatically.

**Privacy:** events carry enums, counts and hashed visitor ids. No message
bodies, drafts, email addresses, passwords or tokens are ever sent.

---

## 7. Interpreting honestly

- No rankings, reviews, backlinks or AI citations are tracked or implied.
- A source with traffic but zero signups is a targeting or landing-page problem,
  not a tracking problem.
- Retention is only meaningful once a cohort has had 7 days to return.
- If an integration is "Not configured", its numbers simply do not exist yet.

---

## 8. One-time setup (engineering / owner)

These are environment variables. Set them in `.env.production` and redeploy
through the approved workflow.

| Variable | Purpose |
|---|---|
| `RELAY_GROWTH_HASH_SECRET` | Salt for visitor hashes. Set once, never rotate. |
| `RELAY_ANALYTICS_EXCLUDE_HOSTNAMES` | Staging/internal hostnames to exclude. |
| `RELAY_INTERNAL_IPS` | Internal IPv4 ranges (CIDR) to exclude. |
| `RELAY_GROWTH_TEST_EMAIL_DOMAINS` | Test account domains. |
| `NEXT_PUBLIC_GA4_MEASUREMENT_ID` | GA4 web stream id. |
| `NEXT_PUBLIC_GTM_CONTAINER_ID` | Google Tag Manager container id. |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | Search Console meta token. |
| `NEXT_PUBLIC_BING_SITE_VERIFICATION` | Bing Webmaster meta token. |
| `NEXT_POSTHOG_KEY` / `NEXT_POSTHOG_HOST` | Product analytics (already present). |

Database: migration `20261260000000_growth_analytics_foundation.sql` creates
`growth_events`, `growth_snapshots` and `seo_page_metadata`. It is applied by
`scripts/apply-migrations.mjs` during a normal deploy.

Cron: `deploy/growth-snapshot.timer` writes the daily and weekly baseline
snapshots. Install it with `sudo bash deploy/install-job-discovery.sh`.

Search Console: verify the domain, then submit `/sitemap.xml`. Bing can import
from Search Console.

---

## 9. Quick checklist

1. Open the Growth Dashboard. Confirm real traffic appears after a campaign.
2. Build campaign links with UTM. Check **Campaign performance** the next day.
3. Edit page titles/descriptions in **SEO Metadata**; verify in the rendered HTML.
4. Export the CSV and the portfolio report for the weekly review.
5. Set a baseline snapshot, then compare the next week against it.
6. If a new integration is needed, set its env var and redeploy.
