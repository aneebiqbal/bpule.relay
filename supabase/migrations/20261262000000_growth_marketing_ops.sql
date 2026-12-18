-- 2026-12-18: Marketing operations + permission-scoped growth access.
--
-- Two jobs:
--
--   1. Let a marketing specialist reach growth data without admin rights. The
--      growth tables were admin-only, which contradicts the Growth workspace's
--      purpose. `has_relay_growth_access()` accepts an org admin OR any role
--      granted the ACCESS_RELAY_GROWTH capability, and every growth/marketing
--      policy now uses it. Tenant isolation is unchanged: the policy still
--      requires organization_id = current_org_id().
--
--   2. Store the marketing-operations records Madiha works with: target
--      keywords, experiments with before/after measurements, AI-search
--      visibility observations and the publishing calendar.
--
-- No analytics, rankings, reviews, downloads or revenue are fabricated here.
-- Empty tables mean "not recorded yet".

-- ============================================================================
-- 1. Growth access helper
-- ============================================================================

create or replace function public.has_relay_growth_access() returns boolean
language sql stable security definer set search_path = public as
$$
  select public.is_org_admin_or_owner()
      or exists (
        select 1
        from reps r
        join organization_roles o
          on o.person_id = r.id and o.organization_id = r.organization_id
        join capabilities c
          on c.organization_id = r.organization_id
         and c.role = o.role
         and c.capability = 'ACCESS_RELAY_GROWTH'
         and c.granted
        where r.auth_user_id = auth.uid()
      );
$$;

revoke all on function public.has_relay_growth_access() from public;
grant execute on function public.has_relay_growth_access() to authenticated;

-- Re-point the existing growth policies at the capability-aware helper.
drop policy if exists "growth_events_select" on growth_events;
create policy "growth_events_select" on growth_events for select
  to authenticated using (organization_id = current_org_id() and has_relay_growth_access());

drop policy if exists "growth_events_insert" on growth_events;
create policy "growth_events_insert" on growth_events for insert
  to authenticated with check (organization_id = current_org_id() and has_relay_growth_access());

drop policy if exists "growth_events_update" on growth_events;
create policy "growth_events_update" on growth_events for update
  to authenticated using (organization_id = current_org_id() and has_relay_growth_access())
  with check (organization_id = current_org_id() and has_relay_growth_access());

drop policy if exists "growth_snapshots_select" on growth_snapshots;
create policy "growth_snapshots_select" on growth_snapshots for select
  to authenticated using (organization_id = current_org_id() and has_relay_growth_access());

drop policy if exists "growth_snapshots_insert" on growth_snapshots;
create policy "growth_snapshots_insert" on growth_snapshots for insert
  to authenticated with check (organization_id = current_org_id() and has_relay_growth_access());

drop policy if exists "growth_snapshots_update" on growth_snapshots;
create policy "growth_snapshots_update" on growth_snapshots for update
  to authenticated using (organization_id = current_org_id() and has_relay_growth_access())
  with check (organization_id = current_org_id() and has_relay_growth_access());

drop policy if exists "seo_page_metadata_select" on seo_page_metadata;
create policy "seo_page_metadata_select" on seo_page_metadata for select
  to authenticated using (organization_id = current_org_id() and has_relay_growth_access());

drop policy if exists "seo_page_metadata_insert" on seo_page_metadata;
create policy "seo_page_metadata_insert" on seo_page_metadata for insert
  to authenticated with check (organization_id = current_org_id() and has_relay_growth_access());

drop policy if exists "seo_page_metadata_update" on seo_page_metadata;
create policy "seo_page_metadata_update" on seo_page_metadata for update
  to authenticated using (organization_id = current_org_id() and has_relay_growth_access())
  with check (organization_id = current_org_id() and has_relay_growth_access());

drop policy if exists "seo_page_metadata_delete" on seo_page_metadata;
create policy "seo_page_metadata_delete" on seo_page_metadata for delete
  to authenticated using (organization_id = current_org_id() and has_relay_growth_access());

-- Marketing specialists are members, not admins. Grant the growth capability
-- to the MEMBER role of the internal organization only.
insert into capabilities (organization_id, role, capability, granted)
values ('11111111-1111-1111-1111-111111111111', 'MEMBER', 'ACCESS_RELAY_GROWTH', true)
on conflict do nothing;

-- ============================================================================
-- 2. Marketing operations tables
-- ============================================================================

create table if not exists marketing_keywords (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default '11111111-1111-1111-1111-111111111111'
    references organizations(id) on delete cascade,
  keyword text not null,
  intent text,
  priority text check (priority in ('high', 'medium', 'low')),
  target_page text,
  status text not null default 'researching' check (status in ('researching', 'targeting', 'ranking', 'abandoned')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, keyword)
);

create table if not exists marketing_experiments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default '11111111-1111-1111-1111-111111111111'
    references organizations(id) on delete cascade,
  title text not null,
  hypothesis text,
  change_summary text,
  status text not null default 'planned' check (status in ('planned', 'running', 'won', 'lost', 'abandoned')),
  metric text,
  start_date date,
  end_date date,
  baseline_value text,
  result_value text,
  evidence_url text,
  notes text,
  created_by uuid references reps(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists marketing_observations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default '11111111-1111-1111-1111-111111111111'
    references organizations(id) on delete cascade,
  query text not null,
  platform text not null check (platform in ('google', 'bing', 'chatgpt', 'gemini', 'claude', 'perplexity')),
  brand_entity text,
  cited boolean,
  citation_url text,
  competitor_mentioned text,
  intent text,
  notes text,
  observed_at date not null default current_date,
  created_at timestamptz not null default now()
);

create table if not exists marketing_calendar (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default '11111111-1111-1111-1111-111111111111'
    references organizations(id) on delete cascade,
  title text not null,
  channel text,
  publish_date date,
  status text not null default 'idea' check (status in ('idea', 'drafting', 'scheduled', 'published')),
  owner text,
  url text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- 3. RLS
-- ============================================================================

alter table marketing_keywords enable row level security;
alter table marketing_experiments enable row level security;
alter table marketing_observations enable row level security;
alter table marketing_calendar enable row level security;

do $$
declare
  tbl text;
begin
  foreach tbl in array array['marketing_keywords', 'marketing_experiments', 'marketing_observations', 'marketing_calendar'] loop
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
