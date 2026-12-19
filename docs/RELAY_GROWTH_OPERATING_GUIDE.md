# Growth Workspace Operating Guide

For Madiha (Digital Growth Specialist). Everything here is doable from the UI.
Engineering is only needed for the one-time setup in section 9.

---

## 1. Where to work

All surfaces live under the **Growth** domain in the sidebar. Access needs the
`ACCESS_RELAY_GROWTH` capability — an Admin/Owner has it, and a Member can be
granted it (Madiha is a Member, not an Admin).

| Surface | URL | What it is |
|---|---|---|
| Growth Home | `https://relay.bpulse.dev/admin/growth` | Today's plan, opportunities, products, daily report |
| Analytics | `https://relay.bpulse.dev/admin/growth-dashboard` | Funnel, sources, campaigns, retention, product comparison |
| Marketing Ops | `https://relay.bpulse.dev/admin/marketing` | Keywords, experiments, AI visibility, calendar, UTM |
| SEO Metadata | `https://relay.bpulse.dev/admin/seo` | Titles, descriptions, canonical, social previews |
| Integrations | `https://relay.bpulse.dev/admin/integrations` | Connection checks and setup guidance |

Every surface has a **product switcher** (Breakthrough Pulse, Relay, Clipdesk,
Mythos Archive, TreeWallet). Each product has its own website, positioning,
audience, competitors, goals, channels, opportunities and queue.

---

## 2. The daily workflow

1. Open **Growth Home**. The **Today** tab is your prioritized queue, built from
   approved opportunities, planned experiments and due content.
2. Open an action, do the work, then record **completion evidence** (a URL or a
   measurement) and mark it done. Done is only allowed with evidence.
3. New work arrives from **Run AI research** (Opportunities tab). Research is a
   draft: every finding cites a public source and carries an effort, priority
   and execution steps. **You approve or dismiss it** — nothing executes itself.
4. Approved opportunities enter the queue automatically.
5. The **Report** tab shows the daily outcome: visitors, signups, activations,
   page views, opportunity counts, experiment status, visitor return and funnel.
   The nightly cron writes the same report for every product.

---

## 3. Running AI research

**Growth Home → Run AI research** (or Opportunities tab). For the selected
product it:

- reads the product's own public site and the public sites of its recorded
  competitors (up to six pages, bounded excerpts);
- asks the model for keyword, competitor, content-gap, SEO, GEO, AEO and ASO
  opportunities;
- stores each finding as `new`, with its sources, expected impact, effort,
  priority, confidence and execution steps.

The model is forbidden from inventing rankings, traffic or citations. If a
source could not be read, the result says so. A thin-evidence finding is marked
`confidence: low` rather than presented as fact.

Add a competitor's URL in **Growth Home → Products** to give the research real
pages to read. A bare name is used as context only.

---

## 4. Marketing Ops workflow

Marketing Ops is the execution side. The experiment lifecycle is:

| Status | Meaning |
|---|---|
| `draft` | Started, not ready for review |
| `awaiting_approval` | Prepared (often by AI) and waiting for a human |
| `planned` | Approved; ready to run |
| `running` | Live, collecting a result |
| `won` / `lost` / `abandoned` | Measured outcome |

- **Prepare with AI** drafts one experiment from the product profile. It lands in
  `awaiting_approval`; review it, edit if needed, then **Approve**.
- Record a **baseline** before it runs, then the **result** and a **learning**
  afterwards. The learning field is what the next experiment inherits.
- Keywords, AI-visibility observations and the calendar work the same way:
  human records, honest empty states, no invented citations.

---

## 5. Reading the Analytics dashboard

First-party events only. Nothing is purchased, scraped or estimated. A zero
means no included traffic was recorded — the **Data freshness** panel separates
a real zero from a collector that has not received anything.

- **Acquisition funnel** — visitors → signups → activations → revenue, with the
  step rates. A signup or revenue event is counted only when it is tied to a
  real account; unverified events are refused and surfaced in the **Conversion
  verification** panel.
- **Daily trend** — visitors and signups per day.
- **Traffic sources** / **Campaign performance** — by `source / medium` and
  `utm_campaign`.
- **Visitor return (7 days)** — cohorts by a visitor's real first appearance,
  counting a later distinct day within 7 days. Cohorts without a full window are
  marked **immature**. This is site return, not product-user retention.
- **Product comparison** — every product on the same range and rules. Products
  with no collected events say **No data yet**.

Ranges: 7 / 30 / 90 days, compared with the previous period or a stored weekly
baseline. Exports: CSV and a Markdown portfolio report.

---

## 6. Campaign links (UTM)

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

Attribution is **first-touch**. The UTM builder is in Marketing Ops.

---

## 7. SEO metadata

Open **SEO Metadata**, pick a page, edit title / description / canonical / Open
Graph / index toggle, save. The change applies on the next render; no deploy.
The page list is the same registry that generates `sitemap.xml` and `robots.txt`.

---

## 8. What is excluded automatically

- **Bots** — known crawlers and headless clients.
- **Internal traffic** — `RELAY_INTERNAL_IPS` and
  `RELAY_ANALYTICS_EXCLUDE_HOSTNAMES`. Product usage by the internal
  organization is excluded through the test flag.
- **Test accounts** — `RELAY_GROWTH_TEST_EMAIL_DOMAINS` (default `bpulse.dev`).

The Growth Home shows a warning panel if internal exclusions are not configured,
so a zero is never silently blamed on the audience.

---

## 9. One-time setup (engineering / owner)

Set in the production environment and redeploy through the approved workflow.

| Variable | Purpose |
|---|---|
| `RELAY_GROWTH_HASH_SECRET` | Salt for visitor hashes. **Required in production** — ingestion fails closed without it. Set once, never rotate. |
| `RELAY_INTERNAL_IPS` | Internal IPv4 ranges (CIDR) to exclude. |
| `RELAY_ANALYTICS_EXCLUDE_HOSTNAMES` | Staging/internal hostnames to exclude. |
| `RELAY_GROWTH_TEST_EMAIL_DOMAINS` | Test account domains. |
| `NEXT_PUBLIC_GA4_MEASUREMENT_ID` | GA4 web stream id. |
| `NEXT_PUBLIC_GTM_CONTAINER_ID` | Google Tag Manager container id. |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | Search Console meta token. |
| `NEXT_PUBLIC_BING_SITE_VERIFICATION` | Bing Webmaster meta token. |
| `NEXT_POSTHOG_KEY` / `NEXT_POSTHOG_HOST` | Product analytics. |

Database: migration `20261266000000_growth_v2_workspace.sql` adds the product
registry, opportunities, queue and daily reports, and a `product_key` axis on
the growth tables. `scripts/apply-migrations.mjs` applies it during a normal
deploy.

Cron: `deploy/growth-snapshot.timer` writes the daily and weekly snapshots, the
per-product queue and the daily report for every product. Install it with
`sudo bash deploy/install-job-discovery.sh`.

---

## 10. Interpreting honestly

- No rankings, reviews, backlinks or AI citations are tracked or implied.
- A source with traffic but zero signups is a targeting or landing-page problem.
- Visitor return is only meaningful for a cohort with a full 7-day window.
- "Not configured" means the numbers do not exist yet, not zero.
- AI research is a brief for a human. The human approves, executes and records
  the evidence.
