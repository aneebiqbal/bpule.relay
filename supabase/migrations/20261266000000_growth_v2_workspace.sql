-- 2026-12-19: Growth V2 — product-centric growth workspace.
--
-- Growth V1 was one analytics table set scoped to the internal organization.
-- V2 keeps every existing number and adds the product axis the workspace was
-- missing:
--
--   growth_products       — the portfolio (Breakthrough Pulse, Relay, Clipdesk,
--                           Mythos, TreeWallet, future products). Positioning,
--                           audience, competitors, goals and channels are
--                           human-editable profile data, never invented metrics.
--   growth_opportunities  — evidence-backed research output (keyword,
--                           competitor, content gap, SEO, GEO, AEO, ASO) with
--                           sources, expected impact, effort, priority and
--                           execution steps. Human approval is explicit.
--   growth_queue_items    — the daily work queue. Each item links to an
--                           opportunity or experiment and carries completion
--                           evidence, so a done task is provable.
--   growth_daily_reports  — one automatic per-product daily report.
--
-- Every existing table gains `product_key` (default 'relay') so historical
-- Relay numbers are unchanged and other products start empty and honest.
--
-- No ranking, citation, download or revenue is fabricated. Empty means "not
-- recorded yet", and the UI says so.

-- ============================================================================
-- 1. Product registry
-- ============================================================================

create table if not exists growth_products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default '11111111-1111-1111-1111-111111111111'
    references organizations(id) on delete cascade,

  product_key text not null,
  name text not null,
  tagline text,
  website text,
  positioning text,
  audience text,
  competitors jsonb not null default '[]'::jsonb,
  goals jsonb not null default '[]'::jsonb,
  channels jsonb not null default '[]'::jsonb,
  status text not null default 'active' check (status in ('active', 'paused', 'sunset')),
  sort_order integer not null default 0,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (organization_id, product_key)
);

create index if not exists growth_products_org_sort_idx
  on growth_products (organization_id, sort_order, name);

-- ============================================================================
-- 2. Product axis on existing tables (historical rows become 'relay')
-- ============================================================================

alter table growth_events add column if not exists product_key text not null default 'relay';
-- Conversion/revenue events are counted only when tied to a real account.
-- Historical rows keep the pre-verification value so existing reports do not
-- silently change; new rows are set explicitly at ingestion.
alter table growth_events add column if not exists verified boolean not null default true;
alter table growth_snapshots add column if not exists product_key text not null default 'relay';
alter table seo_page_metadata add column if not exists product_key text not null default 'relay';
alter table marketing_keywords add column if not exists product_key text not null default 'relay';
alter table marketing_experiments add column if not exists product_key text not null default 'relay';
alter table marketing_observations add column if not exists product_key text not null default 'relay';
alter table marketing_calendar add column if not exists product_key text not null default 'relay';

create index if not exists growth_events_org_product_occurred_idx
  on growth_events (organization_id, product_key, occurred_at desc);
create index if not exists growth_snapshots_org_product_date_idx
  on growth_snapshots (organization_id, product_key, snapshot_date desc);
create index if not exists marketing_keywords_org_product_idx
  on marketing_keywords (organization_id, product_key);
create index if not exists marketing_experiments_org_product_idx
  on marketing_experiments (organization_id, product_key);
create index if not exists marketing_observations_org_product_idx
  on marketing_observations (organization_id, product_key);
create index if not exists marketing_calendar_org_product_idx
  on marketing_calendar (organization_id, product_key);

-- Product-scoped uniqueness where the original key was organization-wide.
alter table growth_snapshots drop constraint if exists growth_snapshots_organization_id_snapshot_date_granularity_key;
create unique index if not exists growth_snapshots_org_product_date_granularity_key
  on growth_snapshots (organization_id, product_key, snapshot_date, granularity);

alter table marketing_keywords drop constraint if exists marketing_keywords_organization_id_keyword_key;
create unique index if not exists marketing_keywords_org_product_keyword_key
  on marketing_keywords (organization_id, product_key, keyword);

alter table seo_page_metadata drop constraint if exists seo_page_metadata_organization_id_page_path_key;
create unique index if not exists seo_page_metadata_org_product_path_key
  on seo_page_metadata (organization_id, product_key, page_path);

-- Experiment workflow: AI prepares a draft, a human approves it, then it runs
-- and is measured. `learning` records what the result taught us.
alter table marketing_experiments drop constraint if exists marketing_experiments_status_check;
alter table marketing_experiments add constraint marketing_experiments_status_check
  check (status in ('draft', 'awaiting_approval', 'planned', 'running', 'won', 'lost', 'abandoned'));
alter table marketing_experiments add column if not exists learning text;
alter table marketing_experiments add column if not exists approved_at timestamptz;
alter table marketing_experiments add column if not exists approved_by uuid references reps(id) on delete set null;

-- ============================================================================
-- 3. Opportunities
-- ============================================================================

create table if not exists growth_opportunities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default '11111111-1111-1111-1111-111111111111'
    references organizations(id) on delete cascade,

  product_key text not null default 'relay',
  kind text not null check (kind in ('keyword', 'competitor', 'content_gap', 'seo', 'geo', 'aeo', 'aso')),
  title text not null,
  summary text,

  -- [{ source: string, detail: string, url?: string }]. Every claim carries its
  -- public source; the UI renders the citation instead of a bare assertion.
  evidence jsonb not null default '[]'::jsonb,

  expected_impact text,
  effort text check (effort in ('low', 'medium', 'high')),
  priority text check (priority in ('high', 'medium', 'low')),
  confidence text check (confidence in ('high', 'medium', 'low')),

  status text not null default 'new'
    check (status in ('new', 'approved', 'active', 'done', 'dismissed')),
  execution_steps jsonb not null default '[]'::jsonb,

  source_url text,
  created_by uuid references reps(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists growth_opportunities_org_product_status_idx
  on growth_opportunities (organization_id, product_key, status, priority);

-- ============================================================================
-- 4. Daily work queue
-- ============================================================================

create table if not exists growth_queue_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default '11111111-1111-1111-1111-111111111111'
    references organizations(id) on delete cascade,

  product_key text not null default 'relay',
  opportunity_id uuid references growth_opportunities(id) on delete set null,

  title text not null,
  detail text,
  kind text not null default 'task'
    check (kind in ('opportunity', 'experiment', 'calendar', 'issue', 'review')),
  status text not null default 'todo'
    check (status in ('todo', 'in_progress', 'done', 'blocked')),

  due_date date,
  -- Free-text completion evidence: a URL, a screenshot note, a measurement.
  -- Required before an item can be marked done.
  evidence text,
  source text,

  created_by uuid references reps(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists growth_queue_org_product_due_idx
  on growth_queue_items (organization_id, product_key, due_date, status);

-- ============================================================================
-- 5. Daily reports
-- ============================================================================

create table if not exists growth_daily_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default '11111111-1111-1111-1111-111111111111'
    references organizations(id) on delete cascade,

  product_key text not null default 'relay',
  report_date date not null,
  summary jsonb not null,
  created_at timestamptz not null default now(),

  unique (organization_id, product_key, report_date)
);

-- ============================================================================
-- 6. RLS — same capability boundary as every other growth table
-- ============================================================================

alter table growth_products enable row level security;
alter table growth_opportunities enable row level security;
alter table growth_queue_items enable row level security;
alter table growth_daily_reports enable row level security;

do $$
declare
  tbl text;
begin
  foreach tbl in array array['growth_products', 'growth_opportunities', 'growth_queue_items', 'growth_daily_reports'] loop
    execute format('drop policy if exists "%s_select" on %I', tbl, tbl);
    execute format('create policy "%s_select" on %I for select to authenticated using (organization_id = current_org_id() and has_relay_growth_access())', tbl, tbl);
    execute format('drop policy if exists "%s_insert" on %I', tbl, tbl);
    execute format('create policy "%s_insert" on %I for insert to authenticated with check (organization_id = current_org_id() and has_relay_growth_access())', tbl, tbl);
    execute format('drop policy if exists "%s_update" on %I', tbl, tbl);
    execute format('create policy "%s_update" on %I for update to authenticated using (organization_id = current_org_id() and has_relay_growth_access()) with check (organization_id = current_org_id() and has_relay_growth_access())', tbl, tbl);
    execute format('drop policy if exists "%s_delete" on %I', tbl, tbl);
    execute format('create policy "%s_delete" on %I for delete to authenticated using (organization_id = current_org_id() and has_relay_growth_access())', tbl, tbl);
  end loop;
end $$;

-- ============================================================================
-- 7. Seed the portfolio (qualitative profile data only — no metrics)
-- ============================================================================

insert into growth_products
  (organization_id, product_key, name, tagline, website, positioning, audience, competitors, goals, channels, sort_order)
values
  (
    '11111111-1111-1111-1111-111111111111',
    'breakthrough-pulse',
    'Breakthrough Pulse',
    'We finish the last 20%.',
    'https://bpulse.dev',
    'A product studio that takes stalled builds to production and stands behind the outcome.',
    'Founders and teams with a half-finished product who need it live, not another demo.',
    '["Productised dev agencies", "Venture studios", "Fractional CTO firms", "Fixed-scope ship-it shops"]'::jsonb,
    '["Prove the outcome guarantee", "Fill the rescue pipeline", "Publish the fleet log"]'::jsonb,
    '["SEO", "LinkedIn", "Newsletter", "Community"]'::jsonb,
    1
  ),
  (
    '11111111-1111-1111-1111-111111111111',
    'relay',
    'Relay',
    'The operating system for business growth.',
    'https://relay.bpulse.dev',
    'Revenue intelligence that connects profiles, people, channels and opportunities, and decides which event deserves action next.',
    'Founders, sales leaders and revenue operators who are drowning in signals.',
    '["Clay", "Apollo", "Outreach", "Salesloft", "Attio"]'::jsonb,
    '["Activate new signups", "Grow weekly product usage", "Convert free teams to paid"]'::jsonb,
    '["SEO", "Docs", "LinkedIn", "Newsletter", "Community"]'::jsonb,
    2
  ),
  (
    '11111111-1111-1111-1111-111111111111',
    'clipdesk',
    'Clipdesk',
    'Never run out of great video ideas.',
    'https://github.com/aneebiqbal/dare',
    'An open-source, local-first creative brain that researches what an audience wants and prepares one selected video for production.',
    'YouTube creators who want a repeatable research-to-script workflow without giving their data to a cloud.',
    '["Opus Clip", "VidIQ", "TubeBuddy", "Descript"]'::jsonb,
    '["Grow GitHub stars", "Convert beta creators to contributors", "Publish the local-first story"]'::jsonb,
    '["GitHub", "YouTube", "Reddit", "X", "Newsletter"]'::jsonb,
    3
  ),
  (
    '11111111-1111-1111-1111-111111111111',
    'mythos',
    'Mythos Archive',
    'World mythology, read from the sources.',
    'https://mythosarchive.org',
    'A reading library of world mythology that cites the primary source for every entry.',
    'Readers, students and educators who want primary sources instead of summarised listicles.',
    '["Theoi", "Wikipedia mythology portals", "Mythology reference apps"]'::jsonb,
    '["Grow organic reading sessions", "Earn app-store organic installs", "Build a citation-worthy library"]'::jsonb,
    '["SEO", "ASO", "AEO", "Newsletter"]'::jsonb,
    4
  ),
  (
    '11111111-1111-1111-1111-111111111111',
    'treewallet',
    'TreeWallet',
    'Own your earnings.',
    'https://github.com/aneebiqbal/treewallet-app',
    'A wallet for people who earn across platforms and want one honest view of what they keep.',
    'Freelancers and creators paid across platforms who cannot see their real net earnings.',
    '["Notion income trackers", "Spreadsheets", "Banking dashboards"]'::jsonb,
    '["Prove the acquisition funnel", "Connect the first repayment partner", "Measure activation"]'::jsonb,
    '["SEO", "Product Hunt", "X", "Community"]'::jsonb,
    5
  )
on conflict (organization_id, product_key) do nothing;
