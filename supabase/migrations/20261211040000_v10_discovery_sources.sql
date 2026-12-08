-- 20261211000000: Relay V10-D — keyless opportunity-discovery sources.
--
-- The job feed and the dossier path read the same `job_sources` rows. This
-- migration enables two genuinely keyless, public endpoints and documents how
-- the company-scoped ATS boards are turned on.
--
-- Greenhouse / Lever / Ashby contradiction, resolved:
--   They ARE keyless adapters. They need no API credential — they need a
--   company slug, because every board is scoped to one employer. An empty slug
--   is disabled by default to avoid 404 noise; enable one like this:
--
--     insert into job_sources (id, name, kind, base_url, config, enabled, interval_secs)
--     values ('greenhouse-acme', 'Greenhouse · Acme', 'ats',
--             'https://boards-api.greenhouse.io/v1/boards',
--             '{"slug":"acme","company":"Acme"}'::jsonb, true, 86400)
--     on conflict (id) do update set config = excluded.config, enabled = true;
--
--   Same shape for lever (jobs.lever.co/<slug>) and ashby
--   (jobs.ashbyhq.com/<slug>). Existing rows already demonstrate this with
--   ashby-linear / ashby-ramp / greenhouse-airbnb / greenhouse-stripe.

-- Arbeitnow: free public German/EU job-board API, no auth, ~300 postings/page.
update job_sources
set kind = 'feed',
    enabled = true,
    interval_secs = 3600,
    config = '{"page":1}'::jsonb,
    last_error = null,
    consecutive_failures = 0
where id = 'arbeitnow';

-- Generic RSS/Atom announcements adapter, instantiated for one real public
-- company feed. Add more rows with a different id and config.url; nothing is
-- fabricated when a feed is unreachable.
insert into job_sources (id, name, kind, base_url, config, enabled, interval_secs)
values (
  'rss-openai',
  'OpenAI News',
  'rss',
  'https://openai.com/news/rss.xml',
  '{"adapter":"rss","url":"https://openai.com/news/rss.xml","company":"OpenAI","limit":50}'::jsonb,
  true,
  86400
)
on conflict (id) do update
set name = excluded.name,
    kind = excluded.kind,
    base_url = excluded.base_url,
    config = excluded.config,
    enabled = excluded.enabled,
    interval_secs = excluded.interval_secs;

comment on column job_sources.config is
  'Adapter options. ATS rows need {"slug"} (and optionally {"company"}); the generic rss row needs {"url"} and optionally {"company"}.';
