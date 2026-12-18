-- 2026-12-18: Growth analytics foundation.
--
-- Three tables, all scoped to the Breakthrough Pulse internal organization
-- (seeded in 0020) and readable/writable only by that organization's admins:
--
--   growth_events        — privacy-safe acquisition/conversion/activation/
--                          retention/revenue events, with UTM attribution and
--                          an explicit excluded flag for bots/internal/test.
--   growth_snapshots     — daily/weekly aggregates so the dashboard and the
--                          weekly comparison never re-scan the raw event table.
--   seo_page_metadata    — admin-editable per-page SEO overrides.
--
-- Ingestion is server-side only. Raw visitor/session identifiers are hashed
-- before storage; no message bodies, drafts, emails or tokens are ever written.

-- ============================================================================
-- GROWTH EVENTS
-- ============================================================================

create table if not exists growth_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default '11111111-1111-1111-1111-111111111111'
    references organizations(id) on delete cascade,

  occurred_at timestamptz not null default now(),
  received_at timestamptz not null default now(),
  event_name text not null,

  -- Hashed, never raw. The client supplies an anonymous id; the server hashes
  -- it with a secret so the stored value cannot be reversed or joined to a
  -- browser profile.
  visitor_hash text not null,
  session_hash text,

  -- First-touch attribution, captured once on the landing page.
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  referrer_host text,

  page_path text,
  landing_path text,
  device_class text check (device_class in ('mobile', 'tablet', 'desktop')),

  -- Present only for authenticated product events. Null for anonymous visits.
  rep_id uuid references reps(id) on delete set null,

  -- Already-sanitized event properties (booleans/numbers/short strings only).
  metadata jsonb not null default '{}'::jsonb,

  -- Exclusion bookkeeping: bots, internal traffic and test users are stored so
  -- the filter is auditable, and are always excluded from every report.
  excluded boolean not null default false,
  excluded_reason text check (excluded_reason in ('bot', 'internal', 'test')),

  created_at timestamptz not null default now()
);

create index if not exists growth_events_org_occurred_idx
  on growth_events (organization_id, occurred_at desc);
create index if not exists growth_events_org_event_occurred_idx
  on growth_events (organization_id, event_name, occurred_at desc);
create index if not exists growth_events_org_visitor_idx
  on growth_events (organization_id, visitor_hash, occurred_at desc);
create index if not exists growth_events_org_campaign_idx
  on growth_events (organization_id, utm_campaign, occurred_at desc)
  where utm_campaign is not null;

alter table growth_events enable row level security;

drop policy if exists "growth_events_select" on growth_events;
create policy "growth_events_select" on growth_events for select
  to authenticated using (organization_id = current_org_id() and is_org_admin());

drop policy if exists "growth_events_insert" on growth_events;
create policy "growth_events_insert" on growth_events for insert
  to authenticated with check (organization_id = current_org_id() and is_org_admin());

drop policy if exists "growth_events_update" on growth_events;
create policy "growth_events_update" on growth_events for update
  to authenticated using (organization_id = current_org_id() and is_org_admin())
  with check (organization_id = current_org_id() and is_org_admin());

-- ============================================================================
-- GROWTH SNAPSHOTS
-- ============================================================================

create table if not exists growth_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default '11111111-1111-1111-1111-111111111111'
    references organizations(id) on delete cascade,

  snapshot_date date not null,
  granularity text not null default 'day' check (granularity in ('day', 'week')),
  metrics jsonb not null,
  created_at timestamptz not null default now(),

  unique (organization_id, snapshot_date, granularity)
);

create index if not exists growth_snapshots_org_date_idx
  on growth_snapshots (organization_id, snapshot_date desc, granularity);

alter table growth_snapshots enable row level security;

drop policy if exists "growth_snapshots_select" on growth_snapshots;
create policy "growth_snapshots_select" on growth_snapshots for select
  to authenticated using (organization_id = current_org_id() and is_org_admin());

drop policy if exists "growth_snapshots_insert" on growth_snapshots;
create policy "growth_snapshots_insert" on growth_snapshots for insert
  to authenticated with check (organization_id = current_org_id() and is_org_admin());

drop policy if exists "growth_snapshots_update" on growth_snapshots;
create policy "growth_snapshots_update" on growth_snapshots for update
  to authenticated using (organization_id = current_org_id() and is_org_admin())
  with check (organization_id = current_org_id() and is_org_admin());

-- ============================================================================
-- SEO PAGE METADATA
-- ============================================================================

create table if not exists seo_page_metadata (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default '11111111-1111-1111-1111-111111111111'
    references organizations(id) on delete cascade,

  page_path text not null,
  title text,
  description text,
  canonical_path text,
  og_title text,
  og_description text,
  og_image text,
  robots_index boolean not null default true,

  updated_by uuid references reps(id) on delete set null,
  updated_at timestamptz not null default now(),

  unique (organization_id, page_path)
);

create index if not exists seo_page_metadata_org_path_idx
  on seo_page_metadata (organization_id, page_path);

alter table seo_page_metadata enable row level security;

drop policy if exists "seo_page_metadata_select" on seo_page_metadata;
create policy "seo_page_metadata_select" on seo_page_metadata for select
  to authenticated using (organization_id = current_org_id() and is_org_admin());

drop policy if exists "seo_page_metadata_insert" on seo_page_metadata;
create policy "seo_page_metadata_insert" on seo_page_metadata for insert
  to authenticated with check (organization_id = current_org_id() and is_org_admin());

drop policy if exists "seo_page_metadata_update" on seo_page_metadata;
create policy "seo_page_metadata_update" on seo_page_metadata for update
  to authenticated using (organization_id = current_org_id() and is_org_admin())
  with check (organization_id = current_org_id() and is_org_admin());

drop policy if exists "seo_page_metadata_delete" on seo_page_metadata;
create policy "seo_page_metadata_delete" on seo_page_metadata for delete
  to authenticated using (organization_id = current_org_id() and is_org_admin());
